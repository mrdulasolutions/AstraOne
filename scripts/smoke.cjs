// Isolated Electron integration test. No credentials, live input, desktop captures or OS input.
const { app, BrowserWindow, dialog } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'astra-smoke-'));
app.setPath('userData', temp);
fs.writeFileSync(
  path.join(temp, 'prefs.json'),
  JSON.stringify({ setupDismissed: true, autoStart: false, pointer: false }),
);
let screenAllowed = false;
require(
  process.env.ASTRA_ASAR ? path.join(process.env.ASTRA_ASAR, 'src/main/access.js') : '../src/main/access',
).loadNative = () => ({
  screenAllowed: () => screenAllowed,
  canPost: () => false,
});
const browserCalls = [];
const browser = require(
  path.join(process.env.ASTRA_ASAR || path.join(__dirname, '..'), 'src/main/tools/builtins/applications.js'),
);
const originalCreate = browser.createApplications;
browser.createApplications = (native) =>
  originalCreate(native, async (exe, args) => {
    assert.equal(exe, '/usr/bin/osascript');
    assert.match(args[1], /tell application id "at.studio.AsideBrowser"/);
    browserCalls.push(exe);
    if (browserCalls.length === 2) throw Object.assign(Error('denied'), { stderr: '(-1743)' });
    return { stdout: 'verified\n' };
  });
const liveSessions = [];
const panes = [];
require('electron').shell.openExternal = async (url) => panes.push(url.split('?')[1]);
require(
  path.join(process.env.ASTRA_ASAR || path.join(__dirname, '..'), 'src/main/providers/live.js'),
).startLive = ({ emit, share, control }) => {
  const session = {
    emit,
    share,
    control,
    inputs: [],
    input(kind, data) {
      this.inputs.push({ kind, text: kind === 'text' ? data : undefined });
    },
    stop() {
      emit({ type: 'end' });
    },
  };
  liveSessions.push(session);
  return session;
};
const localFetch = global.fetch;
const a2a = require(path.join(process.env.ASTRA_ASAR || path.join(__dirname, '..'), 'src/main/a2a'));
const newBridge = a2a.createBridge;
a2a.createBridge = (options) => newBridge({ ...options, port: 0 });
const errors = [];
let releaseCommand;
const requests = [];
const cerebrasRequests = [];
global.fetch = async (url, opts) => {
  if (url === 'https://api.github.com/repos/mrdulasolutions/AstraOne/releases/latest') {
    return Response.json({ tag_name: 'v0.1.0', prerelease: false, draft: false, assets: [] });
  }
  if (url === 'https://api.cerebras.ai/v1/chat/completions') {
    const body = JSON.parse(opts.body);
    cerebrasRequests.push({ body, authorized: opts.headers.authorization === 'Bearer offline-placeholder' });
    if (body.model === 'cancel-test')
      await new Promise((_, reject) =>
        opts.signal.addEventListener('abort', () => reject(Error('cancelled'))),
      );
    return new Response('offline-placeholder', { status: 401 });
  }
  if (url.endsWith('/models')) return Response.json({ data: [{ id: 'test-vision' }] });
  assert.equal(url, 'http://127.0.0.1:11434/v1/chat/completions');
  const body = JSON.parse(opts.body);
  requests.push(body);
  const prompt = body.messages.at(-1).content;
  if (Array.isArray(prompt) && prompt[0]?.text === 'Check panel stability') {
    await new Promise((resolve) => {
      releaseCommand = resolve;
    });
    opts.signal.throwIfAborted();
  }
  if (prompt === 'Wait')
    await new Promise((_, reject) =>
      opts.signal.addEventListener('abort', () => reject(new Error('cancelled'))),
    );
  const message = { content: 'AstraOne is ready.' };
  if (prompt === 'Input' || prompt === 'Guide') {
    message.tool_calls = [
      {
        id: 'test',
        type: 'function',
        function: {
          name: prompt === 'Input' ? 'astra_desktop' : 'astra_annotate',
          arguments: JSON.stringify(
            prompt === 'Input'
              ? { action: 'click', x: 50, y: 50 }
              : { action: 'circle', x: 500, y: 500, label: 'Test' },
          ),
        },
      },
    ];
  }
  return Response.json({ choices: [{ message }] });
};
app.on('web-contents-created', (_, wc) =>
  wc.on('console-message', (event, ...args) => {
    if (event.level === 'error' || args[0] >= 3) errors.push(event.message || args[1]);
  }),
);
// The smoke test cannot send native input, even if the approval path regresses.
dialog.showMessageBox = async () => ({ response: 1 });
const native = require('@nut-tree-fork/libnut/dist/import_libnut');
assert.equal(typeof native.libnut.mouseClick, 'function');
native.libnut = new Proxy(
  {},
  {
    get() {
      throw new Error('Unexpected OS input');
    },
  },
);
// Route Electron's real getDisplayMedia through a private test webContents.
// Only the source enumeration is replaced. No Mac display access is requested.
let card, sources, tray;
const { Tray } = require('electron');
const trayListener = Tray.prototype.on;
Tray.prototype.on = function (event, ...args) {
  if (event === 'click') tray = this;
  return trayListener.call(this, event, ...args);
};
app.whenReady().then(() => {
  const { systemPreferences, desktopCapturer, screen } = require('electron');
  // Use synthetic names in published screenshots, never local monitor names.
  if (process.env.ASTRA_PREVIEW) {
    const primary = { ...screen.getPrimaryDisplay(), label: 'Built-in display' };
    screen.getAllDisplays = () => [
      primary,
      {
        ...primary,
        id: -120,
        label: 'Studio display',
        size: { width: 2560, height: 1440 },
        bounds: { x: primary.bounds.width, y: 0, width: 2560, height: 1440 },
      },
    ];
  }
  systemPreferences.getMediaAccessStatus = () => 'denied';
  systemPreferences.isTrustedAccessibilityClient = () => false;
  desktopCapturer.getSources = async () => {
    sources++;
    return [
      Object.assign(card.webContents.mainFrame, {
        display_id: String(require('electron').screen.getPrimaryDisplay().id),
      }),
    ];
  };
});
require(
  process.env.ASTRA_ASAR ? path.join(process.env.ASTRA_ASAR, 'src/main/index.js') : '../src/main/index.js',
);
app
  .whenReady()
  .then(async () => {
    const w = BrowserWindow.getAllWindows()[0];
    const run = (code) => w.webContents.executeJavaScript(code, true);
    const click = (id) => run('document.getElementById(' + JSON.stringify(id) + ').click()');
    const ask = async (text) => {
      await run('document.getElementById("prompt").value=' + JSON.stringify(text));
      await click('btnAsk');
    };
    const until = async (condition, timeoutMs = 3500) => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        if (await run(condition)) return;
        await wait(50);
      }
      throw new Error(
        'Timeout ' +
          condition +
          ' · ' +
          (await run('document.body.innerText')) +
          JSON.stringify(errors) +
          (await run('window.mediaStatus')),
      );
    };
    async function shot(name) {
      await wait(350);
      const size = await run('[innerWidth,innerHeight,document.body.scrollHeight,document.body.scrollWidth]');
      console.log(name, size);
      assert.ok(size[2] <= size[1] + 1 && size[3] <= size[0] + 1);
      if (process.env.ASTRA_PREVIEW) {
        const image = await w.webContents.capturePage();
        fs.writeFileSync(path.join(process.env.ASTRA_PREVIEW, name + '.png'), image.toPNG());
      }
    }
    await until('document.querySelector("#providerSelect option[value=cerebras]")!==null');
    await until('wizard()');
    assert.equal(
      await run(`(async()=>{
      const logos = new Set();
      for (const id of Object.keys(catalog)) {
        configureProvider(id);
        await $('artLogo').decode();
        logos.add($('artLogo').src);
      }
      configureProvider('cerebras');
      return logos.size;
    })()`),
      await run('Object.keys(catalog).length'),
    );
    assert.ok(await run('!$("showModels").hidden && $("providerHelp").textContent.includes("text only")'));
    await run('configureProvider(activeProvider)');
    assert.ok(
      await run(
        'Promise.all(Array.from(document.querySelectorAll(".astraMark,.aboutMark img"),img=>img.decode())).then(()=>true)',
      ),
    );
    await shot('setup-agent');
    const press = async (keyCode) => {
      for (const type of ['keyDown', 'keyUp']) w.webContents.sendInputEvent({ type, keyCode });
      await wait(100);
    };
    await run('document.getElementById("providerSelect").showPicker()');
    await shot('provider-menu');
    assert.ok(
      await run('document.querySelector("#providerSelect option img").getBoundingClientRect().width>0'),
    );
    await press('Escape');
    await until('wizard() && !document.querySelector("select:open")');
    await click('skipStep');
    await until('!document.querySelector("#macPermissions").hidden');
    await shot('setup-access');
    await run('document.querySelectorAll("[data-pane]").forEach(b=>b.click())');
    await wait(120);
    assert.deepEqual(panes, ['Privacy_ScreenCapture', 'Privacy_Microphone', 'Privacy_Accessibility']);
    await run('document.querySelector("[data-access=screen]").click()');
    await click('nextStep');
    await shot('setup-voice');
    await click('nextStep');
    await until('!wizard()');
    await shot('astra');
    if (process.platform === 'darwin') {
      await run('changeOptions({pointer:true})');
      await ask('Open a new tab in Aside');
      await until('!$("approvalCard").classList.contains("is-hidden")');
      assert.equal(browserCalls.length, 0);
      await shot('tab-approval');
      await click('btnApprove');
      await until('$("replyBody").textContent==="Opened a new tab in Aside."');
      assert.equal(browserCalls.length, 1);
      let actionWindow;
      for (let i = 0; i < 50 && !actionWindow?.isVisible(); i++) {
        await wait(20);
        actionWindow = BrowserWindow.getAllWindows().find((win) =>
          win.webContents.getURL().endsWith('/actionPointer.html'),
        );
      }
      assert.ok(actionWindow?.isVisible() && !actionWindow.isFocusable());
      await wait(70);
      assert.equal(
        await actionWindow.webContents.executeJavaScript('document.querySelector("#name").textContent'),
        'Tab opened · Aside',
      );
      await shot('tab-result');
      await run('changeOptions({pointer:false})');
      assert.ok(actionWindow.isDestroyed());
      await click('collapse');
      await until('compact()');
      await run('void send("Hey Astra, open a new tab in a side.")');
      await until('!$("approvalCard").classList.contains("is-hidden")');
      await click('btnApprove');
      await until('compact() && attention && !$("automationSettings").hidden');
      app.emit('activate');

      await wait(180);
      assert.ok(!w.isVisible() && (await run('compact()')));
      await run('menuAction("ask")');
      await until('!compact() && !attention');
      assert.ok(await run('!$("automationSettings").hidden'));
      await click('automationSettings');
      await wait(80);
      assert.equal(panes.pop(), 'Privacy_Automation');
      assert.equal(requests.length, 0);
      await run('clearAnswer(); $("prompt").value="";setReply("")');
    }
    await click('btnLive');
    await until('document.querySelector("#disclosure").open');
    await shot('before');
    await run('document.querySelector("#disclosure").close("cancel")');
    assert.equal(requests.length, 0);
    await run('document.querySelector("[data-mode=bypass]").click()');
    await until('!document.querySelector("#bypassBar").hidden');
    await shot('bypass');
    await click('btnPanic');
    await until('document.querySelector("#bypassBar").hidden');
    await run('menuAction("ask")');
    await click('providerChip');
    await until('document.querySelector("#agentMenu:popover-open")!==null');
    await shot('provider-quick');
    assert.ok(await run('$("quickProviders").scrollHeight<=$("quickProviders").clientHeight+1'));

    await press('Down');
    assert.equal(await run('document.activeElement.id'), 'quickLive');
    await press('Down');
    assert.equal(await run('document.activeElement.dataset.provider'), 'ollama');
    await press('End');
    assert.equal(await run('document.activeElement.id'), 'manageModels');
    await press('Escape');
    await until('!document.querySelector(":popover-open") && !compact()');
    await click('providerChip');
    await run('document.querySelector("#quickProviders [data-provider=ollama]").click()');
    await until(
      'activeProvider==="ollama" && document.querySelector("#providerName").textContent==="Ollama"',
    );
    await click('providerChip');
    await run('document.querySelector("#quickProviders [data-provider=openrouter]").click()');
    await until('!document.getElementById("models").hidden');
    assert.equal(await run('activeProvider'), 'ollama');
    await shot('models');
    await run(
      `document.querySelector("#providerSelect").value="xai";document.querySelector("#providerSelect").dispatchEvent(new Event("change"));document.querySelector("#providerKey").value="synthetic"`,
    );
    await click('discover');
    await until('document.querySelector("#reply").textContent.includes("accepted the key")');
    await click('showModels');
    await until('document.querySelector("#suggestions:popover-open")?.children.length===1');
    await shot('model-ids');
    await press('Escape');
    assert.ok(
      await run(
        '!$("suggestions").matches(":popover-open") && $("modelId").value==="grok-4.7" && !$("models").hidden',
      ),
    );
    await click('showModels');
    await press('Down');
    await press('Enter');
    await until('document.querySelector("#modelId").value==="test-vision"');
    assert.equal(requests.length, 0);
    await run(
      'document.querySelector("#providerSelect").value="ollama";document.querySelector("#providerSelect").dispatchEvent(new Event("change"))',
    );
    await click('discover');
    await until('document.querySelector("#modelId").value==="test-vision"');
    await click('saveProvider');
    await until(
      'document.querySelector("#providerName").textContent==="Ollama" && $("settingsPanel").classList.contains("is-hidden")',
    );
    await ask('Wait');
    await until('document.querySelector("#reply").textContent.includes("Thinking")');
    await ask('New task');
    await until('document.querySelector("#replyBody").textContent==="AstraOne is ready."');
    assert.equal(requests[1].messages.at(-1).content, 'New task');
    await shot('answer');
    await ask('Input');
    await until('!document.querySelector("#approvalCard").classList.contains("is-hidden")');
    await shot('approval');
    const beforeDenial = requests.length;
    await click('btnDeny');
    await until('document.querySelector("#replyBody").textContent==="Action declined. No input was sent."');
    assert.equal(requests.length, beforeDenial, 'A denied action must not start a new model turn');
    await run('document.querySelector("[data-mode=guide]").click()');
    await wait(100);
    await ask('Guide');
    await until('document.querySelector("#replyBody").textContent==="AstraOne is ready."');
    // No shared display is active. Even an unsolicited annotation must not create a window.
    assert.ok(
      !(requests.at(-1).tools || []).some((t) =>
        ['astra_desktop', 'astra_annotate', 'astra_fill_field', 'astra_press_button'].includes(
          t.function.name,
        ),
      ),
    );
    assert.equal(BrowserWindow.getAllWindows().length, 1);
    await click('btnPanic');
    await wait(200);
    assert.equal(BrowserWindow.getAllWindows().length, 1);
    await run('menuAction("ask")');
    await click('mode');
    await until('!document.querySelector("#macPermissions").hidden');
    await shot('permissions');
    for (const page of ['general', 'privacy', 'voice', 'mcp', 'agents', 'layout', 'benchmark', 'about']) {
      if (page === 'benchmark')
        await run(
          'api.setProviderApiKey({providerId:"cerebras",key:"offline-placeholder"}).then(()=>refreshState())',
        );
      await run('document.querySelector("[data-page=' + page + ']").click()');
      if (page === 'general') await run('changeOptions({pointer:true})');
      if (page === 'voice') await until('systemVoices.length>0');
      await shot(page);
      if (page === 'layout') {
        await run('document.querySelector(".legacyRoutine").open=true');
        await run('$("routineSection").value="Summary"; $("routineField").value="Project name"');
        await click('saveRoutine');
        await until('!$("clearRoutine").hidden');
        assert.deepEqual(await run('api.getState().then(s=>s.asideRoutine)'), {
          section: 'Summary',
          field: 'Project name',
        });
        await click('clearRoutine');
        await until('$("clearRoutine").hidden');
        assert.equal(await run('api.getState().then(s=>s.asideRoutine)'), null);
      }
      if (page === 'voice') {
        assert.equal(await run('$("replyEngine").value'), 'system');
        const first = await run('systemVoices[0]');
        const firstValue = await run('$("systemVoice").options[1].value');
        assert.equal(firstValue, first.id);
        await run('$("systemVoice").selectedIndex=1; $("systemVoice").dispatchEvent(new Event("change"))');
        await click('applyMacVoice');
        await until('api.getState().then(s=>s.replyOptions.voice===systemVoices[0].id)');
        await click('refreshMacVoices');
        await until('!$("refreshMacVoices").disabled');
        assert.equal(await run('$("systemVoice").value'), firstValue);
        await run('$("systemVoice").showPicker()');
        await shot('mac-voices');
        await press('Escape');
        await until('!document.querySelector("select:open")');
        await run('$("systemRate").value="220"; $("systemRate").dispatchEvent(new Event("change"))');
        await until('api.getState().then(s=>s.replyOptions.rate===220)');
        await run('$("stayAwake").click()');
        await until('api.speechOptions().then(s=>s.stayAwake)');
        await run('$("stayAwake").click()');
      }
      if (page === 'mcp') {
        await click('codexModel');
        assert.equal(await run('$("providerSelect").value'), 'codex');
        await run('selectPage("mcp")');
        await run('setReply("")');
        await click('codexTools');
        assert.equal(await run('$("agents").hidden'), false);
        assert.ok((await run('api.connections({type:"agent",url:"http://example.org/rpc"})')).error);
        await run('selectPage("mcp"); updateConnections()');
        await run('$("delegateForm").open=true; $("agentEndpoint").value="https://agent.example.com/rpc"');
        await click('connectAgent');
        await until('!$("a2aOutgoing").hidden');
        await run('setReply(""); $("delegateForm").scrollIntoView({block:"start"})');
        await shot('a2a');
        assert.equal(await run('api.connections().then(s=>s.url)'), 'https://agent.example.com/rpc');
        await click('removeAgent');
        await until('$("a2aOutgoing").hidden');
      }
      if (page === 'benchmark') {
        const calls = requests.length;
        const captures = sources;
        assert.equal(await run('$("benchmarkProvider").value'), 'local');
        assert.ok(await run('$("benchmarkModelField").hidden && $("benchmarkResults").hidden'));
        assert.ok(await run('!Array.from($("benchmarkProvider").options).some(o=>catalog[o.value]?.cli)'));
        await click('runBenchmark');
        await until('!$("benchmarkResults").hidden && !$("runBenchmark").hidden');
        assert.equal(await run('$("benchmarkRows").rows.length'), 4);
        assert.equal(await run('$("benchmarkPassed").textContent'), '4 / 4');
        assert.equal(await run('$("benchmarkCalls").textContent'), '0');
        assert.equal(requests.length, calls);
        assert.equal(sources, captures);
        await shot('benchmark-results');
        await click('runPractice');
        await until('!$("benchmarkResults").hidden && $("benchmarkRows").rows.length>=20', 15000);
        const scenarioCount = await run('$("benchmarkRows").rows.length');
        assert.equal(await run('$("benchmarkPassed").textContent'), scenarioCount + ' / ' + scenarioCount);
        assert.match(await run('$("benchmarkTiming").textContent'), /Routing only/);
        assert.equal(await run('$("benchmarkRows").querySelectorAll(".practiceTrial").length'), scenarioCount * 2);
        await run('document.querySelector(".practiceFilters button:last-child").click()');
        assert.equal(await run('Array.from($("benchmarkRows").rows).filter(r => !r.hidden).length'), 8);
        await run('document.querySelector(".practiceFilters button:first-child").click()');
        assert.equal(await run('$("benchmarkCalls").textContent'), '0');
        assert.equal(requests.length, calls);
        assert.equal(sources, captures);
        await run(
          '$("benchmarkProvider").value="cerebras"; $("benchmarkProvider").dispatchEvent(new Event("change"))',
        );
        assert.equal(await run('$("benchmarkModel").value'), 'qwen-3.8-27b');
        assert.ok(await run('$("benchmarkScope").textContent.includes("paid")'));
        await click('runBenchmark');
        await until('!$("benchmarkResults").hidden && $("benchmarkCalls").textContent==="1"');
        assert.equal(cerebrasRequests.length, 1);
        assert.ok(cerebrasRequests[0].authorized);
        assert.doesNotMatch(JSON.stringify(cerebrasRequests[0].body), /offline-placeholder|image_url/);
        assert.match(await run('$("benchmarkRows").textContent'), /authentication/);
        assert.doesNotMatch(await run('$("benchmarkRows").textContent'), /offline-placeholder/);
        await run('$("benchmarkModel").value="cancel-test"');
        await click('runBenchmark');
        await until('!$("cancelBenchmark").hidden');
        await click('cancelBenchmark');
        await until('!$("runBenchmark").hidden && $("benchmarkStatus").textContent.includes("cancelled")');
        assert.equal(cerebrasRequests.length, 2);
        assert.equal(requests.length, calls);
        assert.equal(sources, captures);
        await run('api.clearProviderKey("cerebras").then(()=>refreshState())');
      }
      if (page === 'about') {
        await until('$("updateStatus").textContent.length > 0');
        assert.equal(await run('$("updateMode").value'), 'manual');
        assert.equal(await run('api.updates("status").then(s=>s.phase)'), 'idle');
        await click('updateAction');
        await until('$("updateStatus").textContent.includes("Latest release 0.1.0")');
        assert.equal(await run('api.updates("state").then(s=>s.phase)'), 'current');
        assert.equal(await run('$("about").querySelectorAll("a").length'), 7);
        assert.equal(await run('$("version").textContent'), 'Version ' + require('../package.json').version);
        await run('api.setProviderApiKey({providerId:"xai", key:"offline-placeholder"})');
        assert.equal(await run('api.backup("openai","xai")'), true);
        assert.equal(await run('api.backup("ollama","xai")'), false);
        assert.equal(await run('api.getState().then(s=>s.catalog.openai.backup)'), 'xai');
        await run('api.clearProviderKey("xai")');
        assert.equal(await run('api.getState().then(s=>s.catalog.openai.backup)'), '');
      }
      if (page === 'general') await run('changeOptions({pointer:false})');
      if (page === 'privacy' || page === 'voice') {
        await run(
          'document.getElementById("' +
            (page === 'privacy' ? 'settingsDisplay' : 'wakePhrase') +
            '").showPicker()',
        );
        await shot(page + '-choices');
        await press('Escape');
        await until(
          '!document.querySelector("select:open") && !document.getElementById("settingsPanel").classList.contains("is-hidden")',
        );
      }
    }
    // Synthetic video and microphone exercise the actual AudioWorklet, resampling and IPC payloads.
    await click('btnSettingsDone');
    sources = 0;
    card = new BrowserWindow({
      show: false,
      width: 640,
      height: 360,
      webPreferences: { backgroundThrottling: false },
    });
    await card.loadURL('data:text/html,<body style="background:black"></body>');
    await run(`(()=>{
      const acquire=navigator.mediaDevices.getDisplayMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getDisplayMedia=async options=>window.displayStream=await acquire(options);
    })()`);
    await click('mode');
    await until('!document.querySelector("#tools").hidden');
    await click('autoAccess');
    await until(
      'document.querySelector("#autoAccess").checked && !document.querySelector("#accessNext").disabled',
    );
    assert.equal(sources, 0);
    await click('testScreen');
    // Allow the app's 15-second media startup deadline to surface its own error.
    await until('feed.ready && !feed.viewOnly', 16500);
    await click('accessCheck');
    await until('document.querySelector("[data-access=screen] strong").textContent==="Sharing"');
    await run('feed.stop()');
    await click('accessCheck');
    await until('document.querySelector("[data-access=screen] strong").textContent==="Set up"');
    assert.equal(sources, 1);
    sources = 0;
    screenAllowed = true;
    await until('feed.ready');
    assert.match(await run('document.querySelector("#accessText").textContent'), /Microphone/);
    await click('btnSettingsDone');
    assert.equal(sources, 1);
    await click('collapse');
    await wait(350);
    assert.equal(w.isVisible(), false);
    assert.ok(await run('feed.ready'));
    await run('menuAction("ask")');
    await shot('sharing');
    if (await run('!$("displayRow").hidden')) {
      await run('$("menuDisplay").showPicker()');
      await shot('display-choices');
      await press('Escape');
      await until('!compact() && !document.querySelector("select:open") && feed.ready');
    }
    if (!process.env.ASTRA_PREVIEW) {
      const { screen } = require('electron');
      const displays = screen.getAllDisplays();
      const original = tray.getBounds;
      for (const display of displays) {
        // The tray's reported position can move to the active Space between
        // an explicit click and the first render. No physical mouse input.
        const other = displays.find((d) => d.id !== display.id) || display;
        const icon = (d) => ({ x: d.bounds.x + d.bounds.width - 200, y: d.bounds.y, width: 32, height: 24 });
        const point = { x: icon(display).x + 10, y: icon(display).y + 8 };
        await click('collapse');
        await until('compact()');
        tray.getBounds = () => icon(other);
        tray.emit('click', {}, icon(other), point);
        await until('!compact()');
        await wait(220);
        const assertPinned = () => assert.equal(screen.getDisplayMatching(w.getBounds()).id, display.id);
        assertPinned();
        const startX = w.getBounds().x;
        await click('btnSettings');
        await wait(280);
        assertPinned();
        await run('document.querySelector("#permissionMenu [data-mode=bypass]").click()');
        await until('bypassEnabled && !authorizing');
        await click('btnSettingsDone');
        await wait(280);
        assertPinned();
        assert.equal(w.getBounds().x, startX);
        assert.ok(await run('document.querySelector("#quickModes [data-mode=bypass]").ariaPressed==="true"'));
        releaseCommand = undefined;
        await run('void send("Check panel stability")');
        for (let i = 0; i < 80 && !releaseCommand; i++) await wait(50);
        assert.ok(releaseCommand, 'Voice command reached the synthetic provider');
        for (const d of displays)
          screen.emit('display-metrics-changed', {}, d, ['workArea', 'bounds', 'scaleFactor']);
        await run('setReply("Checking a generated control");syncPromptSize()');
        await wait(260);
        assertPinned();
        assert.equal(w.getBounds().x, startX);
        assert.ok(await run('!!job && feed.ready && bypassEnabled'));
        releaseCommand();
        await until('!job && $("replyBody").textContent==="AstraOne is ready."');
        assertPinned();
        assert.ok(await run('api.getState().then(s=>s.bypassEnabled)'));
        await click('revoke');
        await until('!bypassEnabled');
        console.log(
          'Panel, Settings, Bypass and simulated voice task stayed on',
          display.size,
          display.scaleFactor,
        );
      }
      tray.getBounds = original;
    }
    const start = requests.length;
    await ask('Check first view');
    await until('!job && document.querySelector("#replyBody").textContent==="AstraOne is ready."');
    const pixels = () =>
      requests
        .at(-1)
        .messages.at(-1)
        .content.find((p) => p.type === 'image_url').image_url.url;
    assert.equal(requests.length, start + 1);
    const first = pixels();
    assert.match(first, /^data:image\/jpeg;base64,/);
    await card.webContents.executeJavaScript('document.body.style.background="white"');
    await wait(480);
    await ask('Check second view');
    await until('!job && document.querySelector("#replyBody").textContent==="AstraOne is ready."');
    assert.notEqual(first, pixels());
    assert.ok(!requests.at(-1).tools.some((t) => t.function.name.startsWith('astra_capture')));
    await click('endScreen');
    assert.ok(await run('!feed.active && displayStream.getTracks().every(t=>t.readyState==="ended")'));
    await ask('No screen');
    await until('!job && document.querySelector("#replyBody").textContent==="AstraOne is ready."');
    assert.equal(requests.at(-1).messages.at(-1).content, 'No screen');
    await run(
      'api.setProviderApiKey({providerId:"gemini",key:"offline-placeholder"}).then(()=>refreshState())',
    );
    const regularName = await run('$("providerName").textContent');
    await run(`(() => {
      window.mockMic = new AudioContext();
      const osc = mockMic.createOscillator();
      osc.start();
      navigator.mediaDevices.getUserMedia = async () => {
        const dest = mockMic.createMediaStreamDestination();
        osc.connect(dest);
        return dest.stream;
      };
    })()`);
    await click('screen');
    await until('feed.ready');
    // Switching a destination must stop the previous stream even in Guide.
    // Only the explicit Resume action may start another synthetic source.
    await run('document.querySelector("[data-mode=guide]").click()');
    await until('mode==="guide"');
    const captures = sources;
    const turns = requests.length;
    await click('providerChip');
    await run('document.querySelector("#quickProviders [data-provider=gemini]").click()');
    await until('activeProvider==="gemini" && !$("resumeNote").hidden && !feed.active');
    assert.ok(await run('displayStream.getTracks().every(t=>t.readyState==="ended")'));
    assert.ok(
      await run(
        '$("resumeDetail").textContent.includes(displayName()) && $("resumeDetail").textContent.includes("Gemini")',
      ),
    );
    assert.equal(sources, captures);
    await click('screen');
    await until('feed.ready && $("resumeNote").hidden');
    assert.equal(sources, captures + 1);
    await run('openSettings("models");configureProvider("ollama")');
    await click('saveProvider');
    await until(
      'activeProvider==="ollama" && !$("resumeNote").hidden && !feed.active && $("settingsPanel").classList.contains("is-hidden")',
    );
    assert.equal(sources, captures + 1);
    await click('screen');
    await until('feed.ready && $("resumeNote").hidden');
    assert.equal(sources, captures + 2);
    assert.equal(requests.length, turns);
    assert.ok(await run('mode==="guide" && !bypassEnabled'));
    await run('document.querySelector("[data-mode=bypass]").click()');
    await until('bypassEnabled');
    await click('providerChip');
    await click('quickLive');
    await until('$("disclosure").open');
    assert.match(await run('$("agree").textContent'), /^Voice \+ /);
    await click('agree');
    await until('live.active && !feed.active && $("providerName").textContent==="Gemini Live"');
    assert.equal(await run('api.getState().then(s=>s.bypassEnabled)'), true);
    assert.ok(liveSessions[0].share && liveSessions[0].control);
    assert.ok(
      await run(
        '$("streamIssue").hidden && $("btnAsk").disabled && !$("reply").textContent.includes("ended")',
      ),
    );
    await run('$("prompt").value="Hello";send()');
    assert.equal(await run('$("prompt").value'), 'Hello');
    liveSessions[0].emit({ type: 'ready' });
    await until('live.ready && live.hasAudio && live.sharing && !$("btnAsk").disabled', 16500);
    await shot('live-state');
    await click('btnAsk');
    await run('api.getState()');
    const inputs = liveSessions[0].inputs;
    assert.ok(
      inputs.some((i) => i.kind === 'audio') &&
        inputs.some((i) => i.kind === 'video') &&
        inputs.some((i) => i.text === 'Hello'),
    );
    await click('endLive');
    await until('!live.active && !bypassEnabled');
    assert.equal(await run('$("providerName").textContent'), regularName);
    assert.ok(
      await run(
        '!feed.active && !$("resumeNote").hidden && $("resumeDetail").textContent.includes($("providerName").textContent)',
      ),
    );
    await click('screen');
    await until('feed.ready && $("resumeNote").hidden && !bypassEnabled');
    await click('btnLive');
    await until('$("disclosure").open');
    await run('document.querySelector("#disclosure button[value=voice]").click()');
    await until('live.active');
    await run('api.getState()');
    for (let i = 0; i < 100 && !liveSessions[1]; i++) await wait(20);
    assert.ok(liveSessions[1], await run('$("reply").textContent'));
    assert.equal(liveSessions[1].share, false);
    liveSessions[0].emit({ type: 'end' });
    liveSessions[1].emit({ type: 'ready' });
    await until('live.ready && live.hasAudio && !live.sharing');
    assert.ok(liveSessions[1].inputs.every((i) => i.kind === 'audio'));
    await click('endLive');
    assert.ok(await run('!feed.active && $("resumeNote").hidden'));
    await run('mockMic.close()');
    await click('screen');
    await until('feed.ready');
    await click('btnPanic');
    await until('!feed.active && displayStream.getTracks().every(t=>t.readyState==="ended")');
    assert.ok(await run('$("resumeNote").hidden'));
    card.destroy();
    await run('menuAction("ask")');
    await run(`(async () => {
    const ctx = new AudioContext();
    const osc = ctx.createOscillator();
    const audio = ctx.createMediaStreamDestination();
    osc.connect(audio); osc.start();
    const canvas = document.createElement('canvas');
    canvas.width=640; canvas.height=360;
    const pen = canvas.getContext('2d');
    const timer = setInterval(() => pen.fillRect(0,0,42,42), 80);
    const stream = canvas.captureStream(2);
    navigator.mediaDevices.getUserMedia = async () => audio.stream;
    navigator.mediaDevices.getDisplayMedia = async () => stream;
    window.testFrames = [];
    window.testTracks = [...stream.getTracks(),...audio.stream.getTracks()];
    const bridge = {
      startLive:async (share,control,id,sessionId) => {window.testSession = sessionId;return {ok:true};}, prepareDisplay:async()=>({picker:false}),displayReady:async()=>true,
      endLive:() => { clearInterval(timer); ctx.close(); },
      onLive:cb => { window.liveMessage = data => cb({...data,sessionId:window.testSession}); },
      liveInput:(type,data) => window.testFrames.push([type,data.byteLength]),
    };
    window.testLive = createLive({ status:t => {window.mediaStatus=t;}, caption:()=>{}, changed:()=>{} },bridge);
    await window.testLive.start(true,true);
    window.liveMessage({type:'ready'});
  })()`);
    await until(
      'window.testFrames?.some(([t,n])=>t==="audio" && n===2048) && window.testFrames.some(([t,n])=>t==="video" && n>0)',
    );
    await run(
      'window.liveMessage({type:"audio",data:"AQI="});window.liveMessage({type:"interrupt"});window.testLive.stop()',
    );
    assert.ok(await run('window.testTracks.every(t=>t.readyState==="ended")'));
    // A real SDK client reaches the Electron approval path on an ephemeral port.
    // The simulated chat provider must receive only the authorized agent text.
    const { ClientFactory, JsonRpcTransportFactory } = require('@a2a-js/sdk/client');
    const { SendMessageRequest, TaskState } = require('@a2a-js/sdk');
    const before = requests.length;
    await run('menuAction("ask")');
    await until('!compact()');
    await run('document.querySelector("[data-mode=bypass]").click()');
    await until('bypassEnabled');
    const { url } = await run('api.a2a({action:"enable"})');
    assert.match(url, /^http:\/\/127\.0\.0\.1:\d+$/);
    const { token } = await run('api.a2a({action:"token"})');
    const cardReply = await localFetch(url + '/.well-known/agent-card.json');
    const client = await new ClientFactory({
      transports: [
        new JsonRpcTransportFactory({
          fetchImpl: (address, opts) => {
            assert.equal(new URL(address).origin, url);
            const headers = new Headers(opts.headers);
            headers.set('Authorization', 'Bearer ' + token);
            return localFetch(address, { ...opts, headers, signal: AbortSignal.timeout(6000) });
          },
        }),
      ],
    }).createFromAgentCard(await cardReply.json());
    for (const allow of [false, true]) {
      const result = client.sendMessage(
        SendMessageRequest.fromJSON({
          message: {
            messageId: require('node:crypto').randomUUID(),
            role: 'ROLE_USER',
            parts: [{ text: 'External test message' }],
          },
        }),
      );
      await until('pendingApproval?.toolId==="astra.a2a"');
      assert.equal(requests.length, before);
      assert.equal(await run('bypassEnabled'), true);
      await click(allow ? 'btnApprove' : 'btnDeny');
      const response = await result;
      assert.equal(
        response.status.state,
        allow ? TaskState.TASK_STATE_COMPLETED : TaskState.TASK_STATE_REJECTED,
      );
    }
    assert.equal(requests.length, before + 1);
    assert.equal(requests.at(-1).messages.length, 2);
    assert.equal(requests.at(-1).messages.at(-1).content, 'External test message');
    assert.equal(requests.at(-1).tools, undefined);
    await click('btnPanic');
    await until('!bypassEnabled');
    assert.equal((await run('api.a2a()')).url, '');
    assert.deepEqual(errors, []);
    console.log('Electron smoke passed');
  })
  .then(() => app.exit(0))
  .catch((e) => {
    console.error(e, errors);
    app.exit(1);
  });
app.on('quit', () => fs.rmSync(temp, { recursive: true, force: true }));
