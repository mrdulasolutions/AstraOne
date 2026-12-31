// Use the real settings, preload and local routines with a disposable profile.
// No real provider, microphone, display stream or desktop handler is registered.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { setTimeout: delay } = require('node:timers/promises');
if (!process.versions.electron) {
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'astra-workspace-'));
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
const { app, BrowserWindow, ipcMain } = require('electron');
app.setPath('userData', process.argv[2]);
if (process.platform === 'darwin') app.setActivationPolicy('prohibited');
app.commandLine.appendSwitch('disable-background-networking');
const root = process.env.ASTRA_ASAR || path.resolve(__dirname, '..');
const profiles = require(path.join(root, 'src/main/../shared/appSkills.js'));
const routines = require(path.join(root, 'src/main/routines.js'));
const commands = require(path.join(root, 'src/shared/commands.js'));
const prefs = {
  version: require(path.join(root, 'package.json')).version,
  setupStep: 'complete',
  privateApp: '',
  privateExcluded: [],
  continuity: true,
  annotations: true,
  pointer: true,
  follow: true,
  speed: 'normal',
  displayId: 3,
  displays: [{ id: 3, primary: true, label: 'Retina', resolution: '1728 × 1117' }],
  scope: 'primary',
};
let items = [],
  suggestion = { app: 'Aside', section: 'Summary', field: 'Project name', button: 'Show more' };
const front = commands.resolve('Aside').id;
const submitted = [];
let shortcuts = [],
  flows = [],
  brief = '';
const workflows = require(path.join(root, 'src/main/workflows.js'));
const diagnostics = require(path.join(root, 'src/main/diagnostics.js'));
let personal = 'ask',
  requests = 0,
  preview;
let replyOptions = { engine: 'system', voice: '', rate: 180 };
const { catalog } = require(path.join(root, 'src/main/providers/catalog.js'));
const stubs = {
  'glass:getState': () => ({
    platform: 'darwin',
    provider: 'openrouter',
    liveModel: 'gemini-3.1-flash-live-preview',
    catalog,
    replyOptions,
    ttsAutoSpeak: true,
    pillOpacity: 0.95,
  }),
  'glass:speakText': () => ({ ok: true }),
  'glass:workspace': (req) => {
    if (req) {
      if (req.action !== 'forget') items = routines.change(items, req);
      suggestion = null;
    }
    return {
      profiles: profiles.listProfiles(),
      current: 'Aside',
      routines: items,
      buttons: routines.buttons,
      browsers: routines.browsers,
      suggestion,
      seconds: 0,
    };
  },
  'glass:preferences': (changes) => Object.assign(prefs, changes),
  'glass:permissions': () => ({
    autoStart: false,
    screen: 'granted',
    accessibility: 'granted',
    microphone: 'granted',
  }),
  'glass:getElevenLabsKeyPresent': () => ({ present: false }),
  'glass:listTools': () => ({ ok: true, tools: [{ id: 'astra.desktop', effect: 'write', locked: true }] }),
  'glass:getAuditLog': () => ({
    ok: true,
    entries: [
      {
        id: 'astra.desktop',
        action: 'pressControl',
        source: 'live',
        status: 'error',
        outcome: 'failed',
        reason: 'missing',
        ts: '2026-12-22T16:00:00Z',
        duration_ms: 142,
      },
      {
        id: 'astra.desktop',
        action: 'newTab',
        provider: 'local',
        status: 'ok',
        verified: true,
        ts: '2026-12-22T16:02:00Z',
        duration_ms: 295,
      },
    ],
  }),
  'speech:vocabulary': (entries) => ({ ok: true, entries: entries || [] }),
  'glass:privateApps': () => [
    { name: 'Aside', id: 'at.studio.AsideBrowser' },
    { name: 'Messages', id: 'com.apple.MobileSMS' },
  ],
  'glass:workflows': (change) => {
    if (change) flows = workflows.change(flows, change);
    return { items: flows, browsers: workflows.browsers };
  },
  'glass:shortcuts': (change) => ({ list: (shortcuts = diagnostics.changeShortcuts(shortcuts, change)) }),
  'glass:readiness': () =>
    diagnostics.readiness({
      access: {
        ax: true,
        post: true,
        microphone: 'granted',
        screen: 'granted',
        appPath: '/Applications/AstraOne.app',
      },
      options: prefs,
      displays: prefs.displays,
      validScope: true,
      model: 'OpenRouter',
      configured: true,
      loaded: true,
      frame: true,
      servers: [],
      version: prefs.version,
      packaged: true,
    }),
  'glass:studio': (change) => {
    if (change.action === 'remember') brief = change.text;
    return {
      models: [
        { id: 'ollama', name: 'Ollama', model: 'qwen3-vl:8b' },
        { id: 'lmstudio', name: 'LM Studio', model: 'Local' },
      ],
      sources: [],
      state: { phase: 'idle', jobs: [], answer: '' },
      memory: brief,
    };
  },
  'glass:browserBridge': () => ({ enabled: false }),
  'glass:resizeToContent': () => ({ ok: true }),
  'glass:runBenchmark': async ({ id }) => {
    if (id === 'suite')
      return { ok: true, report: await require(path.join(root, 'src/main/suite.js')).run() };
    assert.equal(id, 'practice');
    const { runPractice } = require(path.join(root, 'src/main/practice.js'));
    return { ok: true, report: await runPractice() };
  },
  'glass:canPlan': (prompt) => !!routines.plan(prompt, front, { routines: items }),
  'glass:runAgent': (payload) => {
    submitted.push(payload);
    return { ok: true, localOnly: true, text: 'Verified test.' };
  },
  'speech:options': () => ({ dictation: 'unified' }),
  'glass:connections': () => ({ installed: true, rex: false, url: '' }),
  'glass:a2a': () => ({}),
  'glass:listMcpServers': () => ({ ok: true, servers: [] }),
  'glass:getAstraServerStatus': () => ({ ok: true, enabled: false, running: false }),
  'speech:voices': () => ({
    personal,
    voices: [
      ...(personal === 'authorized'
        ? [{ id: 'av:mine', name: 'My Voice', language: 'en-US', quality: 'Personal' }]
        : []),
      { id: 'av:zoe', name: 'Zoe (Premium)', language: 'en-US', quality: 'Premium' },
      { id: 'av:sam', name: 'Samantha', language: 'en-US', quality: 'Standard' },
    ],
  }),
  'speech:personal': (action) => {
    if (action === 'request') {
      requests++;
      personal = 'authorized';
    }
    return personal;
  },
  'speech:preview': (options) => {
    preview = options;
    return { ok: true };
  },
  'speech:replyOptions': (options) => (replyOptions = options),
  'updates:command': () => ({ phase: 'idle', mode: 'check', automatic: true, canInstall: true }),
};
for (const [key, fn] of Object.entries(stubs)) ipcMain.handle(key, (_e, ...args) => fn(...args));
app
  .whenReady()
  .then(async () => {
    const win = new BrowserWindow({
      show: false,
      focusable: false,
      width: 790,
      height: 634,
      webPreferences: { preload: path.join(root, 'src/preload/preload.js'), backgroundThrottling: false },
    });
    win.on('show', () => assert.fail('Test window appeared'));
    win.on('focus', () => assert.fail('Test window took focus'));
    const errors = [];
    win.webContents.on('console-message', (e) => {
      if (e.level === 'error') errors.push(e.message);
    });
    win.webContents.session.setPermissionRequestHandler((_w, _p, reply) => reply(false));
    win.webContents.session.webRequest.onBeforeRequest(
      { urls: ['https://*/*', 'http://*/*'] },
      (_d, reply) => {
        errors.push('Unexpected network request');
        reply({ cancel: true });
      },
    );
    const run = (code) => win.webContents.executeJavaScript(code);
    async function until(code) {
      for (let i = 0; i < 100; i++) {
        if (await run(code)) return;
        await delay(25);
      }
      throw Error('Timed out on ' + code + ' ' + errors.join(' '));
    }
    async function shot(name) {
      await delay(150);
      assert.ok(
        await run(
          'document.querySelector(".pages").scrollWidth<=document.querySelector(".pages").clientWidth',
        ),
      );
      if (process.env.ASTRA_WORKSPACE_PREVIEW) {
        assert.equal(
          await run('Array.from(document.querySelectorAll(".pages input")).some(x=>x.value==="undefined")'),
          false,
        );
        const pages = await run(
          '(()=>{const p=document.querySelector(".pages"); return p.scrollHeight-p.clientHeight;})()',
        );
        const [w, h] = win.getContentSize();
        if (pages > 0 && name !== 'practice') {
          win.setContentSize(w, h + pages);
          await delay(220);
        }
        const image = await win.webContents.capturePage();
        win.setContentSize(w, h);
        await delay(100);
        fs.writeFileSync(path.join(process.env.ASTRA_WORKSPACE_PREVIEW, name + '.png'), image.toPNG());
      }
    }
    await win.loadFile(path.join(root, 'src/renderer/overlay.html'));
    await until('preferences.setupStep==="complete"');
    await run('openSettings("voice")');
    await until('voicesLoaded && !$("refreshMacVoices").disabled');
    assert.equal(requests, 0);
    assert.equal(await run('$("personalVoiceAccess").textContent'), 'Allow access');
    await shot('voice-access');
    await run('$("personalVoiceAccess").click()');
    await until('accessState==="authorized" && !requestingVoice && !$("refreshMacVoices").disabled');
    assert.equal(requests, 1);
    await run(
      '$("systemVoice").selectedIndex=1;$("systemVoice").dispatchEvent(new Event("change"));$("previewVoice").click()',
    );
    await until('!speaking');
    assert.equal(preview.voice, 'av:mine');
    assert.equal(replyOptions.voice, '');
    await run('$("applyMacVoice").click()');
    await until('$("applyMacVoice").hidden');
    assert.equal(replyOptions.voice, 'av:mine');
    await shot('voice');
    await run('$("speechTerms").open=true');
    await until('!$("termForm").hidden');
    await run(
      '$("termHeard").value="blue rich";$("termReplacement").value="Blue Ridge";$("termForm").requestSubmit()',
    );
    await until('$("termList").textContent.includes("Blue Ridge")');
    await shot('dictionary');
    await run('$("speechTerms").open=false');
    await run('$("systemVoice").value="av:zoe";$("systemVoice").dispatchEvent(new Event("change"))');
    await shot('voice-preview');
    personal = 'denied';
    await run('loadSystemVoices()');
    assert.equal(await run('$("personalVoiceAccess").textContent'), 'Open Settings');
    assert.match(await run('$("macVoiceHint").textContent'), /unavailable/i);
    assert.equal(requests, 1);
    personal = 'authorized';
    await run('loadSystemVoices()');
    assert.equal(await run('$("systemVoice").value'), 'av:mine');
    for (const page of ['general', 'models', 'tools', 'privacy', 'mcp', 'agents', 'benchmark', 'about']) {
      await run('selectPage("' + page + '")');
      if (page === 'tools') {
        await run('$("runDoctor").click()');
        await until('!$("doctorResults").hidden && $("auditList").textContent.includes("Control not found")');
        assert.match(await run('$("activitySummary").textContent'), /1 verified/);
      }
      if (page === 'mcp') await run('$("pairPanel").open=true');
      if (page === 'privacy') {
        await until('$("privateApp").options.length>=2');
        await run(
          '$("privateMode").value="one";$("privateMode").dispatchEvent(new Event("change"));$("privateApp").value="at.studio.AsideBrowser";$("privateApp").dispatchEvent(new Event("change"))',
        );
      }
      if (page === 'benchmark') {
        await run('$("runSuite").click()');
        await until('$("suiteScope").textContent.includes("1378 passed")');
      }
      await shot(page);
    }
    await run('openSettings("workspace")');
    await until('$("profileApp").value==="Aside"');
    assert.equal(await run('$("profileApp").options.length'), profiles.listProfiles().length);
    await shot('workspace');
    await run('$("agentStudio").open=true');
    await until('$("reviewAgent").value==="lmstudio"');
    await run(
      '$("jobText").value="Prepare a launch checklist and point out any missing steps.";$("jobBrief").value="A desktop app for Mac.";$("saveBrief").click()',
    );
    await until('$("jobStatus").textContent==="Brief saved locally."');
    assert.equal(brief, 'A desktop app for Mac.');
    await shot('agents-workspace');
    await run('$("eraseBrief").click();$("agentStudio").open=false');
    await until('$("jobStatus").textContent==="Brief forgotten."');
    await run('$("profileApp").value="Pages";$("profileApp").dispatchEvent(new Event("change"))');
    assert.match(await run('$("profileExamples").textContent'), /Pages/);
    await run('selectPage("layout")');
    await run(
      '$("newShortcut").click();$("shortcutName").value="Fresh page";$("shortcutCommand").value="Open a blank document in Pages";$("shortcutForm").requestSubmit()',
    );
    await until('$("voiceShortcuts").textContent.includes("Fresh page")');
    assert.equal(shortcuts[0].app, 'Pages');
    await run(
      '$("workflowNew").click();$("workflowName").value="New brief";$("workflowField").value="Project name";document.querySelector("#workflowSteps .row input").value="Summary";$("workflowEditor").requestSubmit()',
    );
    await until('$("workflowList").textContent.includes("New brief")');
    await run(
      '$("workflowNew").click();$("workflowName").value="Review";$("workflowField").value="City";document.querySelector("#workflowSteps .row input").value="Location";$("workflowName").dispatchEvent(new Event("input",{bubbles:true}))',
    );
    await shot('workflow');
    await run('$("workflowCancel").click()');
    await shot('shortcuts');
    await until('!$("suggestRoutine").hidden');
    await run('$("useSuggestion").click();$("routineName").value="Project"');
    assert.equal(await run('$("fieldLabel").value'), 'Project name');
    await shot('editor');
    await run('$("routineEditor").requestSubmit()');
    await until('$("savedRoutines").textContent.includes("Project")');
    await shot('routines');
    await run('closeSettings();compactView(false)');
    await run('send("Run routine Project with Fresh value")');
    await run('send("What can I do here?")');
    assert.equal(submitted.length, 2);
    assert.equal(submitted[1].history.length, 0);
    assert.ok(!JSON.stringify(items).includes('Fresh'));
    await run('openSettings("layout")');
    await until('!!$("savedRoutines").querySelector("button")');
    await run(
      '$("savedRoutines").querySelector("button").click(); $("routineName").value="Personal";$("routineEditor").requestSubmit()',
    );
    await until('$("savedRoutines").textContent.includes("Personal")');
    assert.equal(items.length, 1);
    await run('window.confirm=()=>true;$("savedRoutines").querySelector("button:last-child").click()');
    await until('$("savedRoutines").hidden');
    assert.equal(items.length, 0);
    await run('selectPage("benchmark");$("runPractice").click()');
    await until('!$("benchmarkResults").hidden && $("benchmarkRows").rows.length===30');
    assert.equal(await run('$("benchmarkPassed").textContent'), '30 / 30');
    assert.equal(await run('$("benchmarkCalls").textContent'), '0');
    await run('document.querySelector(".practiceFilters button:last-child").click()');
    assert.equal(await run('Array.from($("benchmarkRows").rows).filter(r=>!r.hidden).length'), 8);
    await run(
      'document.querySelector(".practiceFilters button:first-child").click();$("benchmarkResults").scrollIntoView()',
    );
    await shot('practice');
    assert.deepEqual(errors, []);
    console.log(
      'Hidden workspace, app guides, workflow edits, deletion, isolated history and practice results passed.',
    );
    app.exit(0);
  })
  .catch((err) => {
    console.error(err);
    app.exit(1);
  });
