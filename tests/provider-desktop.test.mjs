import test from 'node:test';
import assert from 'node:assert/strict';
import { createRouter } from '../src/main/agents/router.js';
import { createRegistry } from '../src/main/tools/registry.js';
import { definitions, preview } from '../src/main/tools/builtins/desktop.js';
import { resolveCall, toolsFor } from '../src/main/desktopTools.js';
import commands from '../src/shared/commands.js';

const front = 'at.studio.AsideBrowser';
const request =
  'Expand Summary using its Show more button, then fill the Project name field with Blue Ridge. Leave Reviews closed.';
const call = (name, args, id = 'first') => ({ name, arguments: args, id });
const press = call('astra_press_button', { label: 'Show more', context: 'Summary' });
const fill = call('astra_fill_field', { label: 'Project name', text: 'Blue Ridge' }, 'second');
function fixture(opts = {}) {
  const registry = createRegistry(),
    log = [],
    approvals = [],
    actions = [],
    turns = [];
  const instructions = opts.steps || [];
  let reads = 0;
  for (const def of definitions)
    registry.register({
      ...def,
      alwaysConfirm: true,
      renderPreview: preview,
      handler: async (args, ctx) => {
        actions.push(args);
        return opts.handler ? opts.handler(args, ctx) : { verified: true, message: args.action + ' done' };
      },
    });
  const provider = {
    requiresKey: false,
    chat: async (data) => {
      turns.push(structuredClone({ tools: data.tools, messages: data.messages }));
      const calls = instructions.shift();
      return calls ? { toolCalls: calls } : { text: 'Done' };
    },
  };
  const router = createRouter({
    registry,
    permissions: {},
    getProviderApiKey: () => null,
    providers: { xai: provider, anthropic: provider },
    currentApp: () => front,
    bypass: () => opts.bypass ?? true,
    awaitApproval: async (d) => {
      approvals.push(d);
      return opts.answer?.(d) ?? 'approve';
    },
    plan: (t) => commands.planSequence(t, front) || commands.plan(t, front),
    checkSequenceTarget: opts.same || (() => true),
    observeForeground: async () => {
      reads++;
      return { app: 'Aside', controls: [{ label: 'Control fixture' }] };
    },
    auditLog: { record: (entry) => log.push(entry) },
  });
  const run = (changes = {}) =>
    router.run({
      prompt: 'Do the requested task',
      model: 'fake',
      providerId: 'xai',
      screen: { signal: new AbortController().signal, next: async () => 'frame' },
      ...changes,
    });
  return { registry, log, actions, run, approvals, turns, reads: () => reads };
}
test('A scoped browser workflow uses zero model calls and one policy decision per operation', async () => {
  const f = fixture({ bypass: false });
  const out = await f.run({ prompt: request, providerId: 'missing', screen: null });
  assert.equal(f.turns.length, 0);
  assert.equal(f.approvals.length, 2);
  assert.deepEqual(
    f.actions.map((a) => a.action),
    ['pressControl', 'fillField'],
  );
  assert.equal(out.iterations, 2);
  assert.equal(out.needsAttention, undefined);
  assert.deepEqual(
    f.log.map((e) => e.provider),
    ['local', 'local'],
  );
  assert.deepEqual(
    f.log.map((e) => e.model_ms),
    [0, 0],
  );
});
test('Unverified, unfocused, revoked or declined first steps never start the field edit', async () => {
  for (const params of [
    { handler: () => ({ verified: false, message: 'No confirmation' }) },
    { same: () => false },
  ]) {
    const f = fixture(params);
    const result = await f.run({ prompt: request });
    assert.equal(f.actions.length, 1);
    assert.equal(result.needsAttention, true);
  }
  const f = fixture({ bypass: false, answer: () => 'deny' });
  await assert.rejects(f.run({ prompt: request }), /declined/);
  assert.equal(f.actions.length, 0);
  for (const options of [{ control: false }, { screen: { viewOnly: true } }])
    await assert.rejects(f.run({ prompt: request, ...options }), /Guide/);
  const halted = fixture({
    handler: (_, ctx) => {
      assert.ok(ctx.signal);
      throw Error('grant revoked');
    },
  });
  await assert.rejects(halted.run({ prompt: request }), /revoked/);
  assert.equal(halted.actions.length, 1);
});
test('Provider aliases enter the canonical handler and retain the original model transcript', async () => {
  for (const providerId of ['xai', 'anthropic']) {
    const f = fixture({ steps: [[press], [fill]], bypass: false });
    await f.run({ providerId });
    const names = f.turns[0].tools.map((t) => t.function?.name ?? t.name);
    assert.ok(names.includes(press.name) && names.includes(fill.name));
    assert.deepEqual(
      f.approvals.map((d) => d.toolId),
      ['astra.desktop', 'astra.desktop'],
    );
    assert.match(f.approvals[0].previewText, /Summary.*Aside/);
    assert.equal(f.turns[1].messages.find((m) => m.toolCalls)?.toolCalls[0].name, press.name);
    assert.deepEqual(
      f.actions.map((a) => a.app),
      ['Aside', 'Aside'],
    );
    assert.deepEqual(
      f.log.map((e) => e.action),
      ['pressControl', 'fillField'],
    );
    assert.equal(f.log[0].provider, providerId);
    assert.equal(f.reads(), 0);
  }
});
test('Only direct, bypass-enabled controlled sessions can attach the foreground observation', async () => {
  const f = fixture();
  await f.run();
  assert.equal(f.reads(), 1);
  assert.match(JSON.stringify(f.turns[0].messages), /Control fixture/);
  for (const config of [
    { control: false },
    { screen: null },
    { screen: { viewOnly: true, signal: new AbortController().signal, next: async () => 'frame' } },
  ]) {
    const g = fixture();
    await g.run(config);
    assert.equal(g.reads(), 0);
    if (config.screen === null) {
      const schema = g.turns[0].tools.find((t) => t.function.name === 'astra_desktop').function.parameters;
      assert.ok(!schema.properties.action.enum.includes('click'));
    } else assert.ok(!g.turns[0].tools.some((t) => t.function.name === press.name));
  }
});
test('One malformed tool request can be corrected. No sibling input, guessed click or second correction', async () => {
  const invalid = call('astra_inspect_app', { context: 'Summary' });
  const f = fixture({ steps: [[invalid, fill], [press]] });
  await f.run();
  assert.deepEqual(
    f.actions.map((a) => a.action),
    ['pressControl'],
  );
  assert.equal(f.log[0].approver, 'validation');
  assert.equal(f.turns[1].messages.filter((m) => m.isError).length, 2);
  for (const retry of [invalid, call('astra_desktop', { action: 'click', x: 20, y: 30 })]) {
    const g = fixture({ steps: [[invalid], [retry]] });
    await assert.rejects(g.run(), /declared arguments|guessed/);
    assert.equal(g.actions.length, 0);
  }
  const h = fixture({ steps: [[invalid]] });
  assert.ok((await h.run()).needsAttention);
  const j = fixture({
    steps: [[press], [press]],
    handler: () => {
      throw Error('ambiguous');
    },
  });
  await assert.rejects(j.run(), /ambiguous/);
  assert.equal(j.turns.length, 1);
});
test('Direct and generic calls share targeting, and a rejected label cannot become a coordinate click', async () => {
  assert.deepEqual(
    resolveCall('astra_desktop', { action: 'click', label: 'Images', app: 'Google', x: 500, y: 500 }, front),
    { action: 'pressControl', label: 'Images', app: 'Aside', webOnly: true },
  );
  assert.throws(() => resolveCall('astra_press_button', { action: 'key', key: 'w', label: 'Go' }, front));
  assert.throws(() => resolveCall('astra_fill_field', { text: 'text' }, front));
  const f = fixture({ steps: [[press, fill]] });
  await f.run();
  assert.equal(f.actions.length, 1);
  const noDesktop = toolsFor([], false, true);
  assert.deepEqual(noDesktop, []);
});
