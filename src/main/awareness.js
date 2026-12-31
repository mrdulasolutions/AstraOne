'use strict';
const { Worker } = require('node:worker_threads');
const { createHash, randomBytes } = require('node:crypto');
const key = (label, salt) =>
  createHash('sha256')
    .update(salt)
    .update(label.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase())
    .digest('base64url');

function observeDisplays(displays, salt, signal) {
  const flag = new Int32Array(new SharedArrayBuffer(4));
  const worker = new Worker(
    `
  const {parentPort,workerData:w}=require('node:worker_threads');
  const {createHash}=require('node:crypto');
  const digest=${key.toString()};
  const native=require(w.path), result=[];
  for(const area of w.displays){
    if(Atomics.load(w.flag,0))break;
    const win=native.displayWindow(area);
    if(!win){result.push({area,empty:true});continue;}
    const json=native.observeWindow(area,win.identity,w.flag);
    if(!json || native.displayWindow(area)?.identity!==win.identity){result.push({area,partial:true});continue;}
    const labels=JSON.parse(json).filter(c=>c.enabled!==false && c.label && c.label.length<100 &&
      !/Field|TextArea|ComboBox/.test(c.role)).map(c=>digest(c.label,w.salt));
    result.push({area,identity:win.identity,labels});
  }
  parentPort.postMessage(result);
 `,
    {
      eval: true,
      workerData: {
        flag,
        displays,
        salt,
        path: require.resolve('./access.node').replace('/app.asar/', '/app.asar.unpacked/'),
      },
    },
  );
  return new Promise((resolve, reject) => {
    const abort = () => {
      Atomics.store(flag, 0, 1);
      reject(signal.reason);
    };
    signal.addEventListener('abort', abort, { once: true });
    worker.once('message', resolve);
    worker.once('error', reject);
    worker.once('exit', () => reject(Error('Observation interrupted.')));
    worker.once('exit', () => signal.removeEventListener('abort', abort));
    if (signal.aborted) abort();
  }).finally(() => worker.terminate());
}

// Memory is session-local. A hint only selects a window to inspect again.
// Never use a cached rectangle as input or send the index to a provider.
function createAwareness({ read = observeDisplays, now = Date.now } = {}) {
  let controller,
    owner,
    geometry,
    salt,
    rows = [],
    next = 0,
    until = 0;
  function clear() {
    controller?.abort();
    controller = owner = geometry = salt = undefined;
    rows = [];
    until = next = 0;
  }
  async function tick(scope) {
    if (!scope?.owner || scope.owner.viewOnly || scope.owner.signal?.aborted) return clear();
    const areas = scope.bounds.displays || [{ ...scope.bounds, id: scope.owner.display }];
    const stamp = JSON.stringify(areas);
    if (owner !== scope.owner || geometry !== stamp) {
      clear();
      owner = scope.owner;
      geometry = stamp;
      salt = randomBytes(16).toString('hex');
    }
    if (controller || now() < next || areas.length > 6) return;
    const c = (controller = new AbortController());
    next = now() + 1600;
    const signal = AbortSignal.any([
      c.signal,
      AbortSignal.timeout(2800),
      ...(owner.signal ? [owner.signal] : []),
    ]);
    try {
      const fresh = await read(areas, salt, signal);
      if (c === controller && !signal.aborted && fresh.length === areas.length) {
        rows = fresh;
        until = now() + 3400;
      }
    } catch {
      if (c === controller) rows = [];
    } finally {
      if (c === controller) controller = undefined;
    }
  }
  function find(label, scope, native) {
    if (
      !scope?.owner ||
      owner !== scope.owner ||
      owner.signal?.aborted ||
      owner.viewOnly ||
      now() >= until ||
      !scope.bounds.displays ||
      geometry !== JSON.stringify(scope.bounds.displays) ||
      !rows.length
    )
      return;
    if (rows.some((r) => r.partial)) return;
    const hash = key(label, salt);
    const matches = rows.filter((r) => r.labels?.includes(hash));
    if (!matches.length) return;
    if (rows.some((r) => native.displayWindow(r.area)?.identity !== r.identity))
      throw Error('The display changed. Name the display and try again.');
    if (matches.length > 1) throw Error('That control is on multiple displays. Say left or right.');
    return { id: matches[0].area.id, identity: matches[0].identity };
  }
  return { clear, tick, find };
}
module.exports = { createAwareness, observeDisplays, key };
