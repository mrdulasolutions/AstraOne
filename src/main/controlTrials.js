'use strict';
const assert = require('node:assert/strict');
const { createControlMap } = require('./controlMap.js');
const { createWorkspace } = require('./workspace.js');
const { createRegistry } = require('./tools/registry.js');
const { resolveCall } = require('./desktopTools.js');
const { register, validate } = require('./tools/builtins/desktop.js');

// Simulated macOS accessibility rows. Run through the real registry, display
// bounds, inspection, command resolution, revalidation and cursor callbacks.
// No real apps, user settings, capture, permissions or provider are involved.
const { showNumbers } = require('./numbers');
const bundle = 'at.studio.AsideBrowser';
function fixture(role = 'AXButton', x = -3440, y = -170) {
  const bounds = { id: 43, x, y, width: 3440, height: 1440 };
  const state = {
    app: bundle,
    anchor: { x: x + 400, y: y + 35, identity: 'window 42' },
    scope: { bounds, owner: {} },
    row: {
      role,
      label: 'Show more',
      context: 'Reviews',
      position: [x + 210.25, y + 85.25],
      size: [85, 22],
      web: true,
      enabled: true,
      expanded: false,
    },
    extras: [],
    read: 0,
    pressed: 0,
    clock: 0,
    order: [],
  };
  const currentApp = () => state.app;
  const workspace = createWorkspace({
    currentApp,
    getScope: () => state.scope,
    windowInfo: () => state.anchor,
  });
  const controlMap = createControlMap(workspace, () => state.clock);
  const registry = createRegistry();
  const controller = new AbortController();
  register(registry, {
    controlMap,
    currentApp,
    access: () => true,
    displayArea: () => state.scope.bounds,
    bounds: () => state.scope.bounds,
    windowAnchor: () => state.anchor,
    focused: () => false,
    applications: {
      activate: async () => {},
      isFront: () => state.app === bundle,
      control: async (args, signal, before, _area, choose) => {
        assert.equal(choose, undefined);
        assert.equal(args.label, state.row.label);
        await before(state.landing || { x: x + 252, y: y + 96 });
        signal.throwIfAborted();
        state.pressed++;
        return { verified: !state.unverified, message: 'Local result' };
      },
    },
    actionPointer: {
      begin: ({ action, point }) => {
        if (action === 'pressControl') {
          state.order.push('cursor');
          assert.deepEqual(point, { x: x + 252, y: y + 96 });
          state.onLanding?.();
        }
        return { landed: Promise.resolve(), finish: () => {} };
      },
    },
    readControls: async (snapshotSignal, id) => {
      assert.equal(id, bundle);
      snapshotSignal.throwIfAborted();
      state.read++;
      state.order.push('read');
      return structuredClone({ app: 'Aside', controls: [state.row, ...state.extras] });
    },
  });
  const call = async (args, signal = controller.signal, assertTarget, external = false) => {
    validate('astra.desktop', args);
    return registry
      .get('astra.desktop')
      .handler(args, { signal, assertTarget, external, allowChoice: true, bypass: true });
  };
  const inspect = async () => call({ action: 'inspect', app: 'Aside' });
  const prepare = async () => {
    const view = await inspect();
    const id = view.controls[0].controlId;
    assert.match(id, /^c_[a-zA-Z0-9_-]{12}$/);
    return resolveCall(
      'astra_press_button',
      { label: 'Show more', context: 'Reviews', webOnly: true, controlId: id },
      bundle,
    );
  };
  const run = (choose, signal = controller.signal, request = 'show') =>
    showNumbers({ request, workspace, currentApp, call, choose, signal });
  return { state, controlMap, call, inspect, prepare, run, controller, registry };
}

async function run() {
  const roles = ['AXButton', 'AXTab', 'AXLink', 'AXRadioButton', 'AXDisclosureTriangle'];
  const displays = [
    [0, 0],
    [-3440, -170],
    [-520, -1440],
  ];
  let scenarios = 0,
    pressed = 0;
  for (const role of roles)
    for (const [x, y] of displays) {
      for (const mutate of [
        null,
        (s) => (s.anchor.identity = 'other window'),
        (s) => (s.scope.owner = {}),
        (s) => (s.app = 'com.apple.finder'),
        (s) => (s.row.enabled = false),
        (s) => (s.row.expanded = true),
        (s) => s.row.position[0]++,
        (s) => (s.row.role = 'AXTextField'),
        (s) => (s.row.context = 'Other section'),
        (s) => (s.row.label = 'Hide'),
      ]) {
        const { state, call, prepare } = fixture(role, x, y);
        const args = await prepare();
        if (mutate) {
          mutate(state);
          await assert.rejects(call(args), /changed/);
          assert.equal(state.pressed, 0);
        } else {
          const result = await call(args);
          assert.ok(result.verified);
          assert.deepEqual(state.order, ['read', 'read', 'cursor']);
          assert.equal(state.pressed, 1);
          await assert.rejects(call(args), /changed/);
        }
        scenarios++;
        pressed += state.pressed;
      }
    }
  assert.equal(scenarios, 150);
  assert.equal(pressed, 15);
  return { cases: scenarios, pressed };
}
module.exports = { run, fixture };
