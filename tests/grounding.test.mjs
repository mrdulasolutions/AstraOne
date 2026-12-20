import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inputKey, shortlist } from '../src/main/grounding.js';
import commands from '../src/shared/commands.js';
const { plan } = commands;
import { selectTabScript, createApplications } from '../src/main/tools/builtins/applications.js';
import { createRegistry } from '../src/main/tools/registry.js';
import { register, execute, preview, validate } from '../src/main/tools/builtins/desktop.js';
import { displayLayout, position } from '../src/main/displayLayout.js';

const signal = new AbortController().signal;
const area = { x: 0, y: 0, width: 1728, height: 1117 };
const displays = [
  { id: 1, bounds: area },
  { id: 3, bounds: { x: -3440, y: -110, width: 3440, height: 1440 } },
];
const bounds = displayLayout([1, 3], displays);
const ax = (label, x, context) => ({
  label,
  role: 'AXButton',
  position: [x, 420],
  size: [16, 20],
  context,
  web: true,
  enabled: true,
});

test('Rank controls across displays before applying the context limit, retaining both ambiguous labels', () => {
  const controls = Array.from({ length: 140 }, (_, i) => ax('Account ' + i, 70));
  controls.push(ax('Show more', 90, 'Products'), {
    ...ax('Show more', -2150, 'AI Overview'),
    value: 'private',
  });
  const ranked = shortlist({ controls }, bounds, 'Click Show more under AI Overview');
  assert.equal(ranked.controls.length, 48);
  assert.equal(ranked.partial, true);
  assert.equal(ranked.controls[0].context, 'AI Overview');
  assert.equal(ranked.controls[1].context, 'Products');
  assert.deepEqual(position(ranked.controls[0].target, bounds), { x: -2142, y: 430 });
  assert.ok(!JSON.stringify(ranked).includes('private'));
  const single = shortlist({ controls }, area, 'Show more');
  assert.equal(single.controls[0].context, 'Products');
  assert.ok(!single.controls.some((c) => c.context === 'AI Overview'));
});

test('An exact section and page scope survive the local command and approval preview', () => {
  const args = plan('Hey Astra, click the Show more button under AI Overview in Aside');
  assert.deepEqual(args, {
    action: 'pressControl',
    app: 'Aside',
    label: 'show more',
    context: 'ai overview',
    webOnly: true,
  });
  assert.match(preview(args), /ai overview.*page.*Aside/);
  for (const bad of [
    { ...args, context: '' },
    { ...args, webOnly: 'true' },
    { action: 'key', key: 'a', webOnly: true },
  ])
    assert.throws(() => validate('astra.desktop', bad));
});

test('Vision actions need active sharing, valid scope and an uncancelled request', async () => {
  const registry = createRegistry();
  let reads = 0;
  const controller = new AbortController();
  register(registry, {
    readVision: async () => {
      reads++;
      controller.abort();
      return { items: ['private'] };
    },
  });
  const inspect = registry.get('astra.desktop').handler;
  const action = {
    action: 'inspectText',
    displayId: 1,
    query: 'Create',
    region: { x: 0, y: 20, width: 100, height: 250 },
  };
  assert.match(preview(action), /Apple Vision/);
  for (const input of [
    { ...action, app: 'Pages' },
    { ...action, displayId: Infinity },
    { ...action, query: 'a\n' },
    { ...action, region: null },
    { ...action, region: { ...action.region, width: 0 } },
    { ...action, region: { ...action.region, y: 990 } },
  ]) {
    assert.throws(() => validate('astra.desktop', input));
  }
  await assert.rejects(async () => inspect(action, { signal, hasScreen: false }), /sharing/);
  assert.equal(reads, 0);
  await assert.rejects(inspect(action, { signal: controller.signal, hasScreen: true }), /abort/i);
  assert.equal(reads, 1);
});

test('A query uses ranked inspection, and discarded focus means no output', async () => {
  const args = { action: 'inspect', app: 'Aside', query: 'open' };
  let active = true;
  const env = {
    applications: { activate: async () => {}, isFront: () => active },
    bounds: () => area,
    displayArea: () => area,
    focused: () => false,
    access: () => true,
    readControls: async (_, id, scope) => {
      assert.equal(scope, area);
      return { controls: [ax('Settings', 50), ax('Open', 70), ax('Open', -15)] };
    },
  };
  const result = await execute(args, env, signal, true);
  assert.deepEqual(
    result.controls.map((c) => c.label),
    ['Open', 'Settings'],
  );
  await assert.rejects(
    execute(
      args,
      {
        ...env,
        readControls: async () => {
          active = false;
          return { controls: [] };
        },
      },
      signal,
      true,
    ),
    /focus/,
  );
});

test('Switch browser tabs by verified ID without accepting code or reading page content', async () => {
  for (const [phrase, tab] of [
    ['switch to the next tab', 'next'],
    ['go to tab number 3', '3'],
    ['select the first tab', 'first'],
  ]) {
    const args = plan(phrase + ' in Aside');
    assert.deepEqual(args, { action: 'selectTab', app: 'Aside', tab });
    const script = selectTabScript(args.app, args.tab);
    assert.match(script, /active tab of win is expectedID/);
    assert.doesNotMatch(script, /javascript|URL|title|close /i);
    assert.match(preview(args), /Select tab/);
    const applications = createApplications({}, async () => ({ stdout: 'verified' }));
    assert.ok((await execute(args, { applications }, signal, true)).verified);
  }
  for (const tab of [0, '0', '102', '2\nclose', true, 'every'])
    assert.throws(() => selectTabScript('Chrome', tab));
  assert.equal(plan('Switch to the last tab in Finder'), null);
  await assert.rejects(
    createApplications({}, async () => ({ stdout: 'range' })).selectTab('Chrome', '9', signal),
    /no tab/,
  );
});

test('The local text guide draws one unambiguous match and withholds uncertain choices', async () => {
  const args = plan('Circle Create on my screen');
  assert.equal(args.action, 'locateText');
  const marks = [];
  const line = { label: 'Create', confidence: 0.97, size: [62, 22], target: { x: 400, y: 270 } };
  const draw = (items, truncated = false) =>
    execute(
      args,
      {
        bounds: () => area,
        readVision: async () => ({ items, truncated }),
        mark: async (input) => {
          marks.push(input);
          return { shown: true };
        },
      },
      signal,
    );
  await assert.rejects(draw([]), /confidently/);
  await assert.rejects(draw([{ ...line, confidence: 0.2 }]), /confidently/);
  await assert.rejects(draw([line, line]), /possible match/);
  await assert.rejects(draw([line], true), /possible match/);
  assert.equal(marks.length, 0);
  assert.equal((await draw([line])).verified, true);
  assert.equal(marks.length, 1);
  assert.equal(marks[0].action, 'circle');
  assert.equal(marks[0].x, 400);
  assert.ok(!JSON.stringify(marks).includes('Create'));
});

test('Editing retry keys are independent of modifier order and omit raw text', () => {
  const shortcut = { action: 'key', app: 'Pages', key: 'u', modifiers: ['cmd', 'shift'] };
  assert.ok(inputKey(shortcut));
  assert.equal(inputKey(shortcut), inputKey({ ...shortcut, modifiers: ['shift', 'cmd'] }));
  assert.equal(inputKey({ ...shortcut, key: 'down' }), null);
  const type = { action: 'type', app: 'Pages', text: 'private document' };
  assert.ok(!inputKey(type).includes(type.text));
  assert.notEqual(inputKey(type), inputKey({ ...type, text: 'different' }));
});
