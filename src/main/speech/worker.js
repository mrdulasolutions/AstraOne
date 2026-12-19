'use strict';
const { prepare, files, unifiedFiles } = require('./models');
const { intent } = require('./intent');

const port = process.parentPort;
const send = (value) => port.postMessage(value);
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
      engine.reset();
      change('standby');
      send({ type: 'idle' });
    }, 20000);
  }
}
let early = false;
function onPartial(text) {
  if (mode === 'stopOnly' || mode === 'dictate') return;
  const result = intent(text, mode, shortName);
  // Wait for the final utterance to distinguish “stop” from “stop by …”.
  if (result?.type === 'stop') return;
  if (mode === 'standby' && result && !early) {
    early = true;
    send({ type: 'hearing' });
  }
}
function onSpeech(text) {
  if (early) send({ type: 'settled' });
  early = false;
  const result = intent(text, mode, shortName);
  if (!result) return;
  if (result.type === 'wake' || result.type === 'command') change('conversation');
  if (result.type === 'idle' || result.type === 'dictation') change('standby');
  send(result);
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
