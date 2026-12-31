'use strict';

const { Worker } = require('node:worker_threads');

// A worker holds the original AX window, selection, and attributed text until
// readback. The main process receives only state and the request to recheck
// the approval pin. Gate 0 = inspect, 1 = granted, 2 = action claimed, -1 = stop.
async function nativeProbe(style, area, authorize, stop) {
  const path = require.resolve('../../access.node').replace('/app.asar/', '/app.asar.unpacked/');
  const gate = new Int32Array(new SharedArrayBuffer(4));
  const worker = new Worker(
    `const {workerData:w,parentPort}=require('node:worker_threads');
    const ready=()=>{
      parentPort.postMessage({at:Date.now()});
      Atomics.wait(w.gate,0,0,500);
      return Atomics.load(w.gate,0)===1;
    };
    const result=require(w.path).formatSelection(w.style,w.area,ready,w.gate);
    parentPort.postMessage(result===true);`,
    { eval: true, workerData: { path, style, area, gate } },
  );
  return new Promise((resolve, reject) => {
    let closed = false;
    function finish(verified, error) {
      if (closed) return;
      closed = true;
      stop.removeEventListener('abort', abort);
      const changed = Atomics.exchange(gate, 0, -1) === 2;
      Atomics.notify(gate, 0);
      void worker.terminate();
      if (error && !changed) reject(error);
      else resolve({ verified: verified === true, changed });
    }
    const abort = () => finish(false, stop.reason);
    worker.on('message', (value) => {
      if (closed) return;
      if (typeof value === 'boolean') return finish(value);
      try {
        authorize();
        const age = Date.now() - value.at;
        if (!(age >= 0 && age < 150) || Atomics.compareExchange(gate, 0, 0, 1) !== 0)
          throw Error('The selection check expired.');
        Atomics.notify(gate, 0);
      } catch (error) {
        finish(false, error);
      }
    });
    worker.once('error', (error) => finish(false, error));
    worker.once('exit', () => finish(false));
    stop.addEventListener('abort', abort, { once: true });
    if (stop.aborted) abort();
  });
}

async function formatSelection(style, env, signal, probe = nativeProbe) {
  if (!['bold', 'italic', 'underline'].includes(style)) throw Error('Unsupported text style.');
  const stop = AbortSignal.any([signal, AbortSignal.timeout(4000)]);
  const assertCurrent = () => {
    stop.throwIfAborted();
    if (!env.assertTarget || !env.access() || env.focused() || !env.applications.isFront('Pages'))
      throw Error('Select text in the foreground Pages window first.');
    env.assertTarget();
  };
  assertCurrent();
  let authorized = false;
  const result = await probe(
    style,
    env.displayArea?.(),
    () => {
      if (authorized) throw Error('The selection can only be changed once.');
      assertCurrent();
      authorized = true;
    },
    stop,
  );
  if (!result.verified || (result.changed && !authorized))
    return {
      verified: false,
      message: result.changed
        ? 'Could not confirm formatting. Check the Pages selection before repeating.'
        : 'The selection or Format menu is unavailable. No change was made.',
    };
  assertCurrent();
  return {
    verified: true,
    message: result.changed
      ? 'Applied ' + style + ' and verified the Pages selection.'
      : 'The Pages selection already has ' + style + ' formatting.',
  };
}

module.exports = { formatSelection };
