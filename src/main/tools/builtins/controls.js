'use strict';

const { Worker } = require('node:worker_threads');

// Keep AX traversal off the main thread. Worker.terminate() cannot interrupt
// native code, so hand it a shared cancellation flag as well.
async function control(args, bundle, signal) {
  if (process.platform !== 'darwin') throw Error('Accessibility controls require macOS.');
  const stop = AbortSignal.any([signal, AbortSignal.timeout(7500)]);
  stop.throwIfAborted();
  const cancelled = new Int32Array(new SharedArrayBuffer(4));
  const worker = new Worker(
    "const {parentPort,workerData:w}=require('node:worker_threads'); parentPort.postMessage(require(w.path).control(w.bundle,w.action,w.label,w.text,w.cancelled));",
    {
      eval: true,
      workerData: {
        path: require.resolve('../../access.node').replace('/app.asar/', '/app.asar.unpacked/'),
        bundle: bundle || '',
        action: args.action,
        label: args.label?.trim() || '',
        text: args.text || '',
        cancelled,
      },
    },
  );
  try {
    const verified = await new Promise((resolve, reject) => {
      worker.once('message', resolve);
      worker.once('error', reject);
      worker.once('exit', () => reject(Error('Control stopped.')));
      stop.addEventListener(
        'abort',
        () => {
          Atomics.store(cancelled, 0, 1);
          reject(stop.reason);
        },
        { once: true },
      );
    });
    stop.throwIfAborted();
    const action = args.action === 'pressControl' ? 'Press' : 'Text';
    return {
      dispatched: args.action,
      verified,
      message: verified
        ? args.label
          ? 'The field now contains the requested text.'
          : 'Text inserted and verified.'
        : action + ' sent. Check the result before repeating.',
    };
  } finally {
    void worker.terminate();
  }
}
module.exports = { control };
