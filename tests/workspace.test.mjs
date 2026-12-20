import { test } from 'node:test';
import assert from 'node:assert/strict';
import commands from '../src/shared/commands.js';
import { createWorkspace, tabScope } from '../src/main/workspace.js';
import routines from '../src/main/routines.js';
import { displayLayout } from '../src/main/displayLayout.js';
import { createRegistry } from '../src/main/tools/registry.js';
import { createRouter } from '../src/main/agents/router.js';
import { resolveCall } from '../src/main/desktopTools.js';
import { validate } from '../src/main/tools/builtins/desktop.js';

const aside = commands.resolve('Aside').id;
const screens = [
  { id: 12, bounds: { x: -3440, y: -32, width: 3440, height: 1440 } },
  { id: 51, bounds: { x: 0, y: 0, width: 1728, height: 1117 } },
];
function setup() {
  const s = {
    front: aside,
    now: 20,
    point: { x: 80, y: 26, identity: '7:42:bounds' },
    owner: { display: 51, area: { ...screens[1].bounds } },
  };
  const w = createWorkspace({
    currentApp: () => s.front,
    windowInfo: () => s.point,
    getScope: () => tabScope(s.owner, false, screens, 51),
    now: () => s.now,
  });
  return { s, w };
}

test('A correction is scoped to the same app, window, geometry, session and deadline', () => {
  for (const change of [
    (s) => (s.front = 'com.apple.Safari'),
    (s) => (s.point.identity = '7:43:bounds'),
    (s) => (s.point.x = -100),
    (s) => (s.owner = { ...s.owner }),
    (s) => s.owner.area.x++,
    (s) => (s.now += 30000),
    (s) => (s.owner.viewOnly = true),
    (s) => (s.point = null),
    (_, w) => w.clear(),
    (s, w) => {
      s.front = 'com.apple.finder';
      w.observe();
      s.front = aside;
    },
  ]) {
    const { s, w } = setup();
    w.remember(commands.plan('Go to the third tab', aside), { verified: true });
    const next = w.follow('Actually, the fourth one.');
    assert.deepEqual(next.action, { action: 'selectTab', app: 'Aside', tab: '4' });
    assert.equal(w.valid(next.token), true);
    change(s, w);
    assert.equal(w.valid(next.token), false);
    assert.equal(w.follow('Actually, the fourth one.'), null);
  }
});
test('Recent context never replays clicks, tab closures, typing, background requests or uncertain selections', () => {
  const { w } = setup();
  for (const phrase of [
    'Open a new tab',
    'Close this tab',
    'Type Hello in Aside',
    'Reload',
    'Click Show more',
    'Next tab in Aside in the background',
    'Select all',
  ]) {
    w.remember(commands.plan(phrase, aside), { verified: true, dispatched: 'key' });
    assert.equal(w.follow('Again'), null, phrase);
  }
  w.remember(commands.plan('Next tab', aside), { verified: false });
  assert.equal(w.follow('Again'), null);
  w.remember(commands.plan('Scroll down', aside), { dispatched: 'key' });
  assert.equal(w.follow('Close this tab'), null);
  assert.equal(w.follow('No, the other way').action.key, 'pageup');
  assert.equal(w.follow('Actually up a little').action.key, 'up');
  assert.equal(w.follow('Actually, the first one'), null);
  w.remember(commands.plan('Zoom in', aside), { dispatched: 'key' });
  assert.equal(w.follow('I meant zoom out').action.key, '-');
  assert.equal(w.follow('No, down'), null);
  assert.equal(w.follow('Actually, the second tab and then close it'), null);
});
test('The selected display must still be attached and a picker cannot grant tab scope', () => {
  const owner = { layout: displayLayout([12, 51], screens) };
  assert.equal(tabScope(owner, false, screens, 12).bounds.displays.length, 2);
  assert.equal(tabScope(owner, false, screens.slice(1), 12), null);
  assert.equal(tabScope(owner, true, screens, 12), null);
  assert.equal(tabScope({ display: null }, false, screens, 12), null);
  assert.equal(tabScope(null, false, screens, 19), null);
  assert.equal(tabScope(null, false, screens, 51).bounds.width, 1728);
  const { s, w } = setup();
  s.owner = owner;
  s.point.x = -1630;
  const token = w.pin('Aside');
  assert.equal(token.display, 12);
  s.point.x = 25;
  assert.equal(w.valid(token), false);
});
test('Explicit background tab grammar and provider aliases require a named compatible browser', () => {
  for (const phrase of [
    'Open a new tab in Aside in the background',
    'Chrome, go to the third tab without switching apps',
    'Close the current tab in Edge in the background',
  ]) {
    const args = commands.plan(phrase, aside);
    assert.equal(args?.background, true, phrase);
    validate('astra.desktop', args);
  }
  for (const phrase of [
    'Next tab in the background',
    'Next tab in Safari in the background',
    'Close tab without switching apps',
    'Type text in Notes in the background',
    'Go to tab two and then close it in the background',
  ])
    assert.equal(commands.plan(phrase, aside), null, phrase);
  assert.throws(() => resolveCall('astra_select_tab', { tab: 'next', background: true }, aside), /Name/);
  const args = resolveCall('astra_select_tab', { app: 'Aside', tab: '3', background: true }, aside);
  assert.equal(args.background, true);
  validate('astra.desktop', args);
});
const config = {
  name: 'Project',
  app: 'Aside',
  button: 'Show more',
  section: 'Summary',
  field: 'Project name',
};
test('Explicit routines save labels and require their browser and one fresh value', () => {
  for (const app of routines.browsers)
    for (const button of routines.buttons) {
      const draft = { ...config, app, button };
      const list = routines.change([], {
        action: 'save',
        value: { ...draft, text: 'never store', secret: 'discard' },
      });
      assert.deepEqual(list, [draft]);
      const prompt = 'Hey Astra, run routine Project with Blue Ridge.';
      const steps = routines.plan(prompt, commands.resolve(app).id, { routines: list });
      assert.equal(steps[1].text, 'Blue Ridge');
      assert.equal(steps[0].label, button);
      assert.deepEqual(routines.suggest(steps), { app, button, section: 'Summary', field: 'Project name' });
      for (const step of steps) validate('astra.desktop', step);
      assert.equal(routines.plan(prompt, 'com.apple.finder', { routines: list }), null);
    }
});
test('Routine validation rejects instructions, credentials, conflicting names and arbitrary buttons', () => {
  const items = [config];
  for (const v of [
    { name: 'project' },
    { name: 'one with two' },
    { app: 'Terminal' },
    { button: 'Send' },
    { field: 'Password' },
    { field: 'API key' },
    { section: 'Summary and click Send' },
  ])
    assert.throws(() =>
      routines.change(items, { action: 'save', value: { ...config, name: 'Other', ...v } }),
    );
  for (const x of [
    'run routine Project with cat and submit',
    'run routine Project with x. Click Send',
    'run routine Project with x\ny',
    'run routine missing with x',
  ])
    assert.equal(routines.plan(x, aside, { routines: items }), null);
  assert.deepEqual(routines.change(items, { action: 'remove', name: 'project' }), []);
  assert.deepEqual(
    routines.change(items, { action: 'save', name: 'Project', value: { ...config, name: 'Team' } })[0].name,
    'Team',
  );
});
test('A verified workflow can suggest labels. Losing the pinned window during approval stops the fill.', async () => {
  for (const mode of ['ok', 'changed', 'unverified', 'denied']) {
    const { s, w } = setup();
    const registry = createRegistry(),
      writes = [],
      suggestions = [];
    let approvals = 0;
    registry.register({
      id: 'astra.desktop',
      source: 'builtin',
      effect: 'write',
      description: 'desktop',
      jsonSchema: { type: 'object', properties: {} },
      handler: async (args, ctx) => {
        ctx.assertTarget();
        writes.push(args.action);
        return { verified: mode !== 'unverified', message: 'Result' };
      },
    });
    const router = createRouter({
      registry,
      providers: {},
      permissions: { evaluate: () => 'prompt' },
      getProviderApiKey: assert.fail,
      plan: (prompt) => commands.planSequence(prompt, aside),
      bindLocal: () => {
        const token = w.pin('Aside');
        return () => {
          if (!w.valid(token)) throw Error('Window changed');
        };
      },
      checkSequenceTarget: () => true,
      awaitApproval: async () => {
        if (++approvals === 2 && mode === 'changed') s.point.identity = 'different';
        return mode === 'denied' ? 'deny' : 'approve';
      },
      didWorkflow: (steps) => suggestions.push(routines.suggest(steps)),
    });
    const job = router.run({
      prompt: 'Click Show more under Summary then fill the Project name field with Fresh',
    });
    if (mode === 'changed' || mode === 'denied') await assert.rejects(job, /Window changed|declined/);
    else assert.equal((await job).localOnly, true);
    assert.equal(suggestions.length, mode === 'ok' ? 1 : 0);
    assert.ok(!JSON.stringify(suggestions).includes('Fresh'));
    assert.equal(writes.length, mode === 'ok' ? 2 : mode === 'denied' ? 0 : 1);
  }
});
