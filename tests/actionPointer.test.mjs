import test from 'node:test';
import assert from 'node:assert/strict';
import { trajectory } from '../src/main/actionPointer.js';
import { execute, register } from '../src/main/tools/builtins/desktop.js';
import { createRegistry } from '../src/main/tools/registry.js';
import { createRouter } from '../src/main/agents/router.js';

const display = { x: -1200, y: -300, width: 1200, height: 800 };
const click = { action: 'click', x: 500, y: 500 };
function setup() {
  const log = [];
  const arrivals = Promise.withResolvers();
  const env = {
    bounds: () => display,
    driver: () => ({
      moveMouse: (x, y) => log.push({ x, y }),
      mouseClick: (b) => log.push(b),
      getActiveWindow: () => 1,
      keyTap: () => log.push('key'),
      setKeyboardDelay: () => {},
      typeString: () => log.push('char'),
    }),
    toNative: (p) => p,
    focused: () => false,
    covered: () => false,
    access: () => true,
    actionPointer: {
      begin: (info, signal) => {
        log.push(info);
        signal.addEventListener('abort', arrivals.resolve, { once: true });
        return { landed: arrivals.promise, finish: (phase) => log.push(phase) };
      },
    },
  };
  return { env, log, land: arrivals.resolve };
}
test('Travel is local to the correct display, with speed and cross-monitor entry', () => {
  const dest = { x: -800, y: 10 },
    start = { x: 324, y: 25 };
  const path = (speed) => trajectory(dest, start, display, speed);
  const { x, y, startX, startY, duration } = path('normal');
  assert.equal(x, 400);
  assert.equal(y, 310);
  assert.ok(startX > x && startY > y && Math.hypot(startX - x, startY - y) <= 56.01);
  assert.ok(duration < 90);
  assert.equal(trajectory(dest, dest, display, 'normal').duration, 0);
  const long = trajectory(dest, { x: -40, y: 480 }, display, 'normal');
  assert.equal(long.startX, 1160);
  assert.equal(long.startY, 780);
  assert.ok(long.duration <= 165);
  assert.ok(
    path('fast').duration < path('normal').duration && path('normal').duration < path('slow').duration,
  );
});
test('Landing precedes input and uses the same desktop point, including negative origins', async () => {
  const { env, land, log } = setup();
  const point = { x: -600, y: 100 };
  const pending = execute(click, env, new AbortController().signal, true);
  assert.equal(log.length, 1);
  assert.deepEqual(log[0].point, point);
  land();
  const result = await pending;
  assert.deepEqual(log.slice(1), [point, 'left', 'sent']);
  assert.equal(result.verified, false);
});
test('Stop or revocation during motion prevents dispatch', async () => {
  for (const revoke of [true, false]) {
    const { env, log } = setup();
    const stop = new AbortController(),
      grant = new AbortController();
    const pending = execute(click, { ...env, grantSignal: () => grant.signal }, stop.signal, true);
    (revoke ? grant : stop).abort();
    await assert.rejects(pending, /aborted/i);
    assert.equal(log.length, 1);
  }
});
test('A new display origin or an overlay covering the destination prevents a stale click', async () => {
  for (const cover of [true, false]) {
    const { env, land, log } = setup();
    const pending = execute(click, env, new AbortController().signal, true);
    if (cover) env.covered = () => true;
    else env.bounds = () => ({ ...display, x: 0 });
    land();
    await assert.rejects(pending, /display changed|Move AstraOne/);
    assert.deepEqual(log.slice(1), ['failed']);
  }
});
test('A verified native tab has a named action without a synthetic click', async () => {
  const { env, log, land } = setup();
  env.applications = { newTab: async () => ({ verified: true }) };
  const pending = execute(
    { action: 'key', key: 't', modifiers: ['cmd'], app: 'Aside' },
    env,
    new AbortController().signal,
    true,
  );
  land();
  await pending;
  assert.equal(log[0].action, 'newTab');
  assert.equal(log[0].app, 'Aside');
  assert.equal(log[0].point, null);
  assert.deepEqual(log.slice(1), ['verified']);
});
test('The visual contains no typed text, keystrokes or modifiers', async () => {
  for (const args of [
    { action: 'type', text: 'xyz' },
    { action: 'key', key: 'g', modifiers: ['cmd'] },
  ]) {
    const { env, land, log } = setup();
    const pending = execute(args, env, new AbortController().signal, true);
    land();
    await pending;
    assert.deepEqual(JSON.parse(JSON.stringify(log[0])), { action: args.action, point: null });
  }
});
test('An approval denial cannot start a cursor animation', async () => {
  const { env, log } = setup();
  const registry = createRegistry();
  register(registry, env);
  const router = createRouter({
    registry,
    permissions: {},
    providers: {},
    awaitApproval: async () => 'deny',
    plan: () => ({ action: 'newTab', app: 'Aside' }),
    getProviderApiKey: assert.fail,
  });
  await assert.rejects(router.run({ prompt: 'open a tab in Aside' }), /declined/);
  assert.deepEqual(log, []);
});

test('The independent Mac cursor pins a target before travel and never moves the system mouse', async () => {
  for (const action of ['move', 'click', 'doubleClick', 'rightClick', 'scroll']) {
    const { env, land, log } = setup();
    env.driver = assert.fail;
    env.pointerEvent = (...args) => {
      log.push(args);
      return 'target';
    };
    const pending = execute(
      { ...click, action, ...(action === 'scroll' ? { amount: -4 } : {}) },
      env,
      new AbortController().signal,
    );
    assert.deepEqual(log[0], [-600, 100]);
    land();
    await pending;
    assert.deepEqual(log[2], [-600, 100, 'target', action, action === 'scroll' ? -4 : 0]);
  }
  const { env, land } = setup();
  env.driver = assert.fail;
  env.pointerEvent = (x, y, target) => {
    if (target) throw Error('target changed');
    return 'old';
  };
  const pending = execute(click, env, new AbortController().signal);
  land();
  await assert.rejects(pending, /target changed/);
});
