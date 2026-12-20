'use strict';

const { Worker } = require('node:worker_threads');

// Keep AX traversal off the main thread. Worker.terminate() cannot interrupt
// native code, so hand it a shared cancellation flag as well.
async function control(args, bundle, signal, beforePress, area) {
  if (process.platform !== 'darwin') throw Error('Accessibility controls require macOS.');
  // Allow Chromium's initial AX warm-up, the bounded scan, cursor animation
  // and delayed verification. The user's Stop signal always wins.
  const stop = AbortSignal.any([signal, AbortSignal.timeout(12500)]);
  stop.throwIfAborted();
  const cancelled = new Int32Array(new SharedArrayBuffer(4));
  const landing = new Int32Array(new SharedArrayBuffer(4));
  function release(state) {
    Atomics.compareExchange(landing, 0, 0, state);
    Atomics.notify(landing, 0);
  }
  const worker = new Worker(
    `const {parentPort,workerData:w}=require('node:worker_threads');
    const animate=w.animate ? (x,y)=>{
      parentPort.postMessage({x,y});
      Atomics.wait(w.landing,0,0,1800);
      return Atomics.load(w.landing,0)===1;
    } : undefined;
    parentPort.postMessage(require(w.path).control(
      w.bundle,w.action,w.label,w.text,w.cancelled,animate,w.area,w.context,w.webOnly
    ));`,
    {
      eval: true,
      workerData: {
        path: require.resolve('../../access.node').replace('/app.asar/', '/app.asar.unpacked/'),
        bundle: bundle || '',
        action: args.action,
        label: args.label?.trim() || '',
        text: args.text || '',
        context: args.context?.trim() || '',
        webOnly: args.webOnly ?? false,
        cancelled,
        landing,
        animate: !!beforePress,
        area,
      },
    },
  );
  let abort;
  try {
    const verified = await new Promise((resolve, reject) => {
      worker.on('message', (message) => {
        if (typeof message === 'boolean') return resolve(message);
        Promise.resolve()
          .then(() => {
            stop.throwIfAborted();
            return beforePress(message);
          })
          .then(
            () => release(1),
            (error) => {
              release(-1);
              reject(error);
            },
          );
      });
      worker.once('error', reject);
      worker.once('exit', () => reject(Error('Control stopped.')));
      abort = () => {
        Atomics.store(cancelled, 0, 1);
        release(-1);
        reject(stop.reason);
      };
      stop.addEventListener('abort', abort, { once: true });
    });
    stop.throwIfAborted();
    const action = args.action === 'pressControl' ? 'Press' : 'Text';
    return {
      dispatched: args.action,
      verified,
      message: verified
        ? args.action === 'pressControl'
          ? 'Pressed “' + args.label + '”. The control changed.'
          : args.label
            ? 'The field now contains the requested text.'
            : 'Text inserted and verified.'
        : action + ' sent. Check the result before repeating.',
    };
  } finally {
    stop.removeEventListener('abort', abort);
    Atomics.store(cancelled, 0, 1);
    release(-1);
    void worker.terminate();
  }
}
module.exports = { control };
