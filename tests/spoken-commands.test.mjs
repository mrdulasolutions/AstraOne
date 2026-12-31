import test from 'node:test';
import assert from 'node:assert/strict';
import commands from '../src/shared/commands.js';
import { run } from '../scripts/benchmark-commands.cjs';
import { validate } from '../src/main/tools/builtins/desktop.js';

const { plan, resolve, planShortcut, shortcutSettings } = commands;
const aside = resolve('Aside').id;
const pages = resolve('Pages').id;

test('Generated spoken commands preserve the full target and explicit exclusions', () => {
  const { cases, groups } = run();
  assert.ok(cases - groups.refusals >= 500);
  assert.ok(groups.refusals >= 100);
});

test('Only the visible browser can own a spoken reference to this tab', () => {
  for (const phrase of [
    "Close the tab I'm looking at",
    'Shut the tab I’m on',
    'Get rid of this tab',
    'Close the tab I am using',
  ]) {
    assert.deepEqual(plan(phrase, aside), { action: 'closeTab', app: 'Aside' });
    assert.equal(plan(phrase, pages), null);
    assert.equal(plan(phrase + ' in the background', aside), null);
  }
  for (const phrase of [
    'Switch Aside to tab two while I stay in Word',
    'Switch Aside to tab two and keep me in Fake',
    'Switch Pages to tab two and keep me in Pages',
    'Switch Aside to tab two and keep me in Aside',
    'Switch Aside to tab two and keep me in Pages then open Mail',
    'Close the tab I’m looking at in Chrome',
    'Hit the little plus at the top right',
    'Click the second plus button',
    'On the Desktop open ../outside',
    'On my Desktop open Foo in Downloads',
    'Close every other tab',
    'Expand the rest of the Google results',
    'Underline the selected text in Word',
    'Make the selected text bold and italic',
  ])
    assert.equal(plan(phrase, pages), null, phrase);
  assert.deepEqual(plan('Hit the little plus button', aside), {
    action: 'pressControl',
    label: '+',
    app: 'Aside',
  });
  assert.deepEqual(plan('Click Show more in the AI Overview section', aside), {
    action: 'pressControl',
    label: 'show more',
    context: 'ai overview',
    app: 'Aside',
    webOnly: true,
  });
});

test('Phrase shortcuts recompile scoped actions locally without cross-app fallback', () => {
  const entries = [
    { app: 'Aside', phrase: 'My view', command: 'Switch to tab two' },
    { app: 'Pages', phrase: 'My view', command: 'Create a blank document in Pages' },
    { app: 'Finder', phrase: 'Project', command: 'On the desktop open Legacy Lane' },
    { app: 'Chrome', phrase: 'Expand', command: 'Click Show more under AI Overview' },
  ];
  assert.deepEqual(
    shortcutSettings({ ...entries[0], app: 'a side', phrase: ' My   view ', injected: true }),
    entries[0],
  );
  assert.ok(commands.shortcutApps().includes('Microsoft Word'));
  assert.ok(commands.shortcutRequest('Hey Astra, please run the shortcut My view.'));
  assert.deepEqual(planShortcut('Hey Astra, run shortcut my view!', aside, entries), {
    app: 'Aside',
    action: 'selectTab',
    tab: '2',
  });
  assert.deepEqual(planShortcut('Run the shortcut My view', pages, entries), {
    app: 'Pages',
    action: 'newDocument',
  });
  assert.deepEqual(planShortcut('Run shortcut Project', resolve('Finder').id, entries), {
    action: 'openFolder',
    path: '~/Desktop/Legacy Lane',
  });
  for (const { app, phrase } of entries)
    validate('astra.desktop', planShortcut('Run shortcut ' + phrase, resolve(app).id, entries));
  assert.equal(planShortcut('Run shortcut my view', aside, [...entries, entries[0]]), null);
  assert.equal(planShortcut('Run shortcut my view', resolve('Safari').id, entries), null);
  assert.equal(planShortcut('Run shortcut my view then submit', aside, entries), null);
  assert.equal(planShortcut('My view', aside, entries), null);
  assert.equal(planShortcut('Run shortcut my view', aside, {}), null);
});

test('Shortcut settings cannot store typed values, arbitrary clicks or executable chains', () => {
  for (const command of [
    'Run shortcut My view',
    'Open a new tab in Chrome',
    'Type sample in Aside',
    'Fill Project field with Sample',
    'Click the Submit button',
    'Close this tab',
    'Show more',
    'Open a new tab in Aside in the background',
    'Open Desktop',
    'Open a tab and send Mail',
    'Next tab\nClose tab',
    'Click Show more under Password',
    'click the plus button',
    'Again',
    'Actually, the third tab',
  ]) {
    assert.equal(shortcutSettings({ app: 'Aside', phrase: 'Test', command }), null, command);
  }
  for (const phrase of ['Stop', 'Cancel', 'Run shortcut', 'Bad\nname', 'Test and open', 'x'.repeat(37)])
    assert.equal(shortcutSettings({ app: 'Aside', phrase, command: 'New tab' }), null);
  assert.equal(
    shortcutSettings({ app: 'Finder', phrase: 'Test', command: 'Open /private/Project in Finder' }),
    null,
  );
});
