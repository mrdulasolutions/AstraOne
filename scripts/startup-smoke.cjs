// Fresh launch with both permissions. Route all media to synthetic sources before boot can complete.
const { app, BrowserWindow, systemPreferences, desktopCapturer, dialog } = require('electron');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const { Tray } = require('electron');
const listen = Tray.prototype.on;
let menuBar;
Tray.prototype.on = function (event, ...args) {
  if (event === 'click') menuBar = this;
  return listen.call(this, event, ...args);
};
const root = process.env.ASTRA_ASAR || path.join(__dirname, '..');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'astra-boot-'));
app.setPath('userData', temp);
fs.writeFileSync(
  path.join(temp, 'prefs.json'),
  JSON.stringify({ provider: 'ollama', setupStep: 'complete', setupDismissed: true, ollamaModel: 'test' }),
);
const access = require(path.join(root, 'src/main/access.js'));
const actual = access.createAccess;
let release;
const ready = new Promise((resolve) => {
  release = resolve;
});
access.loadNative = () => ({ screenAllowed: () => true, canPost: () => true });
access.createAccess = (opts) => {
  const original = actual(opts);
  return {
    ...original,
    async handle(action) {
      await ready;
      return original.handle(action);
    },
  };
};
systemPreferences.getMediaAccessStatus = () => 'granted';
systemPreferences.isTrustedAccessibilityClient = () => true;
dialog.showMessageBox = async () => ({ response: 0 });
let card,
  second,
  primary,
  extra,
  connected = true;
app.whenReady().then(() => {
  const { screen } = require('electron');
  primary = screen.getPrimaryDisplay();
  extra = {
    id: 998899,
    label: 'Test secondary',
    size: { width: 800, height: 600 },
    bounds: { x: -800, y: -150, width: 800, height: 600 },
  };
  screen.getAllDisplays = () => (connected ? [primary, extra] : [primary]);
});
desktopCapturer.getSources = async () => [
  Object.assign(second.webContents.mainFrame, { display_id: String(extra.id) }),
  Object.assign(card.webContents.mainFrame, { display_id: String(primary.id) }),
];
let calls = 0;
global.fetch = async () => {
  calls++;
  throw Error('Unexpected provider request');
};
require(path.join(root, 'src/main/index.js'));
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
app
  .whenReady()
  .then(async () => {
    const overlay = BrowserWindow.getAllWindows().find((w) => w.isFocusable());
    const run = (code) => overlay.webContents.executeJavaScript(code, false);
    async function until(code) {
      for (let i = 0; i < 240; i++) {
        if (await run(code)) return;
        await wait(80);
      }
      throw Error(code + ' · ' + (await run('document.body.innerText')));
    }
    card = new BrowserWindow({ show: false, webPreferences: { backgroundThrottling: false } });
    second = new BrowserWindow({
      show: false,
      width: 432,
      height: 350,
      webPreferences: { backgroundThrottling: false },
    });
    await second.loadURL('data:text/html,<body style="background:orange"></body>');
    await card.loadURL('data:text/html,<body style="background:teal"></body>');
    await until('document.getElementById("providerName")?.textContent==="Ollama"');
    await run(`window.ctx=new AudioContext({sampleRate:16000});
    const getVideo=navigator.mediaDevices.getDisplayMedia.bind(navigator.mediaDevices);
    window.tracks=[];
    navigator.mediaDevices.getDisplayMedia=async opts=>{const stream=await getVideo(opts);tracks.push(stream.getVideoTracks()[0]);return stream;};
    window.sink=ctx.createMediaStreamDestination();
    navigator.mediaDevices.getUserMedia=async()=>sink.stream.clone();
    true`);
    release();
    await until('feed.ready && voicePhase==="standby"');
    assert.ok(await run('compact() && !feed.viewOnly && speech.enabled'));
    assert.equal(overlay.isVisible(), false);
    const companion = BrowserWindow.getAllWindows().find((w) =>
      w.webContents.getURL().endsWith('/pointer.html'),
    );
    assert.ok(companion?.isVisible() && !companion.isFocusable());
    const icon = require(path.join(root, 'src/main/menu.js')).menuIcon();
    assert.ok(icon.isTemplateImage() && !icon.isEmpty());
    assert.deepEqual(icon.getSize(), { width: 18, height: 18 });
    assert.deepEqual(icon.getScaleFactors().sort(), [1, 2]);
    await companion.webContents.executeJavaScript('document.images[0].decode()');
    assert.ok(menuBar);
    const states = [];
    require('electron').ipcMain.on('glass:activity', (_, s) => states.push(s.docked));
    const transitions = [];
    for (const event of ['show', 'hide']) overlay.on(event, () => transitions.push(event));
    menuBar.emit('click');
    await until('!compact()');
    await wait(350);
    assert.ok(!states.includes(true), 'Opening must never request a hide: ' + JSON.stringify(states));
    assert.deepEqual(transitions, ['show'], 'A single tray click must never hide and reopen the popover');
    assert.ok(overlay.isVisible());
    assert.ok(await run('document.activeElement.id==="prompt"'));
    overlay.emit('blur');
    overlay.emit('focus');
    await wait(200);
    assert.ok(overlay.isVisible() && (await run('!compact()')));
    menuBar.emit('click');
    await until('compact()');
    assert.ok(await run('feed.ready && speech.enabled'));
    menuBar.emit('click');
    await until('!compact()');
    await until('!document.getElementById("displayRow").hidden');
    assert.equal(await run('tracks.length'), 1);
    await run(
      'const select=document.getElementById("menuDisplay");select.value="998899";select.dispatchEvent(new Event("change"))',
    );
    await until('feed.ready && preferences.displayId===998899 && tracks.length===2');
    assert.ok(await run('tracks[0].readyState==="ended" && tracks[1].readyState==="live"'));
    assert.notEqual(await run('tracks[0].getSettings().width'), await run('tracks[1].getSettings().width'));
    assert.equal(JSON.parse(fs.readFileSync(path.join(temp, 'prefs.json'))).displayId, extra.id);
    await run(`window.composite=[];
      const encode=HTMLCanvasElement.prototype.toBlob;
      HTMLCanvasElement.prototype.toBlob=function(...args){
        const ctx=this.getContext('2d');
        window.composite=[...ctx.getImageData(10,10,1,1).data,...ctx.getImageData(this.width-10,this.height-10,1,1).data];
        return encode.apply(this,args);
      };
      select.value='all';select.dispatchEvent(new Event('change'))`);
    await until(
      'feed.ready && preferences.scope==="all" && tracks.length===4 && composite[0]>220 && composite[5]>100 && composite[6]>100',
    );
    assert.ok(await run('tracks[1].readyState==="ended" && tracks.slice(2).every(t=>t.readyState==="live")'));
    connected = false;
    require('electron').screen.emit('display-removed', {}, extra);
    await until(
      '!feed.active && tracks[1].readyState==="ended" && document.getElementById("menuDisplay").value===""',
    );
    assert.equal(await run('tracks.length'), 4);
    assert.ok(await run('tracks.every(t=>t.readyState==="ended")'));
    assert.equal(calls, 0);
    console.log('Switched between two synthetic displays. Disconnect stopped capture.');
    await run('document.getElementById("btnPanic").click()');
    await until('!feed.active && !speech.active');
    await run('menuAction("ask");document.getElementById("mode").click()');
    await wait(1700);
    assert.ok(await run('!feed.active && !speech.active'));
    console.log('Fresh launch with both grants passed. No model traffic and no restart after Stop.');
    app.exit(0);
  })
  .catch((error) => {
    console.error(error);
    app.exit(1);
  });
app.on('will-quit', () => fs.rmSync(temp, { recursive: true, force: true }));
