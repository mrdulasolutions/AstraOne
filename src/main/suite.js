'use strict';
const { Worker, isMainThread, parentPort } = require('node:worker_threads');
async function trials() {
  const commands = require('./commandsTrials').run().cases;
  const targets = require('./targetsTrials').run().cases;
  const controls = (await require('./controlTrials').run()).cases;
  return { commands, targets, controls, total: commands + targets + controls };
}
if (!isMainThread && require.main === module) trials().then((report) => parentPort.postMessage(report));
function run(signal) {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const worker = new Worker(__filename);
    const stop = () => finish(new Error('Interrupted checks'));
    const timer = setTimeout(stop, 15000);
    signal?.addEventListener('abort', stop, { once: true });
    function finish(error, report) {
      clearTimeout(timer);
      signal?.removeEventListener('abort', stop);
      worker.removeAllListeners('exit');
      void worker.terminate();
      if (error) reject(error);
      else resolve(report);
    }
    worker.once('message', (report) => finish(null, report));
    worker.once('error', finish);
    worker.once('exit', stop);
  });
}
module.exports = { run };
