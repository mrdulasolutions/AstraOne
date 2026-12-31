import { test } from 'node:test';
import assert from 'node:assert/strict';
import commands from '../src/shared/commands.js';
import { planDisplayPress, chooseDisplay, pinFor } from '../src/main/displayPress.js';
import { createRouter } from '../src/main/agents/router.js';
import { createRegistry } from '../src/main/tools/registry.js';
import { register, execute } from '../src/main/tools/builtins/desktop.js';
import { createApplications } from '../src/main/tools/builtins/applications.js';
import { resolveCall } from '../src/main/desktopTools.js';
import { displayLayout } from '../src/main/displayLayout.js';

const phrase = 'click the allow investigation button on the left screen';
test('link can be part of a button name or a role suffix', () => {
  assert.equal(commands.displayPress('click copy link').label, 'copy link');
  assert.equal(commands.displayPress('click copy link on the left screen').label, 'copy link');
  assert.equal(commands.plan('click copy link in Aside').label, 'copy link');
  assert.equal(commands.displayPress('click help link').label, 'help');
  assert.equal(commands.displayPress('click copy button').label, 'copy');
});
const screens = [
  { id: 1, bounds: { x: 0, y: 0, width: 1728, height: 1117 } },
  { id: 2, bounds: { x: 1728, y: -150, width: 3440, height: 1440 } },
];
const screenLayout = displayLayout([1, 2], screens);
const signal = new AbortController().signal;
const other = 'org.example.LocalFixture';
commands.setInstalledApps([{ id: other, name: 'Local Fixture' }]);

test('Display directions are neither app names nor part of the exact button label', () => {
  for (const p of [
    phrase,
    'Hey Astra, please click on the Allow Investigation button on my left monitor.',
    'On the left display, tap Allow Investigation',
    'Press “Allow Investigation” on the left-hand screen',
  ]) {
    const r = commands.displayPress(p);
    assert.equal(r.side, 'left', p);
    assert.equal(r.label.toLowerCase(), 'allow investigation');
  }
  for (const p of [
    'click the first button on the left monitor',
    'click OK on the right screen then click Yes',
    'click OK on the left display and the right screen',
  ])
    assert.equal(commands.displayPress(p).invalid, true);
  assert.equal(commands.displayPress('Click Allow Investigation in Aside'), null);
  assert.equal(commands.displayPress('Open Chrome'), null);
});
test('Physical direction uses every display, then intersects the selected scope', () => {
  assert.equal(chooseDisplay('left', screens.toReversed(), { bounds: screens[0].bounds }).id, 1);
  assert.equal(chooseDisplay('right', screens, { bounds: screenLayout }).id, 2);
  assert.throws(() => chooseDisplay('left', screens, { bounds: screens[1].bounds }), /outside/);
  assert.throws(() => chooseDisplay('left', screens, null), /connected/);
  const swapped = [screens[0], { id: 2, bounds: { ...screens[1].bounds, x: -3440 } }];
  assert.equal(chooseDisplay('left', swapped, { bounds: displayLayout([1, 2], swapped) }).id, 2);
  assert.throws(() => chooseDisplay('right', [screens[0], screens[0]], { bounds: screenLayout }), /stacked/);
});
function fixture(changed = () => {}) {
  const state = {
    front: 'com.apple.finder',
    owner: {},
    window: { identity: '12:3:one', bundle: other },
    pressed: 0,
    focus: 0,
  };
  const native = {
    frontBundle: () => state.front,
    displayWindow: (area) => {
      assert.deepEqual(area, screens[0].bounds);
      return state.window;
    },
    windowAnchor: (id) => {
      assert.equal(id, other);
      return { identity: '12:3:one', x: 450, y: 24 };
    },
    activateExisting: (id) => {
      assert.equal(id, other);
      state.front = id;
      state.focus++;
      return true;
    },
  };
  const apps = createApplications(native, assert.fail);
  apps.control = async (args, stop, before, area) => {
    assert.deepEqual(area, screens[0].bounds);
    assert.equal(args.app, 'Local Fixture');
    assert.equal(args.label, 'allow investigation');
    changed(state);
    await before(state.center || { x: 202, y: 200 });
    state.pressed++;
    return { verified: true, message: 'Confirmed.' };
  };
  const deps = {
    native,
    currentApp: native.frontBundle,
    screens: () => screens,
    getScope: () => ({ bounds: screenLayout, owner: state.owner }),
  };
  const registry = createRegistry();
  register(registry, {
    applications: apps,
    windowAnchor: native.windowAnchor,
    access: () => true,
    focused: () => false,
    displayArea: () => screenLayout,
  });
  const router = createRouter({
    registry,
    plan: (p) => planDisplayPress(commands.displayPress(p), deps),
    providers: {},
    permissions: { evaluate: assert.fail },
    getProviderApiKey: assert.fail,
    awaitApproval: async (d) => {
      assert.match(d.previewText, /left display/);
      return 'approve';
    },
  });
  return { router, state, deps };
}
test('Exact request routes locally from another app, narrows all displays and never opens Chrome', async () => {
  const { router, state, deps } = fixture();
  const args = planDisplayPress(commands.displayPress(phrase), deps);
  assert.ok(pinFor(args));
  assert.equal(pinFor({ ...args }), undefined);
  const r = await router.run({ prompt: phrase, screen: { next: assert.fail } });
  assert.equal(r.localOnly, true);
  assert.equal(state.pressed, 1);
  assert.equal(state.focus, 1);
});
test('Changing window, target point or capture before landing stops the press', async () => {
  for (const mutate of [
    (s) => {
      s.window = { ...s.window, identity: 'changed' };
    },
    (s) => {
      s.owner = {};
    },
    (s) => {
      s.center = { x: 2000, y: 300 };
    },
  ]) {
    const { router, state } = fixture(mutate);
    await assert.rejects(router.run({ prompt: phrase }), /changed|outside/);
    assert.equal(state.pressed, 0);
  }
});
test('Inspection never switches apps, and input never starts a closed browser', async () => {
  const applications = createApplications(
    { frontBundle: () => other, activateExisting: () => false },
    assert.fail,
  );
  const env = { applications, access: () => true, focused: () => false, readControls: assert.fail };
  await assert.rejects(execute({ action: 'inspect', app: 'Chrome' }, env, signal), /current app/);
  await assert.rejects(
    execute({ action: 'pressControl', label: 'Allow', app: 'Chrome' }, env, signal),
    /open Google Chrome/,
  );
  for (const action of ['newTab', 'activateApp', 'pressControl'])
    assert.throws(
      () => resolveCall('astra_desktop', { action, app: 'Chrome' }, other, phrase),
      /did not request/,
    );
  assert.equal(
    resolveCall('astra_desktop', { action: 'activateApp', app: 'Chrome' }, other, 'Open Chrome').action,
    'activateApp',
  );
});

test('Already-running unlisted Mac app can be targeted without adding a trusted catalog alias', async () => {
  const id = 'org.example.MissingFromCatalog';
  const { deps, state } = fixture();
  state.front = id;
  state.window = { identity: '91:2:other', bundle: id };
  deps.native.windowAnchor = () => ({ x: 45, y: 43, identity: state.window.identity });
  for (const prompt of [phrase, 'Click the Allow Investigation button']) {
    const args = planDisplayPress(commands.displayPress(prompt, id), deps);
    assert.equal(pinFor(args).app.id, id);
    const apps = createApplications(deps.native, assert.fail);
    apps.control = async (a, s, before, area) => {
      assert.deepEqual(area, screens[0].bounds);
      await before({ x: 42, y: 42 });
      return { verified: true };
    };
    const env = {
      applications: apps,
      windowAnchor: deps.native.windowAnchor,
      access: () => true,
      focused: () => false,
    };
    assert.equal((await execute(args, env, signal)).verified, true);
    await assert.rejects(execute({ ...args }, env, signal), /supported app/);
    assert.equal(commands.resolve(id), undefined);
  }
});

test('Bare visible labels take the local path, while shortcuts and ambiguous references stay out', () => {
  for (const label of ['View Report', 'Review Changes', 'Download PDF', 'View Results', 'Generate Summary']) {
    for (const phrase of [
      'click ' + label,
      'Hey Astra, click on the ' + label + '.',
      'tap ' + label + ' button',
      'Please click “' + label + '”',
    ]) {
      const request = commands.displayPress(phrase, other);
      assert.equal(request.label, label, phrase);
      assert.equal(request.frontId, other);
    }
    assert.equal(commands.plan('click ' + label, other).label, label.toLowerCase());
  }
  for (const text of [
    'click it',
    'click here',
    'press command space',
    'press enter',
    'click the second button',
    'click View Report then click Save',
    'click View Report in Aside',
    'click Show more under Summary',
    'click on the paired page',
  ])
    assert.equal(commands.displayPress(text, other), null, text);
});

test('Click View Report uses only the selected Retina window even when focus is on another display', async () => {
  const { state, deps } = fixture();
  const id = 'org.example.NoCatalogEntry';
  state.window = { identity: '123:13:report', bundle: id };
  state.front = 'com.superlogical.rex';
  deps.native.windowAnchor = (bundle) => {
    assert.equal(bundle, id);
    return { identity: state.window.identity, x: 920, y: 131 };
  };
  deps.native.activateExisting = (bundle) => {
    assert.equal(bundle, id);
    state.front = id;
    return true;
  };
  let chosen = screens[0];
  deps.getScope = () => ({ bounds: chosen.bounds, owner: state.owner });
  const apps = createApplications(deps.native, assert.fail);
  apps.control = async (args, signal, before, area) => {
    assert.equal(args.label, 'view report');
    assert.equal(args.app, id);
    assert.deepEqual(area, screens[0].bounds);
    await before({ x: 1277, y: 413 });
    state.pressed++;
    return { verified: true, message: 'Changed' };
  };
  const registry = createRegistry();
  register(registry, {
    applications: apps,
    windowAnchor: deps.native.windowAnchor,
    access: () => true,
    focused: () => false,
  });
  const router = createRouter({
    registry,
    plan: (p) => planDisplayPress(commands.displayPress(p, state.front), deps),
    providers: {},
    permissions: { evaluate: assert.fail },
    getProviderApiKey: assert.fail,
    awaitApproval: async () => 'approve',
  });
  const result = await router.run({ prompt: 'click view report', screen: { next: assert.fail } });
  assert.equal(result.localOnly, true);
  assert.equal(state.pressed, 1);
  const command = planDisplayPress(commands.displayPress('click view report', state.front), deps);
  chosen = screens[1];
  assert.throws(() => pinFor(command).assertTarget(), /changed/);
  assert.equal(state.pressed, 1);
});
