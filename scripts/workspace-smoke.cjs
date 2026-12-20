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
  setupStep: 'complete',
  continuity: true,
  pointer: true,
  follow: true,
  speed: 'normal',
  displayId: 3,
  displays: [{ id: 3, label: 'Retina', resolution: '1728 × 1117' }],
  scope: 'primary',
};
let items = [],
  suggestion = { app: 'Aside', section: 'Summary', field: 'Project name', button: 'Show more' };
const front = commands.resolve('Aside').id;
const submitted = [];
const stubs = {
  'glass:getState': () => ({
    platform: 'darwin',
    provider: 'openrouter',
    catalog: { openrouter: { name: 'OpenRouter', model: 'example', hasKey: false } },
    replyOptions: { engine: 'system', voice: '', rate: 180 },
    pillOpacity: 0.95,
  }),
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
    screen: 'denied',
    accessibility: 'denied',
    microphone: 'denied',
  }),
  'glass:getElevenLabsKeyPresent': () => ({ present: false }),
  'glass:listTools': () => ({ ok: true, tools: [] }),
  'glass:getAuditLog': () => ({ ok: true, entries: [] }),
  'glass:resizeToContent': () => ({ ok: true }),
  'glass:runBenchmark': async ({ id }) => {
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
  'speech:voices': () => [],
  'updates:command': () => ({ phase: 'idle', mode: 'manual' }),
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
        const image = await win.webContents.capturePage();
        fs.writeFileSync(path.join(process.env.ASTRA_WORKSPACE_PREVIEW, name + '.png'), image.toPNG());
      }
    }
    await win.loadFile(path.join(root, 'src/renderer/overlay.html'));
    await until('preferences.setupStep==="complete"');
    await run('openSettings("workspace")');
    await until('$("profileApp").value==="Aside"');
    assert.equal(await run('$("profileApp").options.length'), profiles.listProfiles().length);
    await shot('workspace');
    await run('$("profileApp").value="Pages";$("profileApp").dispatchEvent(new Event("change"))');
    assert.match(await run('$("profileExamples").textContent'), /Pages/);
    await run('selectPage("layout")');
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
