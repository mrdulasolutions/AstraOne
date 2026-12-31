import test from 'node:test';
import assert from 'node:assert/strict';
import commands from '../src/shared/commands.js';
import workflows from '../src/main/workflows.js';
import { createRegistry } from '../src/main/tools/registry.js';
import { createRouter } from '../src/main/agents/router.js';

const fixture = (app = 'Aside') => ({
  app,
  name: 'Brief',
  field: 'Project name',
  steps: ['Customer', 'Profile', 'Details', 'Summary', 'Work'].map((section, i) => ({
    button: workflows.buttons[i],
    section,
  })),
});
const phrase = 'Run workflow Brief with Blue Ridge';
const aside = commands.resolve('Aside').id;

test('Workflow editing saves only validated labels and uses a new value per invocation', () => {
  const value = fixture();
  const saved = workflows.change([], { action: 'save', value: { ...value, text: 'Do not save' } });
  assert.deepEqual(saved, [value]);
  for (const text of ['Blue Ridge', 'Charlotte', '“Sage and Stone”']) {
    const steps = workflows.plan('Hey Astra, run workflow Brief with ' + text, aside, saved);
    assert.equal(steps.length, 6);
    assert.ok(workflows.isCompiled(steps));
    assert.ok(!workflows.isCompiled([...steps]));
    assert.ok(Object.isFrozen(steps) && steps.every((s) => Object.isFrozen(s)));
    assert.deepEqual(steps.at(-1), {
      action: 'fillField',
      app: 'Aside',
      webOnly: true,
      label: 'Project name',
      text: text.replace(/[“”]/g, ''),
    });
    assert.ok(!JSON.stringify(saved).includes(text));
  }
  const edited = workflows.change(saved, {
    action: 'save',
    name: 'brief',
    value: { ...value, name: 'Other', steps: value.steps.slice(0, 1) },
  });
  assert.equal(edited.length, 1);
  assert.equal(workflows.plan('Run workflow Other with Text', aside, edited).length, 2);
  assert.deepEqual(workflows.change(edited, { action: 'remove', name: 'Other' }), []);
  assert.throws(() => workflows.change(saved, { action: 'save', value }));
  for (const change of [
    { field: 'API key' },
    { field: 'Name then send' },
    { app: 'Finder' },
    { name: 'run it' },
    { steps: [] },
    { steps: [...value.steps, value.steps[0]] },
    { steps: [value.steps[0], value.steps[0]] },
    { steps: [{ section: 'Summary', button: 'Delete' }] },
    { steps: [{ section: 'Private then click Buy', button: 'Edit' }] },
  ])
    assert.throws(() =>
      workflows.change(saved, { action: 'save', name: 'Brief', value: { ...value, ...change } }),
    );
  for (const prompt of [
    'Run workflow Brief',
    'Run workflow Brief with Sample then delete',
    'Run workflow Brief with Foo and Submit',
    'Run workflow Brief with Text in Chrome',
    'Run workflow Brief with A\nB',
    'Run workflow Wrong with Foo',
  ])
    assert.equal(workflows.plan(prompt, aside, saved), null, prompt);
  assert.equal(workflows.plan(phrase, commands.resolve('Chrome').id, saved), null);
  assert.equal(workflows.plan(phrase, aside, [value, value]), null);
});

function driver(app, mode, at) {
  const id = commands.resolve(app).id;
  const registry = createRegistry();
  let valid = true,
    approvals = 0;
  const writes = [];
  registry.register({
    id: 'astra.desktop',
    source: 'builtin',
    effect: 'write',
    description: 'test only',
    jsonSchema: { type: 'object', properties: {} },
    handler: async (args, ctx) => {
      ctx.assertTarget();
      assert.equal(args.app, app);
      assert.ok(args.webOnly);
      writes.push(args);
      if (writes.length === at && mode === 'error') throw Error('Control missing');
      return { verified: !(mode === 'uncertain' && writes.length === at), message: 'Checked' };
    },
  });
  const opts = {
    registry,
    providers: {},
    permissions: { evaluate: () => 'prompt' },
    getProviderApiKey: assert.fail,
    plan: (prompt) => workflows.plan(prompt, id, [fixture(app)]),
    bindLocal: () => () => {
      if (!valid) throw Error('Window changed');
    },
    checkSequenceTarget: () => true,
    awaitApproval: async () => {
      if (++approvals === at) {
        if (mode === 'changed') valid = false;
        if (mode === 'denied') return 'deny';
        if (mode === 'cancelled') router.cancel();
      }
      return 'approve';
    },
    didWorkflow: assert.fail,
  };
  const router = createRouter(opts);
  return { router, writes, opts };
}
test('150 workflow interruption cases stop on first uncertain, missing, stale, cancelled or denied step', async () => {
  let checked = 0;
  for (const app of workflows.browsers) {
    const good = driver(app);
    const result = await good.router.run({ prompt: phrase });
    assert.equal(result.localOnly, true);
    assert.equal(result.iterations, 6);
    assert.equal(good.writes.length, 6);
    assert.equal(good.writes.at(-1).text, 'Blue Ridge');
    for (const mode of ['uncertain', 'changed', 'denied', 'cancelled', 'error']) {
      for (let step = 1; step <= 6; step++) {
        const { router, writes } = driver(app, mode, step);
        const run = router.run({ prompt: phrase });
        if (mode === 'uncertain') {
          const response = await run;
          assert.ok(response.needsAttention && response.localOnly);
        } else await assert.rejects(run, /Window changed|declined|aborted|cancelled|Control missing/i);
        assert.equal(writes.length, ['uncertain', 'error'].includes(mode) ? step : step - 1);
        assert.equal(router.isRunning(), false);
        checked++;
      }
    }
  }
  assert.equal(checked, 150);
});
test('The router requires the compiler, a pinned target, and control consent before the first step', async () => {
  const { opts, writes } = driver('Aside');
  const run = (extra, request = {}) =>
    createRouter({ ...opts, ...extra }).run({ prompt: phrase, ...request });
  await assert.rejects(run({ plan: () => [...opts.plan(phrase)] }), /Unsupported/);
  await assert.rejects(run({ bindLocal: undefined }), /verify/);
  await assert.rejects(run({ maxIterations: 5 }), /Unsupported/);
  await assert.rejects(run({}, { control: false }), /Desktop actions/);
  await assert.rejects(run({}, { screen: { viewOnly: true } }), /Desktop actions/);
  assert.equal(writes.length, 0);
});
