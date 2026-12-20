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
    workArea: { x: -800, y: -126, width: 800, height: 576 },
    scaleFactor: 1,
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
// Use the actual session and capture IPC. Only the transport to Google is stubbed.
const sessions = [];
require(path.join(root, 'src/main/providers/live.js')).startLive = ({ emit, layout, useTool }) => {
  const session = {
    emit,
    hint: layout,
    useTool,
    frames: 0,
    input(kind) {
      if (kind === 'video') this.frames++;
    },
    stop() {
      this.ended = true;
      emit({ type: 'end' });
    },
  };
  sessions.push(session);
  setTimeout(() => emit({ type: 'ready' }), 80);
  return session;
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
      height: 324,
      useContentSize: true,
      webPreferences: { backgroundThrottling: false },
    });
    await second.loadURL(
      'data:text/html,<body style="background:orange"><h1 style="margin:90px 30px;font:48px system-ui">ASTRAONE</h1><script>setInterval(()=>document.title=String(Date.now()),100)</script></body>',
    );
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
    app.emit('activate');
    await wait(180);
    assert.ok(!overlay.isVisible() && companion.isVisible());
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
    assert.ok(companion.isVisible());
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
    // Enable from General, return to the menu and trigger the same display
    // notifications that accompany a status item title / focus change.
    const { screen } = require('electron');
    const grant = dialog.showMessageBox;
    dialog.showMessageBox = async (_, options) => ({
      response: options.buttons?.indexOf('Enable Full Bypass') === 1 ? 1 : 0,
    });
    await run(
      '$("btnSettings").click();document.querySelector("#permissionMenu [data-mode=bypass]").click()',
    );
    await until('bypassEnabled && !authorizing');
    dialog.showMessageBox = grant;
    const fullBypass =
      'mode==="bypass" && !$("bypassBar").hidden && document.querySelectorAll("[data-mode=bypass][aria-pressed=true]").length===2 && api.getState().then(s=>s.bypassEnabled)';
    await run('$("btnSettingsDone").click()');
    await wait(250);
    assert.ok(await run(fullBypass), 'Done must keep the active grant in both controls');
    menuBar.emit('click');
    await until('compact()');
    menuBar.emit('click');
    await until('!compact()');
    assert.ok(await run(fullBypass), 'Reopening the menu must keep Bypass');
    screen.emit('display-metrics-changed', {}, primary, ['bounds', 'scaleFactor']);
    await wait(180);
    assert.ok(await run(fullBypass), 'Reporting unchanged geometry must not revoke Bypass');
    assert.ok(await run('feed.ready && tracks[0].readyState==="live"'));
    await run(
      'const select=document.getElementById("menuDisplay");select.value="998899";select.dispatchEvent(new Event("change"))',
    );
    await until('feed.ready && preferences.displayId===998899 && tracks.length===2');
    assert.ok(
      !(await run('api.getState().then(s=>s.bypassEnabled)')),
      'A deliberate scope change ends Bypass',
    );
    assert.ok(await run('tracks[0].readyState==="ended" && tracks[1].readyState==="live"'));
    assert.notEqual(await run('tracks[0].getSettings().width'), await run('tracks[1].getSettings().width'));
    assert.equal(JSON.parse(fs.readFileSync(path.join(temp, 'prefs.json'))).displayId, extra.id);
    assert.ok(companion.isVisible(), 'Cursor stays visible when pinned to the second display');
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
    // macOS can report a metrics event without a change in display geometry.
    // This must not tear down All displays as if a monitor was just added.
    screen.emit('display-metrics-changed', {}, primary, []);
    screen.emit('display-metrics-changed', {}, extra, ['bounds', 'workArea']);
    screen.emit('display-metrics-changed', {}, primary, ['scaleFactor', 'rotation']);
    await wait(250);
    assert.ok(await run('feed.ready && tracks.slice(2).every(t=>t.readyState==="live")'));
    async function choose(id, liveMode, selector = 'menuDisplay') {
      const n = await run('tracks.length');
      const old = sessions.at(-1);
      const value = JSON.stringify(String(id));
      assert.equal(await run('$(' + JSON.stringify(selector) + ').disabled'), false);
      await run(
        '(()=>{const el=$(' +
          JSON.stringify(selector) +
          ');el.value=' +
          value +
          ';el.dispatchEvent(new Event("change"))})()',
      );
      const count = id === 'all' ? 2 : 1;
      await until(
        '!switchingDisplay && ' +
          (liveMode ? 'live.ready' : 'feed.ready') +
          ' && tracks.length===' +
          (n + count),
      );
      assert.ok(
        await run(
          'tracks.slice(0,' +
            n +
            ').every(t=>t.readyState==="ended") && tracks.slice(' +
            n +
            ').every(t=>t.readyState==="live")',
        ),
      );
      assert.ok(await run('$("menuDisplay").value===' + value + ' && $("settingsDisplay").value===' + value));
      const saved = JSON.parse(fs.readFileSync(path.join(temp, 'prefs.json')));
      assert.equal(saved.scope, id === 'all' ? 'all' : 'primary');
      if (id !== 'all') {
        assert.equal(saved.displayId, id);
        assert.equal(saved.allDisplayIds, undefined);
        await until(
          id === extra.id ? 'composite[0]>220 && composite[4]>220' : 'composite[0]<50 && composite[4]<50',
        );
      } else await until('composite[0]>220 && composite[4]<50');
      if (liveMode) {
        assert.ok(old.ended);
        const next = sessions.at(-1);
        if (id === 'all')
          assert.deepEqual(
            next.hint.displays.map((d) => d.id),
            [primary.id, extra.id],
          );
        else assert.deepEqual(next.hint, id === extra.id ? extra.bounds : primary.bounds);
        old.emit({ type: 'end' });
        await assert.rejects(
          async () => old.useTool('astra.desktop', { action: 'inspect' }, new AbortController().signal),
          /ended/,
        );
        await wait(100);
        assert.ok(next.frames > 0 && (await run('live.ready')));
      }
    }
    await choose(extra.id, false, 'settingsDisplay');
    await choose(primary.id, false);
    await choose('all', false);
    await run(
      'speech.stop();api.setProviderApiKey({providerId:"gemini",key:"offline-placeholder"}).then(()=>refreshState())',
    );
    await run('live.start(true,true,feed.id)');
    await until('live.ready && !feed.active');
    sessions.at(-1).emit({ type: 'input', text: 'test' });
    await until('liveBusy');
    assert.ok(companion.isVisible());
    sessions.at(-1).emit({ type: 'turn' });
    await until('!liveBusy');
    assert.ok(companion.isVisible());
    screen.emit('display-metrics-changed', {}, extra, ['bounds', 'scaleFactor']);
    await wait(180);
    assert.ok(await run('live.ready'), 'Unchanged metrics must keep the Live session');
    assert.equal(sessions.length, 1);
    await choose(extra.id, true);
    async function readLabel() {
      const job = sessions
        .at(-1)
        .useTool(
          'astra.desktop',
          { action: 'inspectText', displayId: extra.id, query: 'ASTRA' },
          AbortSignal.timeout(18000),
        );
      // Only approve this fixture's read on the generated secondary window.
      await until('pendingApproval?.args?.action==="inspectText" && pendingApproval.args.displayId===998899');
      await run('resolveApproval("approve");true');
      const result = await job;
      const text = result.items.find((item) => item.label.toUpperCase().includes('ASTRA'));
      assert.equal(text?.displayId, extra.id);
      assert.ok(text.position[0] < 0 && text.local.x > 0);
      return text;
    }
    const onOne = await readLabel();
    await choose(primary.id, true);
    await choose('all', true);
    await choose(primary.id, true);
    await choose('all', true);
    const onBoth = await readLabel();
    assert.ok(Math.abs(onBoth.local.x - onOne.local.x) < 5);
    assert.notEqual(onBoth.target.x, onOne.target.x);
    console.log('Apple Vision read the same text in single and combined live streams.');
    connected = false;
    require('electron').screen.emit('display-removed', {}, extra);
    await until('!feed.active && !live.active && document.getElementById("menuDisplay").value===""');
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
