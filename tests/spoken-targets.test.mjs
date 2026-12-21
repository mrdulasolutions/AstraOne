import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import commands from '../src/shared/commands.js';
import { intent } from '../src/main/speech/intent.js';
import { finder } from '../src/main/tools/builtins/finder.js';
import { shortlist } from '../src/main/grounding.js';
import { validate } from '../src/main/tools/builtins/desktop.js';

test('Spoken folder commands separate the location and articles from the actual name', () => {
  for (const line of [
    'open the legacy lane folder on the desktop',
    'open legacy lane on my Desktop',
    'open up my legacy lane directory in the desktop folder',
    'go to the folder called legacy lane on desktop',
    'open “legacy lane” in Desktop in Finder',
  ]) {
    const spoken = intent('Hey Astra, ' + line + '.', 'standby', false);
    const args = commands.plan(spoken.text);
    assert.deepEqual(args, { action: 'openFolder', path: '~/Desktop/legacy lane' }, line);
    validate('astra.desktop', args);
  }
  assert.equal(commands.plan('open "The Good Folder" in Downloads').path, '~/Downloads/The Good Folder');
  for (const phrase of [
    'open ../other on Desktop',
    'open the .. folder on desktop',
    'open /bin on Desktop',
    'open X then delete Y in Desktop',
    'open a folder in Not A Location',
  ])
    assert.equal(commands.plan(phrase), null, phrase);
});

test('Finder resolves only a unique local directory and never dispatches on ambiguity or cancellation', async (t) => {
  const parent = await mkdtemp(join(tmpdir(), 'astra-test-'));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const calls = [];
  const run = async (exe, args) => {
    calls.push(args.at(-1));
    return { stdout: 'verified' };
  };
  const open = (name, signal = new AbortController().signal) =>
    finder({ action: 'openFolder', path: join(parent, name) }, signal, run);
  await mkdir(join(parent, 'Legacy-Lane'));
  assert.equal((await open('legacy lane')).verified, true);
  assert.deepEqual(calls, [join(parent, 'Legacy-Lane')]);
  await mkdir(join(parent, 'Legacy_Lane'));
  await assert.rejects(open('legacy lane'), /More than one/);
  await assert.rejects(open('Legacy'), /not found/);
  await writeFile(join(parent, 'Legacy Lane.pdf'), '');
  await assert.rejects(open('Legacy Lane.pdf'), /folder/);
  await assert.rejects(open('Legacy-Lane', AbortSignal.abort()), /abort/i);
  assert.equal(calls.length, 1);
});

test('Spoken plus signs resolve to a button locally and retain section and app scope', () => {
  const app = 'Aside',
    id = commands.resolve(app).id;
  for (const request of [
    'click on the plus button',
    'click the plus sign',
    'press the + button',
    'click +',
    'tap the plus icon',
    'click the plus button in Aside',
  ]) {
    const result = commands.plan(request, id);
    assert.deepEqual(result, { action: 'pressControl', label: '+', app }, request);
    validate('astra.desktop', result);
  }
  assert.deepEqual(commands.plan('click the plus button under Projects', id), {
    action: 'pressControl',
    label: '+',
    app,
    webOnly: true,
    context: 'projects',
  });
  assert.equal(commands.plan('click on the plus button', null), null);
  assert.equal(commands.plan('click the plus button and then delete it', id), null);
});
test('Plus symbols survive ranking even below the first 48 controls', () => {
  const bounds = { x: 0, y: 0, width: 1200, height: 900 };
  const controls = Array.from({ length: 88 }, (_, i) => ({
    label: 'Control ' + i,
    role: 'AXButton',
    position: [10, 10],
    size: [24, 24],
  }));
  for (const label of ['Add', '+', 'Add to cart']) controls.push({ ...controls[0], label });
  for (const query of ['click on the plus button', '+'])
    assert.deepEqual(
      shortlist({ controls }, bounds, query, 2).controls.map((c) => c.label),
      ['+', 'Add'],
    );
});
