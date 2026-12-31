import test from 'node:test';
import assert from 'node:assert/strict';
import commands from '../src/shared/commands.js';
import { formatSelection } from '../src/main/tools/builtins/formatSelection.js';
import desktop from '../src/main/tools/builtins/desktop.js';

const pages = commands.resolve('Pages').id;
const area = { x: -2060, y: 0, width: 2060, height: 1120 };
const active = () => ({
  assertTarget: () => {},
  access: () => true,
  focused: () => false,
  applications: { isFront: (name) => name === 'Pages' },
  displayArea: () => area,
  driver: assert.fail,
});

test('Desired selection styles require Pages in the foreground and never become blind toggles', () => {
  for (const [verb, adjective, style] of [
    ['underline', 'underlined', 'underline'],
    ['italicize', 'italic', 'italic'],
    ['bold', 'bold', 'bold'],
  ]) {
    for (const selection of ['the selection', 'selected text', 'the selected text']) {
      for (const request of [verb + ' ' + selection, 'make ' + selection + ' ' + adjective]) {
        for (const command of [request, 'in Apple Pages, ' + request, request + ' in Pages']) {
          const args = commands.plan(command, pages);
          assert.deepEqual(args, { action: 'formatSelection', app: 'Pages', style }, command);
          assert.match(desktop.preview(args), /only if missing/);
          for (const other of ['', commands.resolve('Word').id, commands.resolve('Aside').id])
            assert.equal(commands.plan(command, other), null, command);
          assert.equal(commands.plan(command + ' then send', pages), null);
        }
      }
    }
  }
});

test('Formatting stays outside model and external tools and requires a local window pin', async () => {
  const tools = {};
  desktop.register(
    {
      register: (tool) => {
        tools[tool.id] = tool;
      },
    },
    active(),
  );
  const tool = tools['astra.desktop'];
  const request = { action: 'formatSelection', app: 'Pages', style: 'bold' };
  assert.equal(tool.jsonSchema.properties.action.enum.includes(request.action), false);
  for (const change of [
    { style: 'strike' },
    { app: 'Word' },
    { key: 'b' },
    { text: 'hello' },
    { controlId: '123' },
  ])
    assert.throws(() => desktop.validate(tool.id, { ...request, ...change }));
  assert.throws(() => desktop.validate('astra.annotate', request));
  for (const context of [{}, { external: true, assertTarget: () => {} }])
    assert.throws(() => tool.handler(request, context), /pinned/);
  await assert.rejects(
    desktop.execute(request, { ...active(), assertTarget: null }, new AbortController().signal),
    /foreground Pages/,
  );
});

test('Style readback can confirm an already active selection or an approved change once', async () => {
  for (const style of ['bold', 'italic', 'underline']) {
    for (const changed of [true, false]) {
      let calls = 0;
      const result = await formatSelection(
        style,
        active(),
        new AbortController().signal,
        async (name, bounds, approve) => {
          assert.equal(name, style);
          assert.deepEqual(bounds, area);
          calls++;
          if (changed) {
            approve();
            assert.throws(approve, /once/);
          }
          return { verified: true, changed };
        },
      );
      assert.equal(result.verified, true);
      assert.match(result.message, changed ? /verified/ : /already/);
      assert.equal(calls, 1);
    }
  }
});

test('Changed foreground, app, permissions, window and cancellation stop before AX dispatch', async () => {
  for (const invalidate of [
    (env) => (env.access = () => false),
    (env) => (env.focused = () => true),
    (env) => (env.applications.isFront = () => false),
    (env) =>
      (env.assertTarget = () => {
        throw Error('changed');
      }),
    (_, stop) => stop.abort(),
  ]) {
    const env = active(),
      stop = new AbortController();
    let sent = false;
    await assert.rejects(
      formatSelection('bold', env, stop.signal, async (_, area, approve) => {
        invalidate(env, stop);
        approve();
        sent = true;
      }),
      /focus|foreground|changed|abort/i,
    );
    assert.equal(sent, false);
  }
});

test('Uncertain readback never replays a change and selection details never leave the probe', async () => {
  for (const changed of [true, false]) {
    let calls = 0;
    const result = await formatSelection(
      'underline',
      active(),
      new AbortController().signal,
      async (_, area, approve) => {
        calls++;
        if (changed) approve();
        return { verified: false, changed, text: 'confidential' };
      },
    );
    assert.equal(calls, 1);
    assert.equal(result.verified, false);
    assert.doesNotMatch(JSON.stringify(result), /confidential/);
    assert.match(result.message, changed ? /before repeating/ : /No change/);
  }
});
