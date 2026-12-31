'use strict';

const { Worker } = require('node:worker_threads');
const nativePath = () => require.resolve('../../access.node').replace('/app.asar/', '/app.asar.unpacked/');

// Best effort. The native entry point accepts only the requested foreground
// Chromium or Pages bundle. No inspection, activation or input takes place.
async function warmUp(bundle, signal) {
  if (process.platform !== 'darwin' || !bundle || signal?.aborted) return false;
  const timeout = AbortSignal.timeout(900);
  const stop = signal ? AbortSignal.any([signal, timeout]) : timeout;
  let worker, abort;
  try {
    worker = new Worker(
      `const {parentPort, workerData:w} = require('node:worker_threads');
       parentPort.postMessage(require(w.path).warmUp(w.bundle));`,
      { eval: true, workerData: { path: nativePath(), bundle } },
    );
    return await new Promise((resolve) => {
      abort = () => resolve(false);
      worker.once('message', (ready) => resolve(ready === true && !stop.aborted));
      worker.once('error', abort);
      worker.once('exit', abort);
      stop.addEventListener('abort', abort, { once: true });
    });
  } catch {
    return false;
  } finally {
    if (abort) stop.removeEventListener('abort', abort);
    void worker?.terminate();
  }
}

function release(slot, state) {
  Atomics.compareExchange(slot, 0, 0, state);
  Atomics.notify(slot, 0);
}

// Keep AX traversal off the main thread. Worker.terminate() cannot interrupt
// native code, so hand it a shared cancellation flag as well.
async function control(args, bundle, signal, beforePress, area, choose, visualFrame) {
  if (process.platform !== 'darwin') throw Error('Accessibility controls require macOS.');
  const canChoose = args.action === 'pressControl' && typeof choose === 'function';
  // The user has up to 15 seconds to choose, followed by a second bounded scan.
  const stop = AbortSignal.any([signal, AbortSignal.timeout(canChoose ? 32500 : 12500)]);
  stop.throwIfAborted();
  const cancelled = new Int32Array(new SharedArrayBuffer(4));
  const landing = new Int32Array(new SharedArrayBuffer(4));
  const selection = new Int32Array(new SharedArrayBuffer(4));
  const pending = new AbortController();
  const worker = new Worker(
    `const {parentPort,workerData:w}=require('node:worker_threads');
    const animate=w.animate ? (x,y)=>{
      parentPort.postMessage({x,y});
      Atomics.wait(w.landing,0,0,1800);
      return Atomics.load(w.landing,0)===1;
    } : undefined;
    const choose=w.canChoose ? json=>{
      parentPort.postMessage({choices:JSON.parse(json)});
      if (Atomics.wait(w.selection,0,0,15500)==='timed-out') return -1;
      return Atomics.load(w.selection,0);
    } : undefined;
    parentPort.postMessage(require(w.path).control(
      w.bundle,w.action,w.label,w.text,w.cancelled,animate,w.area,w.context,w.webOnly,choose,w.visualFrame
    ));`,
    {
      eval: true,
      workerData: {
        path: nativePath(),
        bundle: bundle || '',
        action: args.action,
        label: args.label?.trim() || '',
        text: args.text || '',
        context: args.context?.trim() || '',
        webOnly: args.webOnly ?? false,
        cancelled,
        landing,
        selection,
        canChoose,
        visualFrame,
        animate: !!beforePress,
        area,
      },
    },
  );
  let abort;
  try {
    const verified = await new Promise((resolve, reject) => {
      worker.on('message', async (message) => {
        try {
          stop.throwIfAborted();
          if (typeof message === 'boolean') return resolve(message);
          if (message.choices) {
            const choices = message.choices;
            if (
              !canChoose ||
              !Array.isArray(choices) ||
              choices.length < 2 ||
              choices.length > 9 ||
              choices.some(
                (c, i) =>
                  c.number !== i + 1 ||
                  !Number.isFinite(c.x) ||
                  !Number.isFinite(c.y) ||
                  typeof c.context !== 'string' ||
                  c.context.length > 100,
              )
            )
              throw Error('Invalid control choices. No press was sent.');
            const decision = AbortSignal.any([stop, pending.signal, AbortSignal.timeout(15000)]);
            const expired = () => reject(Error('Selection expired. No press was sent.'));
            decision.addEventListener('abort', expired, { once: true });
            try {
              const number = await choose(choices, decision);
              decision.throwIfAborted();
              if (!Number.isInteger(number) || number < 1 || number > choices.length)
                throw Error('Selection cancelled. No press was sent.');
              release(selection, number);
            } finally {
              decision.removeEventListener('abort', expired);
            }
            return;
          }
          await beforePress(message);
          stop.throwIfAborted();
          release(landing, 1);
        } catch (error) {
          reject(error);
        }
      });
      worker.once('error', reject);
      worker.once('exit', () => reject(Error('Control stopped.')));
      abort = () => {
        Atomics.store(cancelled, 0, 1);
        release(selection, -1);
        release(landing, -1);
        reject(stop.reason);
      };
      stop.addEventListener('abort', abort, { once: true });
    });
    stop.throwIfAborted();
    const action = args.action === 'pressControl' ? 'press' : 'text change';
    return {
      dispatched: args.action,
      verified,
      message: verified
        ? args.action === 'pressControl'
          ? 'Pressed “' + args.label + '”. A related state change was verified.'
          : args.label
            ? 'The field now contains the requested text.'
            : 'Text inserted and verified.'
        : 'The ' + action + ' could not be verified. Check the result before repeating.',
    };
  } finally {
    stop.removeEventListener('abort', abort);
    Atomics.store(cancelled, 0, 1);
    release(selection, -1);
    release(landing, -1);
    pending.abort();
    void worker.terminate();
  }
}
// Prepare and sample on the same isolated worker. Native AX references and
// numeric state stay there. No keystrokes, document text or screenshots cross.
async function prepareReadback(request, signal) {
  signal.throwIfAborted();
  const gate = new Int32Array(new SharedArrayBuffer(4));
  const worker = new Worker(
    `const {workerData:w,parentPort}=require('node:worker_threads');
     const ready=()=>{
       parentPort.postMessage('ready');
       Atomics.wait(w.gate,0,0,500);
       return Atomics.load(w.gate,0)===1;
     };
     const r=w.request;
     const result=require(w.path).prepareReadback(
       r.action, r.x, r.y, r.amount, r.target, r.area, ready, w.gate
     );
     parentPort.postMessage(result===true);`,
    { eval: true, workerData: { path: nativePath(), request, gate } },
  );
  const ready = Promise.withResolvers();
  const done = Promise.withResolvers();
  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    signal.removeEventListener('abort', close);
    Atomics.store(gate, 0, -1);
    Atomics.notify(gate, 0);
    ready.resolve(false);
    done.resolve(false);
    void worker.terminate();
  }
  let timer = setTimeout(close, 220);
  worker.on('message', (value) => {
    if (value === 'ready') {
      clearTimeout(timer);
      timer = setTimeout(close, 550);
      ready.resolve(true);
    } else {
      done.resolve(value === true);
      close();
    }
  });
  worker.once('error', close);
  worker.once('exit', close);
  signal.addEventListener('abort', close, { once: true });
  if (!(await ready.promise)) return null;
  return {
    confirm() {
      release(gate, 1);
      return done.promise;
    },
    close,
  };
}

module.exports = { control, warmUp, prepareReadback };
