'use strict';

// Optional macOS test. Never use a personal browser profile or a remote page.
const { execFile, spawn } = require('node:child_process');
const { mkdtemp, rm, writeFile, access } = require('node:fs/promises');
const { once } = require('node:events');
const { promisify } = require('node:util');
const { setTimeout: wait } = require('node:timers/promises');
const { pathToFileURL } = require('node:url');
const { tmpdir } = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const native = require('../src/main/access.node');
const { control } = require('../src/main/tools/builtins/controls');
const { plan } = require('../src/shared/commands');
const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const bundle = 'com.google.Chrome';
const run = promisify(execFile);

async function verify() {
  await access(chrome);
  const root = await mkdtemp(path.join(tmpdir(), 'AstraForm-'));
  const demo = process.argv.includes('--demo');
  const fixture = demo ? path.join(__dirname, '../examples/voice-control.html') : path.join(root, 'form.html');
  if (!demo)
    await writeFile(
      fixture,
      `<!doctype html><meta charset="utf-8">
    <title>AstraOne test form</title>
    <label for="project">Project name</label><input id="project">
    <label for="secret">Secret</label><input type="password" id="secret">
    <button id="action">Scratch action</button>
    <script>
      document.querySelector('button').onclick = event => {
        const valid = document.querySelector('#project').value === 'Blue Ridge 🌄' && !document.querySelector('#secret').value;
        event.target.textContent = valid ? 'Form passed' : 'Form failed';
      };
    </script>`,
    );
  const child = spawn(
    chrome,
    [
      '--user-data-dir=' + path.join(root, 'browser'),
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-networking',
      '--disable-extensions',
      '--disable-sync',
      '--disable-component-update',
      '--disable-default-apps',
      '--disable-search-engine-choice-screen',
      '--app=' + pathToFileURL(fixture).href,
    ],
    { stdio: 'ignore' },
  );
  const exited = once(child, 'exit');
  const pid = child.pid;
  const signal = AbortSignal.timeout(20000);
  const appkit = (code) =>
    run('/usr/bin/osascript', ['-l', 'JavaScript', '-e', "ObjC.import('AppKit');" + code], { signal });
  async function checkFocus() {
    const { stdout } = await appkit('$.NSWorkspace.sharedWorkspace.frontmostApplication.processIdentifier');
    assert.ok(child.exitCode === null && Number(stdout) === pid, 'Test browser lost focus.');
  }
  async function act(prompt) {
    await checkFocus();
    return control(plan(prompt), bundle, signal);
  }
  try {
    await once(child, 'spawn');
    await wait(1800);
    await appkit(
      '$.NSRunningApplication.runningApplicationWithProcessIdentifier(' + pid + ').activateWithOptions(2)',
    );
    await wait(900);
    await checkFocus();
    const fields = JSON.parse(native.inspect(bundle)).controls;
    assert.ok(fields.some((c) => c.label === 'Project name'));
    if (demo) {
      const { readFile } = require('node:fs/promises');
      const commands = [...(await readFile(fixture, 'utf8')).matchAll(/<li>([^<]+)<\/li>/g)].map((m) => m[1]);
      assert.equal(commands.length, 3);
      for (const command of commands) {
        const result = await act(command);
        if (result.dispatched === 'fillField') assert.equal(result.verified, true);
      }
      await wait(500);
      await checkFocus();
      assert.ok(JSON.parse(native.inspect(bundle)).controls.some((c) => c.label === 'Start over'));
      console.log('Chrome verified both example fields and created the project brief.');
      return;
    }
    assert.ok(!fields.some((c) => c.label === 'Secret'));
    assert.equal((await act('Fill the Project name field in Chrome with Blue Ridge')).verified, true);
    // Preserve a leading space in the literal and insert at the caret.
    await act('Type “ 🌄” in Chrome');
    await assert.rejects(act('Fill the Secret field in Chrome with test'), /secure|no accessible control/i);
    await act('Press the Scratch action button in Chrome');
    await wait(500);
    await checkFocus();
    assert.ok(JSON.parse(native.inspect(bundle)).controls.some((c) => c.label === 'Form passed'));
    console.log('Chrome confirmed Unicode text and an untouched password field.');
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await exited;
    await rm(root, { recursive: true, force: true, maxRetries: 3 });
  }
}
verify().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
