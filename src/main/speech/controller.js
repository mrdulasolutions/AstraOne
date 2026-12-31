'use strict';
const { join } = require('node:path');
const { app, ipcMain, utilityProcess, dialog } = require('electron');
const vocabulary = require('./vocabulary');

function setupSpeech({ available, getWindow, panic, emit, loadPrefs, savePrefs }) {
  let terms = vocabulary.normalize(loadPrefs().speechVocabulary) || [];
  ipcMain.handle('speech:vocabulary', (event, value) => {
    const window = getWindow();
    if (
      !window?.isVisible() ||
      event.sender !== window.webContents ||
      event.senderFrame !== window.webContents.mainFrame
    )
      return { ok: false };
    if (value !== undefined) {
      const entries = vocabulary.normalize(value);
      if (!entries) return { ok: false };
      savePrefs({ ...loadPrefs(), speechVocabulary: entries });
      terms = entries;
    }
    return { ok: true, entries: terms };
  });
  let child,
    ready = false,
    session;
  const notify = (event) => emit('speech:event', { ...event, session });
  function stop() {
    const current = child;
    child = null;
    ready = false;
    current?.kill();
  }
  function fail(error) {
    notify({ type: 'error', error });
    stop();
  }
  ipcMain.handle('speech:options', (_, options) => {
    const prefs = loadPrefs();
    if (options) {
      prefs.shortName = !!options.shortName;
      prefs.stayAwake = options.stayAwake === true;
      prefs.dictation = ['v3', 'cloud'].includes(options.dictation) ? options.dictation : 'unified';
      savePrefs(prefs);
    }
    const { files, unifiedFiles } = require('./models');
    const installed = (name, manifest) =>
      manifest.every(
        ([file, size]) =>
          require('node:fs').statSync(join(app.getPath('appData'), 'AstraOne', 'models', name, file), {
            throwIfNoEntry: false,
          })?.size === size,
      );
    return {
      shortName: !!prefs.shortName,
      stayAwake: prefs.stayAwake === true,
      dictation: prefs.dictation || 'unified',
      unified: installed('parakeet-unified', unifiedFiles),
      v3: installed('parakeet-v3', files),
    };
  });
  ipcMain.on('speech:start', (event, id, multilingual) => {
    const unified = !multilingual;
    const dir = join(
      app.getPath('appData'),
      'AstraOne',
      'models',
      unified ? 'parakeet-unified' : 'parakeet-v3',
    );
    const window = getWindow();
    if (event.sender !== window?.webContents) return;
    if (!available()) {
      emit('speech:event', { session: id, type: 'error', error: 'Show AstraOne before starting voice.' });
      return;
    }
    stop();
    session = id;
    const worker = (child = utilityProcess.fork(join(__dirname, 'worker.js'), [], {
      serviceName: 'AstraOne speech',
    }));
    worker.once('spawn', () => {
      if (child === worker) worker.postMessage({ type: 'load', unified, dir });
    });
    worker.once('exit', () => {
      if (child === worker) fail('Parakeet stopped. Start the microphone again.');
    });
    worker.on('message', async (message) => {
      if (child !== worker) return;
      if (message.type === 'missing') {
        const { response } = await dialog.showMessageBox(...(window.isVisible() ? [window] : []), {
          type: 'question',
          buttons: ['Cancel', 'Download'],
          defaultId: 1,
          cancelId: 0,
          message: 'Download local speech recognition?',
          detail:
            'Parakeet and Silero need up to 674 MB. The models are verified and saved on this Mac. Your audio stays local.',
        });
        if (child !== worker) return;
        if (response !== 1) return fail('Speech setup cancelled.');
        worker.postMessage({ type: 'load', unified, dir, install: true });
        return;
      }
      if (message.type === 'ready') ready = true;
      if (message.type === 'stop') return panic();
      if (message.type === 'error') return fail(message.error);
      notify(vocabulary.correct(message, terms));
    });
  });
  ipcMain.on('speech:input', (event, id, packet) => {
    if (id !== session || event.sender !== getWindow()?.webContents) return;
    if (packet.type === 'stop') return stop();
    if (!ready || !child) return;
    if (packet.type === 'audio' && packet.buffer instanceof ArrayBuffer && packet.buffer.byteLength === 2048)
      child.postMessage(packet);
    if (
      packet.type === 'mode' &&
      ['once', 'dictate', 'stopOnly', 'conversation', 'standby'].includes(packet.mode)
    )
      child.postMessage(packet);
    if (['flush', 'extend'].includes(packet.type)) child.postMessage({ type: packet.type });
  });
  return { stop, isReady: () => ready && !!child };
}
module.exports = { setupSpeech };
