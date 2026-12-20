import test from 'node:test';
import assert from 'node:assert/strict';
import commands from '../src/shared/commands.js';
import { execute, register, validate } from '../src/main/tools/builtins/desktop.js';
import {
  createApplications,
  tabScript,
  closeTabScript,
  selectTabScript,
} from '../src/main/tools/builtins/applications.js';
import { createRegistry } from '../src/main/tools/registry.js';

const { plan, resolve } = commands;
const aside = resolve('Aside').id;
const chrome = resolve('Chrome').id;
const signal = new AbortController().signal;
const area = { x: -1000, y: 0, width: 1000, height: 600 };

test('New tabs and ordinal tab navigation resolve full spoken commands against a known browser', () => {
  for (const line of [
    'New tab',
    'Hey Astra, open another tab.',
    'Add one more tab in this browser',
    'Open a new Aside tab',
    'In a side browser, give me a new tab',
    'Aside, open up a tab',
  ]) {
    const args = plan(line, aside);
    assert.deepEqual(args, { action: 'newTab', app: 'Aside' }, line);
    validate('astra.desktop', args);
  }
  for (const [line, tab] of [
    ['Chrome, show me the second tab', '2'],
    ['Switch to tab two in Chrome', '2'],
    ['In Google Chrome, jump to the 3rd tab', '3'],
    ['Go to the twentieth tab on Chrome', '20'],
    ['Select tab #21 in Chrome', '21'],
    ['Chrome, go to the next tab', 'next'],
  ]) {
    const args = plan(line, aside);
    assert.deepEqual(args, { action: 'selectTab', app: 'Google Chrome', tab }, line);
    validate('astra.desktop', args);
  }
  for (const line of [
    'Open a tab in my other browser',
    'Open two tabs',
    'Do not open a new tab',
    'Switch to the 11st tab',
    'Select tab 100',
    'Open a tab and close it',
    'Go to the last tab in Safari',
    'Click the third button',
    'Show the third tab in Unknown',
    'Open another tab unless this is blank',
    'Reload without saving',
    'Select all and delete',
    'Go back to my last project',
    'Scroll down to payment',
    'Go back in Chrome',
  ])
    assert.equal(plan(line, aside), null, line);
  assert.equal(plan('New tab'), null);
  assert.equal(plan('Open a new tab', resolve('Pages').id), null);
});

test('Scoped navigation and editing use one supported key and no inferred point', () => {
  for (const [line, app, key, modifiers = ['cmd']] of [
    ['Reload this tab', 'Aside', 'r'],
    ['refresh in Google Chrome', 'Google Chrome', 'r'],
    ['Focus the address bar', 'Aside', 'l'],
    ['Go forward', 'Aside', ']'],
    ['Go back one page in Safari', 'Safari', '['],
    ['Zoom in', 'Aside', '='],
    ['Zoom out in Preview', 'Preview', '-'],
    ['Reset the zoom', 'Aside', '0'],
    ['Find on this page', 'Aside', 'f'],
    ['Open the find bar in Notes', 'Notes', 'f'],
    ['Scroll down', 'Aside', 'pagedown', []],
    ['Scroll up a little', 'Aside', 'up', []],
    ['Scroll to the bottom', 'Aside', 'end', []],
    ['Go to the top of the page', 'Aside', 'home', []],
    ['Undo that in Pages', 'Pages', 'z'],
    ['Redo in Word', 'Microsoft Word', 'z', ['cmd', 'shift']],
    ['Select all in Notes', 'Notes', 'a'],
  ]) {
    const args = plan(line, aside);
    assert.deepEqual(args, { action: 'key', app, key, modifiers }, line);
    validate('astra.desktop', args);
  }
  for (const line of ['Undo in Finder', 'Undo in Aside', 'Scroll down in Terminal', 'Reload in Mail'])
    assert.equal(plan(line, aside), null);
});

test('A follow-up can only repeat or reverse navigation in the same front app', () => {
  const down = plan('Scroll down', aside);
  assert.deepEqual(plan('again', aside, down), down);
  assert.equal(plan('a bit more', aside, down).key, 'down');
  assert.equal(plan('the other way', aside, down).key, 'pageup');
  assert.equal(plan('the other way', aside, plan('Zoom out', aside)).key, '=');
  assert.equal(plan('again', aside, plan('Next tab', aside)).tab, 'next');
  assert.equal(plan('again', chrome, down), null);
  assert.equal(plan('again', aside), null);
  for (const line of ['New tab', 'Close tab', 'Select all', 'Go back', 'Click Show more', 'Reload'])
    assert.equal(plan('again', aside, plan(line, aside)), null, line);
});

test('Chromium tab actions pin window and geometry without foregrounding or reading page data', async () => {
  for (const browser of ['Aside', 'Chrome']) {
    for (const code of [
      tabScript(browser, area),
      selectTabScript(browser, '2', area),
      closeTabScript(browser, area),
    ]) {
      assert.doesNotMatch(code, /\bactivate\b|javascript|title|\bURL\b|keystroke/i);
      assert.match(code, /window id originalWindow/);
      assert.match(code, /bounds of win is not originalBounds/);
      assert.match(code, /anchorX < -1000/);
      assert.match(code, /frontmost is false/);
      assert.match(code, /minimized of win/);
    }
  }
  assert.throws(() => tabScript('Aside', { ...area, x: '0\nactivate' }), /bounds/);
  for (const output of ['outside', 'changed', 'unconfirmed', 'ambiguous']) {
    let count = 0;
    const applications = createApplications({}, async (executable, args) => {
      count++;
      assert.equal(executable, '/usr/bin/osascript');
      assert.equal(args[1], selectTabScript('Aside', '2', area));
      return { stdout: output };
    });
    const env = {
      applications,
      windowAnchor: () => ({ x: -90, y: 40 }),
      displayArea: () => area,
      driver: assert.fail,
    };
    await assert.rejects(execute(plan('Second tab', aside), env, signal), /display|verify|front/);
    assert.equal(count, 1);
  }
});

test('Nonspatial actions dispatch immediately while a cursor animation is pending', async () => {
  const log = [];
  const env = {
    actionPointer: { begin: () => ({ landed: new Promise(() => {}), finish: (state) => log.push(state) }) },
    applications: {
      newTab: async () => {
        log.push('newTab');
        return { verified: true };
      },
    },
  };
  await execute(plan('New tab', aside), env, signal);
  assert.deepEqual(log, ['newTab', 'verified']);
});

test('The choice UI is restricted to explicitly authorized presses', async () => {
  const registry = createRegistry();
  const choices = [];
  const chooseControl = () => 1;
  register(registry, {
    access: () => true,
    focused: () => false,
    chooseControl,
    applications: {
      activate: async () => {},
      isFront: () => true,
      control: async (...args) => {
        choices.push(args[4]);
        return { verified: true };
      },
    },
  });
  const handler = registry.get('astra.desktop').handler;
  const args = plan('Click Show more', aside);
  await handler(args, { signal });
  await handler(args, { signal, allowChoice: true });
  await handler(
    { action: 'fillField', app: 'Aside', label: 'Project', text: 'Example' },
    { signal, allowChoice: true },
  );
  assert.deepEqual(choices, [undefined, chooseControl, undefined]);
});
