// Exercise the packaged main process, isolated preload and Settings together.
// Only the test window is marked visible to the permission gates. No OS input,
// media, network, global hotkeys or access to the current user's preferences.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const os = require('node:os');
if (!process.versions.electron) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'astra-v2-boot-'));
  try {
    require('node:child_process').execFileSync(require('electron'), [__filename, dir], {
      stdio: 'inherit',
      timeout: 30000,
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  return;
}
const { app, globalShortcut, systemPreferences, session, dialog } = require('electron');
const root = process.env.ASTRA_ASAR || path.resolve(__dirname, '..');
const load = (file) => require(path.join(root, 'src/main', file));
const dir = process.argv[2];
app.setPath('userData', dir);
app.setPath('appData', dir);
app.setActivationPolicy('prohibited');
app.commandLine.appendSwitch('disable-background-networking');
fs.writeFileSync(
  path.join(dir, 'prefs.json'),
  JSON.stringify({
    provider: 'ollama',
    setupStep: 'complete',
    autoStart: false,
    pointer: false,
    setupDismissed: true,
  }),
);
globalShortcut.register = () => true;
globalShortcut.unregisterAll = () => {};
systemPreferences.getMediaAccessStatus = () => 'denied';
systemPreferences.isTrustedAccessibilityClient = () => false;
dialog.showMessageBox = () => assert.fail('Unexpected dialog');
let errors = [];
global.fetch = async () => {
  errors.push('Network');
  throw Error('No network');
};
load('access.js').loadNative = () => ({
  screenAllowed: () => false,
  canPost: () => false,
  installedApps: () => [],
  frontBundle: () => 'com.apple.iWork.Pages',
  voiceAccess: () => 'ask',
  speechVoices: () => [],
});
load('menu.js').createMenu = () => ({ refresh() {}, bounds() {}, destroy() {}, pointerPosition() {} });
const sleep = require('node:timers/promises').setTimeout;
let overlay;
app.on('browser-window-created', (_, w) => {
  w.on('show', () => assert.fail('Test surfaced'));
  w.on('focus', () => assert.fail('Test focused'));
  w.show = w.showInactive = w.focus = () => {};
  if (overlay) return;
  overlay = w;
  w.webContents.on('console-message', (e) => {
    if (e.level === 'error') errors.push(e.message.slice(0, 160));
  });
});
app.whenReady().then(() => {
  session.defaultSession.setPermissionRequestHandler((_a, _b, reply) => reply(false));
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['https://*/*', 'http://*/*'] }, (_, reply) => {
    errors.push('HTTP');
    reply({ cancel: true });
  });
});
process.on('unhandledRejection', (e) => {
  console.error(e);
  app.exit(1);
});
load('index.js');
app
  .whenReady()
  .then(async () => {
    const run = (code) => overlay.webContents.executeJavaScript(code);
    const until = async (code) => {
      for (let i = 0; i < 120; i++) {
        if (overlay && (await run(code).catch(() => false))) return;
        await sleep(40);
      }
      throw Error('Timed out checking ' + code + ' ' + errors.join(' '));
    };
    await until('typeof preferences!=="undefined" && preferences.setupStep==="complete"');
    overlay.isVisible = () => true;
    await run('openSettings("tools")');
    await until('api.readiness().then(items=>items?.length>=8)');
    await run('selectPage("workspace")');
    assert.equal((await run('api.studio({})')).state.phase, 'idle');
    assert.equal((await run('api.browserBridge("status")')).enabled, false);
    await run('selectPage("layout")');
    const result = await run(
      'api.shortcuts({item:{app:"Pages",phrase:"Fresh page",command:"Open a blank document in Pages"}})',
    );
    assert.equal(result.list.length, 1);
    assert.equal(await run('api.canPlan("run shortcut fresh page")'), true);
    assert.equal(await run('api.canPlan("show numbers")'), true);
    assert.equal((await run('api.workflows()')).items.length, 0);
    assert.equal((await run('api.speechVocabulary()')).entries.length, 0);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'prefs.json'))).shortcuts.length, 1);
    const reply = await run('api.runBenchmark({id:"suite"})');
    assert.equal(reply?.report?.total, 1378, JSON.stringify(reply));
    await run('selectPage("privacy")');
    await sleep(200);
    assert.deepEqual(errors, []);
    console.log('Hidden boot passed · actual IPC and disposable Settings profile');
    app.exit(0);
  })
  .catch((err) => {
    console.error(err);
    app.exit(1);
  });
