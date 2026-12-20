import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSession } from '../src/main/agents/session.js';
import { createRouter } from '../src/main/agents/router.js';
import { createRegistry } from '../src/main/tools/registry.js';
import { createPermissions } from '../src/main/tools/permissions.js';
import { position, validate, execute, register } from '../src/main/tools/builtins/desktop.js';

const bounds = () => ({ x: 0, y: 0, width: 1920, height: 1080 });
const makeEnv = (calls) => ({
  access: () => true,
  bounds,
  toNative: (p) => p,
  focused: () => false,
  covered: () => false,
  driver: () =>
    new Proxy(
      {},
      {
        get:
          (_, method) =>
          (...args) => {
            calls.push([method, ...args]);
            return 42;
          },
      },
    ),
});
const click = { action: 'click', x: 500, y: 500 };

test('Desktop positions map the complete normalized range to visible points', () => {
  assert.deepEqual(position(click, bounds()), { x: 960, y: 540 });
  assert.deepEqual(position({ x: 1000, y: 0 }, { x: -800, y: 33, width: 800, height: 600 }), {
    x: -1,
    y: 33,
  });
});

test('Reject invalid native input and marks before dispatching', () => {
  for (const args of [
    { action: 'click', x: -1, y: 0 },
    { ...click, x: Infinity },
    { action: 'key', key: 'unknown' },
    { action: 'type', text: 'run\n' },
    { action: 'type', text: 'a'.repeat(301) },
    { ...click, action: 'scroll', amount: 300 },
    { action: 'shell' },
  ]) {
    assert.throws(() => validate('astra.desktop', args));
  }
  for (const action of ['point', 'circle', 'highlight']) validate('astra.annotate', { ...click, action });
  assert.throws(() => validate('astra.annotate', { ...click, action: 'circle', width: 2000 }));
});

test('Bypass starts off, has no deadline and stays local until revoked', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 10 });
  const s = createSession();
  assert.equal(s.bypass('astra.desktop', click, 'local'), false);
  s.set(true);
  for (const action of ['click', 'move', 'scroll', 'doubleClick', 'rightClick', 'type', 'key']) {
    for (const source of ['local', 'live']) assert.equal(s.bypass('astra.desktop', { action }, source), true);
    assert.equal(s.bypass('astra.desktop', { action }, 'mcp'), false);
  }
  assert.equal(s.bypass('astra.desktop', { action: 'inspect' }, 'local'), true);
  assert.equal(s.bypass('astra.annotate', {}, 'live'), true);
  assert.equal(s.bypass('mcp.notes.write', {}, 'local'), true);
  assert.equal(s.bypass('mcp.notes.write', {}, 'mcp'), false);
  t.mock.timers.tick(86_400_000);
  assert.equal(s.active(), true);
  assert.equal(s.bypass('astra.desktop', click, 'live'), true);
  assert.equal(createSession().active(), false);
  s.set(false);
  assert.equal(s.bypass('astra.desktop', click, 'live'), false);
  s.set(true);
  s.set(false);
  assert.equal(s.active(), false);
});

test('Native input maps mouse, keyboard and scroll commands to the driver', async () => {
  const calls = [],
    env = makeEnv(calls);
  for (const args of [
    click,
    { ...click, action: 'scroll', amount: -3 },
    { action: 'key', key: 'tab' },
    { action: 'type', text: 'ok' },
  ]) {
    await execute(args, env, new AbortController().signal, true);
  }
  assert.deepEqual(calls.slice(0, 5), [
    ['moveMouse', 960, 540],
    ['mouseClick', 'left', false],
    ['moveMouse', 960, 540],
    ['scrollMouse', 0, -3],
    ['keyTap', 'tab'],
  ]);
  assert.deepEqual(
    calls.filter((c) => c[0] === 'typeString'),
    [
      ['typeString', 'o'],
      ['typeString', 'k'],
    ],
  );
});

test('Input is refused over AstraOne, without OS access or after cancellation', async () => {
  const calls = [],
    env = makeEnv(calls);
  const ctrl = new AbortController();
  await assert.rejects(execute(click, { ...env, covered: () => true }, ctrl.signal), /Move/);
  await assert.rejects(execute(click, { ...env, access: () => false }, ctrl.signal, true), /Accessibility/);
  ctrl.abort();
  await assert.rejects(execute(click, env, ctrl.signal));
  assert.deepEqual(calls, []);
});

function routerCase({ bypass, approve, calls, script, audit, extra }) {
  const registry = createRegistry();
  register(registry, makeEnv(calls));
  if (extra) registry.register(extra);
  return createRouter({
    registry,
    bypass,
    permissions: createPermissions({ getToolPolicy: () => 'auto' }),
    awaitApproval: approve,
    auditLog: { record: (e) => audit.push(e) },
    getProviderApiKey: () => null,
    providers: { fake: { requiresKey: false, chat: async (args) => script.shift()(args) } },
  });
}
const request = () => ({ toolCalls: [{ name: 'astra_desktop', id: 'dc', arguments: click }] });
const finished = () => ({ text: 'Done' });
const task = {
  providerId: 'fake',
  model: 'm',
  prompt: 'test',
  screen: { next: async () => 'frame', signal: new AbortController().signal },
};

test('A stale auto policy cannot bypass a desktop request', async () => {
  const calls = [],
    audit = [];
  const r = routerCase({ calls, audit, approve: async () => 'deny', script: [request, finished] });
  await r.run(task);
  assert.deepEqual(calls, []);
  assert.equal(audit[0].status, 'denied');
});

test('Session bypass reaches only the registered native handler and is audited', async () => {
  const calls = [],
    audit = [],
    session = createSession();
  session.set(true);
  const r = routerCase({
    calls,
    audit,
    bypass: session.bypass,
    approve: async () => 'deny',
    script: [request, finished],
  });
  await r.run(task);
  session.set(false);
  assert.equal(calls[1][0], 'mouseClick');
  assert.equal(audit[0].approver, 'session-bypass');
});

test('Guide only rejects even an unsolicited desktop tool call', async () => {
  const calls = [];
  const r = routerCase({
    calls,
    audit: [],
    bypass: () => true,
    approve: async () => 'approve',
    script: [
      ({ tools }) => {
        assert.deepEqual(
          tools.map((t) => t.function.name),
          ['astra_annotate'],
        );
        return request();
      },
      finished,
    ],
  });
  await r.run({ ...task, control: false });
  assert.deepEqual(calls, []);
});

test('Cancellation wins over an approval that resolves late', async () => {
  const calls = [];
  const r = routerCase({
    calls,
    audit: [],
    approve: async () => {
      r.cancel();
      return 'approve';
    },
    script: [request, finished],
  });
  await assert.rejects(r.run(task), /abort/i);
  assert.deepEqual(calls, []);
  assert.equal(r.isRunning(), false);
});

test('Revoking a grant interrupts an already-running typing sequence', async () => {
  const grant = new AbortController();
  const calls = [];
  const pending = execute(
    { action: 'type', text: 'stop after one' },
    {
      ...makeEnv(calls),
      grantSignal: () => grant.signal,
    },
    new AbortController().signal,
    true,
  );
  grant.abort();
  await assert.rejects(pending, /abort/i);
  assert.equal(calls.filter((c) => c[0] === 'typeString').length, 1);
});

test('Only known keyboard modifiers are passed to the native driver', async () => {
  const calls = [];
  const args = { action: 'key', key: 'a', modifiers: ['cmd'] };
  await execute(args, makeEnv(calls), new AbortController().signal, true);
  assert.deepEqual(calls, [['keyTap', 'a', ['cmd']]]);
  assert.throws(() => validate('astra.desktop', { ...args, modifiers: ['oops'] }));
});

test('A monitor above and to the left keeps input inside its own bounds', () => {
  const bounds = { x: -1600, y: -1200, width: 1600, height: 1200 };
  assert.deepEqual(position({ x: 0, y: 0 }, bounds), { x: -1600, y: -1200 });
  assert.deepEqual(position({ x: 1000, y: 1000 }, bounds), { x: -1, y: -1 });
  assert.deepEqual(position({ x: 500, y: 500 }, bounds), { x: -800, y: -600 });
});

test('A failed cross-display pointer move cannot click the old monitor', async () => {
  const calls = [];
  const env = {
    ...makeEnv(calls),
    bounds: () => ({ x: -900, y: 0, width: 900, height: 700 }),
    cursor: () => ({ x: 5, y: 5 }),
  };
  await assert.rejects(execute(click, env, new AbortController().signal), /Pointer did not reach/);
  assert.deepEqual(calls, [['moveMouse', -450, 350]]);
});

test('Full Bypass runs an enabled MCP tool followed by a desktop action without approval', async () => {
  const session = createSession(),
    audit = [],
    calls = [];
  session.set(true);
  const r = routerCase({
    bypass: session.bypass,
    approve: assert.fail,
    audit,
    calls,
    extra: {
      id: 'notes.save',
      source: 'mcp',
      serverId: 'notes',
      effect: 'write',
      alwaysConfirm: true,
      description: 'Save',
      jsonSchema: { type: 'object', properties: {} },
      handler: async () => ({ ok: true }),
    },
    script: [() => ({ toolCalls: [{ name: 'notes_save', id: 'save', arguments: {} }] }), request, finished],
  });
  await r.run(task);
  session.set(false);
  assert.deepEqual(
    audit.map((e) => e.approver),
    ['session-bypass', 'session-bypass'],
  );
  assert.equal(calls[1][0], 'mouseClick');
});

test('A single shared display rejects window controls, keys and tab changes on another screen', async () => {
  const calls = [];
  const env = {
    ...makeEnv(calls),
    displayArea: bounds,
    windowAnchor: () => ({ x: -1, y: 8 }),
    applications: { activate: assert.fail, control: assert.fail, closeTab: assert.fail, newTab: assert.fail },
  };
  for (const action of [
    { action: 'pressControl', label: 'Show more' },
    { action: 'fillField', label: 'City', text: 'A' },
    { action: 'type', text: 'Test' },
    { action: 'inspect' },
    { action: 'key', key: 'a', modifiers: ['cmd'] },
    { action: 'closeTab' },
    { action: 'newTab' },
  ]) {
    await assert.rejects(
      execute({ ...action, app: 'Aside' }, env, new AbortController().signal, true),
      /selected display/,
    );
  }
  assert.deepEqual(calls, []);
});

test('A spanning window cannot send the action cursor to an unshared control', async () => {
  const calls = [];
  const env = {
    ...makeEnv(calls),
    displayArea: bounds,
    windowAnchor: () => ({ x: 7, y: 12 }),
    actionPointer: { begin: assert.fail },
    applications: {
      activate: async () => {},
      isFront: () => true,
      control: async (args, signal, beforePress, area) => {
        assert.deepEqual(area, bounds());
        await beforePress({ x: 1920, y: 25 });
        assert.fail('No input allowed.');
      },
    },
  };
  await assert.rejects(
    execute({ action: 'pressControl', app: 'Aside', label: 'Go' }, env, new AbortController().signal, true),
    /outside the selected display/,
  );
});

test('Two desktop changes queued from the same model view dispatch only the first', async () => {
  const calls = [],
    audit = [];
  const r = routerCase({
    calls,
    audit,
    bypass: () => true,
    approve: assert.fail,
    script: [
      () => ({ toolCalls: [request().toolCalls[0], { ...request().toolCalls[0], id: 'stale' }] }),
      ({ messages }) => {
        assert.match(messages.find((m) => m.toolUseId === 'stale').content, /Not performed/);
        return finished();
      },
    ],
  });
  await r.run(task);
  assert.equal(calls.filter((c) => c[0] === 'mouseClick').length, 1);
  assert.equal(audit.length, 1);
});

test('An unconfirmed click cannot be replayed by a later turn in the same run', async () => {
  const calls = [];
  const r = routerCase({
    calls,
    audit: [],
    bypass: () => true,
    approve: assert.fail,
    script: [request, request, finished],
  });
  const result = await r.run(task);
  assert.equal(result.needsAttention, true);
  assert.match(result.text, /repeating/);
  assert.equal(calls.filter((c) => c[0] === 'mouseClick').length, 1);
});
