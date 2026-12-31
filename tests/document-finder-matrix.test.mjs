import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import commands from '../src/shared/commands.js';
import { finder, finderPath } from '../src/main/tools/builtins/finder.js';
import { execute, validate } from '../src/main/tools/builtins/desktop.js';

const signal = new AbortController().signal;
const places = ['Documents', 'Desktop', 'Downloads', 'Movies', 'Pictures', 'Music'];
const labels = [
  'Legacy Lane',
  'Meeting-Notes',
  'Budget 2030',
  'Report_V4',
  'Café',
  'Daily Brief',
  'Project 123',
  'Blue Ridge',
  'Drafts',
  'Spring Break',
];
test('Finder matrix · 120 exact destinations in a disposable filesystem with simulated Apple events', async (t) => {
  const home = await fs.mkdtemp(join(tmpdir(), 'astra-folder-'));
  t.after(() => fs.rm(home, { recursive: true, force: true }));
  let count = 0;
  for (const place of places) {
    for (const label of labels) {
      const expected = join(home, place, label);
      await fs.mkdir(expected, { recursive: true });
      for (const [request, action] of [
        ['On my ' + place + ', open the ' + label + ' folder', 'openFolder'],
        ['Reveal “' + label + '” in the ' + place + ' folder in Finder', 'revealItem'],
      ]) {
        const args = commands.plan(request);
        assert.deepEqual(args, { action, path: '~/' + place + '/' + label }, request);
        validate('astra.desktop', args);
        const path = finderPath(args.path, home);
        const result = await finder({ ...args, path }, signal, async (file, argv) => {
          assert.equal(file, '/usr/bin/osascript');
          assert.equal(argv.at(-1), expected);
          assert.ok(!argv[1].includes(expected));
          assert.equal(argv[1].includes('reveal targetItem'), action === 'revealItem');
          count++;
          return { stdout: 'verified' };
        });
        assert.equal(result.verified, true);
      }
    }
    const parent = join(home, place);
    const open = (item, stop = signal) =>
      finder({ action: 'openFolder', path: join(parent, item) }, stop, assert.fail);
    await fs.mkdir(join(parent, 'Twin-One'));
    await fs.mkdir(join(parent, 'Twin_One'));
    await fs.writeFile(join(parent, 'Notes.txt'), 'Sample');
    await fs.mkdir(join(parent, 'Sample.app'));
    await assert.rejects(open('Twin One'), /More than one/);
    await assert.rejects(open('Twin'), /not found/);
    await assert.rejects(open('Notes.txt'), /folder/);
    await assert.rejects(open('Sample.app'), /folder/);
    await assert.rejects(open('Legacy Lane', AbortSignal.abort()), /abort/i);
    assert.equal(commands.plan('In ' + place + ', open ~/Library'), null);
    assert.equal(commands.plan('Open ../Library on ' + place), null);
  }
  assert.equal(count, 120);
});

test('Pages and Word matrix · 120 editing cases with simulated input and readback, no live documents', async () => {
  let count = 0;
  for (const app of ['Pages', 'Microsoft Word']) {
    const id = commands.resolve(app).id;
    for (const [command, key] of [
      ['select all text', 'a'],
      ['toggle bold', 'b'],
      ['toggle italic', 'i'],
      ['toggle underline', 'u'],
      ['undo', 'z'],
    ]) {
      for (const [prefix, suffix] of [
        ['In ' + app + ', ', ''],
        ['Hey Astra, ', ' in ' + app],
        ['', ''],
        ['Please ', ' in ' + app],
      ]) {
        const phrase = prefix + command + suffix;
        const args = commands.plan(phrase, id);
        assert.deepEqual(args, { action: 'key', app, key, modifiers: ['cmd'] }, phrase);
        let active = true;
        const keys = [];
        const env = {
          applications: { activate: async () => {}, isFront: (name) => active && name === app },
          access: () => true,
          focused: () => false,
          driver: () => ({ keyTap: (...parts) => keys.push(parts) }),
        };
        const result = await execute(args, env, signal);
        assert.deepEqual(keys, [[key, ['cmd']]]);
        assert.equal(result.verified, false, 'dispatch alone is not proof');
        await assert.rejects(execute(args, { ...env, access: () => false }, signal), /Accessibility/);
        active = false;
        await assert.rejects(execute(args, env, signal), /lost focus/);
        assert.equal(keys.length, 1);
        count += 3;
      }
    }
    for (const value of labels) {
      let document = 'left right';
      const args = commands.plan('Insert “' + value + '” into ' + app, id);
      const result = await execute(
        args,
        {
          applications: {
            activate: async () => {},
            isFront: (name) => name === app,
            control: async (input) => {
              document = document.slice(0, 5) + input.text + ' ' + document.slice(5);
              return { verified: document === 'left ' + value + ' right' };
            },
          },
          access: () => true,
          focused: () => false,
          driver: assert.fail,
        },
        signal,
      );
      assert.ok(result.verified);
    }
    for (const request of [
      'Make the text 18 points',
      'Highlight the selected text yellow',
      'Toggle underline twice',
      'Toggle bold and send',
      'Do not toggle italics',
    ])
      assert.equal(commands.plan(request, id), null, request);
  }
  assert.equal(count, 120);
});
