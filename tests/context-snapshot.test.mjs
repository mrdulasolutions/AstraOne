import test from 'node:test';
import assert from 'node:assert/strict';
import {
  observeForeground,
  checkSequenceTarget,
  execute,
  validate,
} from '../src/main/tools/builtins/desktop.js';

const signal = new AbortController().signal;
const control = (label, x = -200, props = {}) => ({
  role: 'AXButton',
  label,
  position: [x, 30],
  size: [40, 20],
  ...props,
});
function setup() {
  const area = { x: -800, y: 0, width: 800, height: 600 };
  return {
    currentApp: () => 'com.apple.finder',
    applications: { isFront: (name) => name === 'Finder', activate: assert.fail },
    access: () => true,
    focused: () => false,
    displayArea: () => area,
    bounds: () => area,
    windowAnchor: (id) => (!id || id === 'com.apple.finder' ? { x: -200, y: 150 } : null),
    readControls: async () => ({ controls: [] }),
  };
}

test('Foreground snapshots rank visible controls without activating or returning field data', async () => {
  const env = setup();
  let calls = 0;
  env.readControls = async (stop, id, area) => {
    calls++;
    assert.equal(stop.aborted, false);
    assert.equal(id, env.currentApp());
    assert.deepEqual(area, env.displayArea());
    return {
      app: 'private window title',
      controls: [
        control('Off screen', 200),
        ...Array.from({ length: 15 }, (_, i) => control('Bookmark ' + i)),
        control('Search', -150, {
          role: 'AXTextField',
          value: 'private text',
          selectedText: 'private selection',
        }),
      ],
    };
  };
  const result = await observeForeground(env, signal, 'Search');
  assert.equal(calls, 1);
  assert.equal(result.app, 'Finder');
  assert.match(result.skill, /Finder/);
  assert.equal(result.controls.length, 12);
  assert.equal(result.partial, true);
  assert.equal(result.controls[0].label, 'Search');
  assert.ok(result.controls[0].target);
  assert.doesNotMatch(JSON.stringify(result), /private|Off screen|position/);
});

test('A foreground read requires consent, a known app and a verifiable shared window', async () => {
  for (const change of [
    { access: () => false },
    { applications: { isFront: () => false } },
    { currentApp: () => 'test.unknown' },
    { displayArea: () => undefined },
    { windowAnchor: undefined },
    { windowAnchor: () => ({ x: 0, y: 10 }) },
    {
      bounds: () => {
        throw Error('display disconnected');
      },
    },
  ]) {
    let reads = 0;
    const env = { ...setup(), ...change, readControls: () => reads++ };
    assert.equal(await observeForeground(env, signal), null);
    assert.equal(reads, 0);
  }
});

test('Foreground snapshots are dropped on consent, display or focus changes', async () => {
  for (const change of [
    (env) => {
      env.access = () => false;
    },
    (env) => {
      env.currentApp = () => 'com.apple.Safari';
    },
    (env) => {
      env.applications.isFront = () => false;
    },
    (env) => {
      env.windowAnchor = () => ({ x: 50, y: 100 });
    },
    (env) => {
      env.bounds().height++;
    },
  ]) {
    const env = setup();
    let reads = 0;
    env.readControls = async () => {
      reads++;
      change(env);
      return { controls: [control('Discard me')] };
    };
    assert.equal(await observeForeground(env, signal), null);
    assert.equal(reads, 1);
  }
});

test('An all-display snapshot rejects gaps and only includes shared targets', async () => {
  const env = setup();
  const displays = [env.bounds(), { x: 100, y: 0, width: 100, height: 100 }];
  env.bounds = () => ({ x: -800, y: 0, width: 1000, height: 600, displays });
  env.displayArea = () => undefined;
  env.readControls = async () => ({ controls: [control('A'), control('Gap', 20), control('B', 140)] });
  const result = await observeForeground(env, signal);
  assert.deepEqual(
    result.controls.map((c) => c.label),
    ['A', 'B'],
  );
  env.windowAnchor = () => ({ x: 50, y: 50 });
  assert.equal(await observeForeground(env, signal), null);
  assert.equal(checkSequenceTarget(env, 'Finder'), false);
});

test('Cancellation and timeout bound even a stalled inspection', async () => {
  const env = setup();
  let stop;
  env.readControls = (s) => {
    stop = s;
    return new Promise(() => {});
  };
  assert.equal(await observeForeground(env, AbortSignal.abort()), null);
  assert.equal(stop, undefined);
  const controller = new AbortController();
  const result = observeForeground(env, controller.signal);
  controller.abort();
  assert.equal(await result, null);
  assert.ok(stop.aborted);
  const start = performance.now();
  assert.equal(await observeForeground(env, signal), null);
  assert.ok(stop.aborted);
  assert.ok(performance.now() - start < 1200);
});

test('Sequence checks require the named app to stay focused on the intended monitor', () => {
  const env = setup();
  assert.equal(checkSequenceTarget(env, 'Finder'), true);
  assert.equal(checkSequenceTarget(env, 'Safari'), false);
  assert.equal(checkSequenceTarget(env, 'Unknown'), false);
  env.displayArea = () => undefined;
  assert.equal(checkSequenceTarget(env, 'Finder'), true);
  env.windowAnchor = () => ({ x: 10, y: 30 });
  assert.equal(checkSequenceTarget(env, 'Finder'), false);
});

test('Page-only inspection filters before ranking and before raw output', async () => {
  const env = setup();
  env.readControls = async () => ({
    controls: [
      control('Toolbar'),
      control('Invalid', -100, { web: 1 }),
      control('Page', -100, { web: true }),
    ],
  });
  const args = { action: 'inspect', webOnly: true };
  for (const query of [undefined, 'Toolbar']) {
    const result = await execute({ ...args, query }, env, signal, true);
    assert.deepEqual(
      result.controls.map((c) => c.label),
      ['Page'],
    );
  }
  assert.equal((await execute({ ...args, webOnly: false }, env, signal, true)).controls.length, 3);
  assert.throws(() => validate('astra.desktop', { ...args, webOnly: 'true' }));
  assert.throws(() => validate('astra.desktop', { ...args, context: 'x' }));
});
