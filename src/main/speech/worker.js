'use strict';
const { prepare, files, unifiedFiles } = require('./models');
const { intent } = require('./intent');
const { prepareIntent } = require('./endpoint');

const port = process.parentPort;
let revision = 0;
const send = (value) => port.postMessage({ ...value, revision });
let engine,
  mode = 'standby',
  shortName = false,
  stayAwake = false,
  timeout,
  installed = false;
function change(next) {
  mode = next;
  clearTimeout(timeout);
  if (mode === 'conversation' && stayAwake) return;
  if (mode === 'conversation' || mode === 'once' || mode === 'dictate') {
    timeout = setTimeout(() => {
      if (engine.busy) return change(mode);
      engine.reset();
      change('standby');
      send({ type: 'idle' });
    }, 20000);
  }
}
let early = false;
function onPartial(text) {
  const prepared = prepareIntent(text, mode, shortName);
  if (!early && (mode === 'conversation' || mode === 'once') && text.trim() && prepared.holdMs > 0) {
    early = true;
    send({ type: 'prepare' });
  }
  if (prepared.hearing && !early) {
    early = true;
    send({ type: 'hearing' });
  }
  return prepared;
}
function onSpeech(text, endpoint) {
  if (early) send({ type: 'settled' });
  early = false;
  if (!text) return;
  const result = intent(text, mode, shortName);
  if (!result) return;
  if (result.type === 'wake' || result.type === 'command') change('conversation');
  if (['idle', 'dictation', 'cancel'].includes(result.type)) change('standby');
  send(result.type === 'command' && endpoint ? { ...result, endpoint } : result);
}
async function load({ dir, install, unified }) {
  if (installed) return;
  const cached = (unified ? unifiedFiles : files).every(
    ([name, size]) =>
      require('node:fs').statSync(require('node:path').join(dir, name), { throwIfNoEntry: false })?.size ===
      size,
  );
  if (cached && !install) send({ type: 'loading' });
  if (!(await prepare(dir, (percent) => send({ type: 'progress', percent }), install, unified))) {
    send({ type: 'missing' });
    return;
  }
  if (install) send({ type: 'loading' });
  installed = true;
  engine = require('./recognizer').recognizer(dir, onSpeech, unified, onPartial);
  send({ type: 'ready' });
}
port.on('message', async ({ data }) => {
  try {
    if (data.type === 'load') return await load(data);
    if (!engine) return;
    if (data.type === 'mode') {
      revision = data.revision;
      engine.reset();
      early = false;
      stayAwake = data.stayAwake === true;
      change(data.mode);
      shortName = data.shortName;
    } else if (data.type === 'audio') {
      engine.audio(Float32Array.from(new Int16Array(data.buffer), (x) => x / 32768));
    } else if (data.type === 'flush') {
      const previous = mode;
      engine.flush();
      if (mode === previous && mode !== 'conversation') send({ type: 'idle' });
    } else if (data.type === 'extend' && mode === 'conversation') change(mode);
  } catch (e) {
    send({ type: 'error', error: e.message });
  }
});
