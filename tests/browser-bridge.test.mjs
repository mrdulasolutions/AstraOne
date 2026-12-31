import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';
import WebSocket from 'ws';
import { createBrowserBridge, pairedRequest, parse } from '../src/main/browserBridge.js';

const source = readFileSync(new URL('../extensions/astra-browser/worker.js', import.meta.url), 'utf8');
const origin = 'chrome-extension://' + 'a'.repeat(32);
const inspect = 'Inspect the paired page';
const click = 'Click Show more on the paired page';

async function setup(t) {
  const state = {
    app: 'com.apple.iWork.Pages',
    scope: { bounds: { x: -3440, y: -170, width: 3440, height: 1440 }, owner: {} },
    window: { identity: 'window', x: -2750, y: 46 },
    allowed: true,
    tab: { id: 8, status: 'complete', url: 'https://astra.invalid/' },
    result: 'verified',
    ready: 'ready',
    packets: [],
    calls: [],
  };
  const bridge = createBrowserBridge({
    currentApp: () => state.app,
    getScope: () => state.scope,
    windowInfo: () => state.window,
    canControl: () => state.allowed,
  });
  t.after(() => bridge.stop());
  const listeners = {};
  const event = (name) => ({ addListener: (fn) => (listeners[name] = fn) });
  const chrome = {
    runtime: { id: 'a'.repeat(32), getURL: (name) => origin + '/' + name, onMessage: event('receive') },
    tabs: {
      query: async () => [state.tab],
      sendMessage: async (id, req, opts) => {
        state.calls.push({ id, req, doc: opts.documentId });
        if (req.step === 'inspect') return { status: 'inspected', buttons: 3, fields: 1 };
        if (req.step === 'prepare') {
          state.onPrepare?.();
          return { status: state.ready };
        }
        return { status: state.result };
      },
      onRemoved: event('removed'),
      onUpdated: event('updated'),
      onDetached: event('detached'),
      onActivated: event('activated'),
    },
    windows: {
      getAll: async () => [{ id: 2, state: 'normal', left: -3200, top: 20, width: 900, height: 700 }],
    },
    scripting: { executeScript: async () => [{ documentId: 'doc' }] },
    action: { setBadgeText: async () => {} },
  };
  class WorkerSocket extends WebSocket {
    constructor(url) {
      super(url, { origin });
      this.on('message', (data) => state.packets.push(data.toString()));
    }
    send(data) {
      state.packets.push(data.toString());
      super.send(data);
    }
  }
  vm.runInNewContext(source, {
    WebSocket: WorkerSocket,
    crypto: webcrypto,
    TextEncoder,
    Date,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    chrome,
  });
  const { code } = await bridge.start('Aside');
  const pair = (token = code) =>
    new Promise((resolve) =>
      listeners.receive(
        { action: 'pair', code: token },
        { url: origin + '/popup.html', id: chrome.runtime.id },
        (result) => resolve(result.connected),
      ),
    );
  const run = (prompt) => bridge.prepare(prompt).perform(new AbortController().signal);
  return { state, bridge, pair, code, run, listeners };
}

test('paired commands require explicit isolated target and a single intent', () => {
  assert.equal(pairedRequest('click Show more'), false);
  assert.equal(pairedRequest(click), true);
  assert.equal(parse(click, 'Aside').label, 'Show more');
  for (const invalid of ['click Show more', 'press x then press y on the paired tab', 'open the paired tab'])
    assert.throws(() => parse(invalid, 'Aside'));
});

test('real loopback negotiation with extension worker, one pinned background document, no secret on socket', async (t) => {
  const { state, bridge, pair, code, run } = await setup(t);
  assert.equal(await pair(), true);
  assert.equal(bridge.status().connected, true);
  assert.equal(bridge.status().code, undefined);
  assert.match((await run(inspect)).message, /3 buttons and 1 editable/);
  assert.equal((await run(click)).verified, true);
  assert.equal((await run('Fill the Project name field with Blue Ridge on the paired page')).verified, true);
  assert.ok(state.calls.every((call) => call.id === 8 && call.doc === 'doc'));
  assert.deepEqual(
    state.calls.map((c) => c.req.step),
    ['inspect', 'prepare', 'commit', 'prepare', 'commit'],
  );
  assert.equal(state.calls[3].req.text, undefined);
  assert.equal(state.calls[4].req.text, 'Blue Ridge');
  assert.equal(state.packets.join('').includes(code.split('.')[1]), false);
});

test('bad token and incognito tab cannot pair', async (t) => {
  const { state, bridge, pair, code } = await setup(t);
  assert.equal(await pair(code.split('.')[0] + '.' + '0'.repeat(48)), false);
  state.tab.incognito = true;
  assert.equal(await pair(), false);
  assert.equal(bridge.status().connected, false);
});

test('no retry or input when ambiguous, unverifiable or navigated', async (t) => {
  const { state, pair, run } = await setup(t);
  assert.equal(await pair(), true);
  state.ready = 'ambiguous';
  await assert.rejects(run(click), /Multiple controls/);
  state.ready = 'ready';
  state.result = 'sent';
  assert.equal((await run(click)).verified, false);
  state.tab.id = 55;
  await assert.rejects(run(click), /changed/);
  assert.equal(state.calls.filter((c) => c.req.step === 'commit').length, 1);
});

for (const [name, change] of Object.entries({
  display: (s) => (s.scope.owner = {}),
  privacy: (s) => (s.allowed = false),
  window: (s) => (s.window.identity = 'other'),
  focus: (s) => (s.app = 'com.apple.finder'),
  move: (s) => (s.window.x += 100),
}))
  test('paired page blocks changed ' + name + ' before committing', async (t) => {
    const { state, pair, run } = await setup(t);
    assert.equal(await pair(), true);
    state.onPrepare = () => change(state);
    await assert.rejects(run(click), /changed/);
    assert.deepEqual(
      state.calls.map((c) => c.req.step),
      ['prepare'],
    );
  });

test('switching tabs closes the paired session and invalidates approvals', async (t) => {
  const { bridge, pair, listeners } = await setup(t);
  assert.equal(await pair(), true);
  const action = bridge.prepare(click);
  listeners.activated({ windowId: 2, tabId: 88 });
  await assert.rejects(action.perform(new AbortController().signal), /changed/);
});

test('paired commands use local routing, desktop validation and guide / privacy guards without provider fallback', async (t) => {
  const { createRouter } = await import('../src/main/agents/router.js');
  const { createRegistry } = await import('../src/main/tools/registry.js');
  const { validate } = await import('../src/main/tools/builtins/desktop.js');
  const { bridge, pair, state } = await setup(t);
  assert.equal(await pair(), true);
  let privateMode = false;
  const router = createRouter({
    registry: createRegistry(),
    permissions: {},
    providers: {},
    getProviderApiKey: assert.fail,
    plan: assert.fail,
    awaitApproval: assert.fail,
    privateMode: () => privateMode,
    paired: async (prompt, signal) => {
      const op = bridge.prepare(prompt);
      validate('astra.desktop', op.args);
      const result = await op.perform(signal);
      return { text: result.message };
    },
  });
  await assert.rejects(router.run({ prompt: click, control: false }), /Guide/);
  await assert.rejects(router.run({ prompt: click, screen: { viewOnly: true } }), /view-only/);
  privateMode = true;
  await assert.rejects(router.run({ prompt: click }), /view-only/);
  privateMode = false;
  await assert.rejects(router.run({ prompt: 'Run workflow on the paired page' }), /Try/);
  assert.equal(state.calls.length, 0);
  for (const prompt of [inspect, click, 'Fill the Project name field with Blue Ridge on the paired page']) {
    const result = await router.run({ prompt });
    assert.equal(result.localOnly, true);
    assert.equal(result.iterations, 1);
  }
  assert.equal(state.calls.length, 5);
});
