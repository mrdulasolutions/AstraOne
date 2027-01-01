import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import commands from '../src/shared/commands.js';
import { createApplications } from '../src/main/tools/builtins/applications.js';
import { execute, validate, preview } from '../src/main/tools/builtins/desktop.js';
import { finder, finderPath } from '../src/main/tools/builtins/finder.js';
import { resolveCall } from '../src/main/desktopTools.js';
const { plan, resolve, setInstalledApps } = commands;
const signal = new AbortController().signal;

test('Startup resolves exact app names, Creator Studio synonyms and rejects ambiguity', () => {
  setInstalledApps([
    { name: 'Pages Creator Studio', id: 'com.apple.Pages' },
    { name: 'Calendar', id: 'fake.calendar' },
    { name: 'Demo', id: 'first.demo' },
    { name: 'DEMO', id: 'other.demo' },
    { name: 'Sample App', id: 'org.example.Sample' },
  ]);
  try {
    assert.equal(resolve('apple pages').id, 'com.apple.Pages');
    assert.equal(resolve('Word').id, 'com.microsoft.Word');
    assert.equal(resolve('calendar').id, 'com.apple.iCal');
    assert.deepEqual(plan('Open Sample App'), { action: 'activateApp', app: 'Sample App' });
    for (const prompt of ['Open demo', 'Launch /tmp/Sample App.app', 'Open Sample App and press enter'])
      assert.equal(plan(prompt), null);
  } finally {
    setInstalledApps([]);
  }
});

test('Spoken app names launch the installed app and stay separate from Finder', async (t) => {
  setInstalledApps([
    { name: 'Legacy Lane', id: 'example.legacy' },
    { name: 'Sample', id: 'example.short' },
    { name: 'Sample App', id: 'example.long' },
    { name: 'OneTwo', id: 'example.one' },
    { name: 'One Two', id: 'example.two' },
    { name: 'Duplicate', id: 'example.first' },
    { name: 'Duplicate', id: 'example.second' },
  ]);
  t.after(() => setInstalledApps([]));
  const phrase = 'Hey Astra, open the Legacy Lane app.';
  const result = { action: 'activateApp', app: 'Legacy Lane' };
  for (const text of [phrase, 'launch my Legacy Lane application', 'Open up LegacyLane.app',
    'Open the app called Legacy Lane', 'Switch to “Legacy Lane” app', 'open Legacy Lane']) {
    assert.deepEqual(plan(text), result, text);
  }
  assert.equal(plan('Launch Sample App').app, 'Sample App');
  assert.equal(plan('Open the Safari app').app, 'Safari');
  for (const invalid of ['open duplicate app', 'launch one-two app', 'open legacy app',
    'open /tmp/Legacy Lane.app', 'open Legacy Lane app then click OK']) {
    assert.equal(plan(invalid), null, invalid);
  }
  const folder = 'Open the Legacy Lane folder on the desktop';
  assert.deepEqual(plan(folder), { action: 'openFolder', path: '~/Desktop/Legacy Lane' });
  const search = { action: 'findFiles', text: 'Legacy Lane' };
  assert.deepEqual(resolveCall('astra_desktop', search, '', phrase), result);
  assert.deepEqual(resolveCall('astra_desktop', search, '', folder), search);
  assert.throws(() => resolveCall('astra_desktop', search, '', 'Open duplicate app'), /unique app/);
  let front = 'com.apple.finder';
  const applications = createApplications({ frontBundle: () => front }, async (exe, args) => {
    assert.equal(exe, '/usr/bin/open');
    assert.deepEqual(args, ['-b', 'example.legacy']);
    front = args[1];
  });
  assert.ok((await execute(plan(phrase), { applications }, signal)).verified);
});

test('Voice commands preserve case, punctuation and named targets', () => {
  assert.deepEqual(plan('Hey Astra, type Quarterly report in Pages.'), {
    action: 'fillField',
    text: 'Quarterly report',
    app: 'Pages',
  });
  assert.deepEqual(plan('Insert “Hello world.” into Word'), {
    action: 'fillField',
    text: 'Hello world.',
    app: 'Microsoft Word',
  });
  assert.deepEqual(plan('Fill the Project name field in Chrome with Blue Ridge'), {
    action: 'fillField',
    label: 'Project name',
    text: 'Blue Ridge',
    app: 'Google Chrome',
  });
  assert.deepEqual(plan('Click the Export button in Pages'), {
    action: 'pressControl',
    label: 'Export',
    app: 'Pages',
  });
  assert.match(preview(plan('Fill the Search box in Safari with “Hello”')), /Replace.*Search.*Hello.*Safari/);
  assert.deepEqual(plan('Open my Downloads folder'), { action: 'openFolder', path: '~/Downloads' });
  assert.deepEqual(plan('Show ~/Documents/One.pdf in Finder'), {
    action: 'revealItem',
    path: '~/Documents/One.pdf',
  });
  assert.deepEqual(plan('Show budget.pdf in Downloads'), {
    action: 'revealItem',
    path: '~/Downloads/budget.pdf',
  });
  assert.deepEqual(plan('Search Finder for invoices'), { action: 'findFiles', text: 'invoices' });
});
test('Paths and labels are strictly validated', () => {
  for (const value of ['/tmp/../bin', '~other/bad', 'file:///foo', '~/one\nmore', '--help'])
    assert.throws(() => finderPath(value));
  for (const args of [
    { action: 'pressControl', label: '' },
    { action: 'fillField', text: '' },
    { action: 'fillField', label: '  ', text: 'Hi' },
    { action: 'findFiles', text: '-onlyin' },
    { action: 'openFolder', app: 'Chrome', path: '/tmp' },
  ])
    assert.throws(() => validate('astra.desktop', args));
});
test('Finder uses literal arguments, verifies outcomes and never opens a file as an app', async () => {
  const run = async (exe, argv) => {
    assert.equal(exe, '/usr/bin/osascript');
    assert.equal(argv[2], process.cwd());
    assert.ok(!argv[1].includes(process.cwd()));
    return { stdout: 'verified\n' };
  };
  assert.equal((await finder({ action: 'openFolder', path: process.cwd() }, signal, run)).verified, true);
  await assert.rejects(
    finder({ action: 'openFolder', path: process.cwd() + '/package.json' }, signal, assert.fail),
    /folder/,
  );
  await assert.rejects(
    finder({ action: 'revealItem', path: process.cwd() }, signal, async () => ({ stdout: 'none' })),
    /verified/,
  );
  const results = await finder(plan('Find demo in Finder'), signal, async (exe, argv) => {
    assert.equal(exe, '/usr/bin/mdfind');
    assert.equal(argv.at(-1), 'demo');
    return {
      stdout: ['/Library/x', os.homedir() + '/.config/demo', os.homedir() + '/Documents/demo'].join('\0'),
    };
  });
  assert.match(results.message, /Documents\/demo/);
  assert.doesNotMatch(results.message, /Library|config/);
});
test('Named field actions require consented Accessibility and stop if focus changes', async () => {
  let focus = 'com.microsoft.Word',
    sent = false;
  const applications = createApplications({ frontBundle: () => focus }, assert.fail);
  applications.control = async () => {
    sent = true;
    return { verified: true };
  };
  const env = { applications, access: () => true, focused: () => false };
  const args = plan('Type “Example” in Word');
  await assert.rejects(execute(args, { ...env, access: () => false }, signal), /Accessibility/);
  await assert.rejects(execute(args, env, AbortSignal.abort()), /abort/i);
  assert.equal(sent, false);
  assert.equal((await execute(args, env, signal)).verified, true);
  sent = false;
  applications.activate = async () => {
    focus = 'com.apple.finder';
  };
  await assert.rejects(execute(args, env, signal), /lost focus/);
  assert.equal(sent, false);
});
