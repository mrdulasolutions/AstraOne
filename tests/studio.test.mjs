import test from 'node:test';
import assert from 'node:assert/strict';
import { createStudio } from '../src/main/studio.js';
import { changeShortcuts, readiness, reason, classify } from '../src/main/diagnostics.js';
import { createAuditLog } from '../src/main/tools/auditLog.js';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const models = {
  one: { name: 'One', local: true },
  two: { name: 'Two', local: true },
  cli: { name: 'Command', cli: true },
};
const task = { lead: 'one', review: 'two', task: 'Draft a list', modelIds: ['one', 'two'] };
function setup(overrides = {}) {
  const calls = [],
    states = [];
  const chat = async (opts) => {
    calls.push(opts);
    return { text: opts.model + ' answer' };
  };
  const studio = createStudio({
    catalog: models,
    providers: { one: { chat }, two: { chat } },
    loadPrefs: () => ({}),
    getApiKey: () => undefined,
    getModel: (_, k) => k,
    tools: () => null,
    emit: (state) => states.push(state),
    blocked: () => false,
    ...overrides,
  });
  return { calls, states, studio };
}
test('Draft and review overlap, synthesis waits for both and never exposes tools, screens or other history', async () => {
  const { studio, calls, states } = setup();
  const run = studio.start({ ...task, history: ['not shared'], screen: 'not shared', memory: 'Concise' });
  assert.equal(calls.length, 2);
  await run;
  assert.equal(states.at(-1).phase, 'done');
  assert.equal(calls.length, 3);
  for (const c of calls) {
    assert.deepEqual(c.tools, []);
    assert.equal(c.messages.length, 2);
    assert.doesNotMatch(JSON.stringify(c.messages), /not shared/);
  }
  assert.match(calls[2].messages[1].content, /two answer/);
  studio.clear();
  assert.equal(studio.choices().state.answer, '');
});
test('An opted-in registered read tool may supply a source, never a required-argument or write tool', async () => {
  const tools = [
    {
      id: 'safe',
      source: 'mcp',
      effect: 'read',
      jsonSchema: { type: 'object' },
      handler: async () => ({ content: [{ type: 'text', text: 'source words' }] }),
    },
    { id: 'write', source: 'mcp', effect: 'write', jsonSchema: { type: 'object' } },
    { id: 'args', source: 'mcp', effect: 'read', jsonSchema: { type: 'object', required: ['arg'] } },
  ];
  let approved = false;
  const records = [];
  const { studio, calls } = setup({
    approveSource: async () => approved,
    audit: (r) => records.push(r),
    tools: () => ({ list: () => tools, get: (id) => tools.find((t) => t.id === id) }),
  });
  assert.deepEqual(studio.choices().sources, ['safe']);
  await assert.rejects(studio.start({ ...task, source: 'write' }));
  await studio.start({ ...task, source: 'safe' });
  assert.equal(calls.length, 0);
  assert.equal(records[0].status, 'denied');
  approved = true;
  await studio.start({ ...task, source: 'safe' });
  assert.equal(records[1].status, 'ok');
  assert.doesNotMatch(JSON.stringify(records), /source words/);
  assert.match(calls[0].messages[1].content, /source words/);
});
test('A2A review reports partial results when peer does not finish and never resends', async () => {
  let n = 0;
  const { studio, states, calls } = setup({
    loadPrefs: () => ({ agentEndpoint: 'peer' }),
    a2a: {
      outbound: async () => {
        n++;
        return { state: 'TASK_STATE_WORKING' };
      },
    },
  });
  await studio.start({ ...task, review: 'a2a', peer: 'peer' });
  assert.equal(states.at(-1).phase, 'partial');
  assert.equal(calls.length, 1);
  assert.equal(n, 1);
});
test('Cancel prevents stale completion and later synthesis, block private and changed destinations', async () => {
  const pending = [];
  const slow = { chat: () => new Promise((resolve) => pending.push(resolve)) };
  const { studio, states } = setup({ providers: { one: slow, two: slow } });
  const result = studio.start(task);
  await assert.rejects(studio.start(task));
  studio.cancel();
  pending.forEach((resolve) => resolve({ text: 'later' }));
  await result;
  assert.equal(states.at(-1).phase, 'stopped');
  assert.equal(pending.length, 2);
  assert.doesNotMatch(JSON.stringify(states), /later/);
  await assert.rejects(studio.start({ ...task, review: 'cli' }));
  await assert.rejects(studio.start({ ...task, modelIds: ['other', 'two'] }));
  await assert.rejects(setup({ blocked: () => true }).studio.start(task));
});
test('Desktop activity uses stable statuses and never logs raw failure details', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'astra-log-'));
  try {
    const logPath = path.join(dir, 'a.log'),
      log = createAuditLog({ logPath });
    const row = log.record({
      id: 'astra.desktop',
      action: 'pressControl',
      source: 'live',
      status: 'error',
      error: 'No visible control matched secret target',
      args: { label: 'secret' },
    });
    assert.equal(row.outcome, 'failed');
    assert.equal(row.reason, 'missing');
    assert.doesNotMatch(readFileSync(logPath, 'utf8'), /secret/);
    assert.equal(classify({ status: 'ok', verified: false }), 'unverified');
    assert.equal(classify({ status: 'denied' }), 'blocked');
    assert.equal(reason('Multiple results'), 'ambiguous');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
test('Voice shortcuts reject stale edits, invalid writes and conflicting names', () => {
  const item = { app: 'Pages', phrase: 'Fresh page', command: 'Open a blank document in Pages' };
  const list = changeShortcuts([], { item });
  assert.deepEqual(list, [item]);
  assert.throws(() => changeShortcuts(list, { item }));
  assert.throws(() => changeShortcuts([], { item: { ...item, command: 'type private words' } }));
  assert.throws(() => changeShortcuts(list, { prior: { ...item, command: 'new' }, remove: true }));
  assert.deepEqual(changeShortcuts(list, { prior: item, remove: true }), []);
});
test('Readiness differentiates access grants, missing display and connection state', () => {
  const rows = readiness({
    access: { ax: true, post: false, screen: 'granted' },
    options: { scope: 'all' },
    displays: [],
    validScope: false,
    servers: [{ status: 'disconnected' }],
    model: 'Example',
    voice: 'missing',
    version: '2.0.0',
    packaged: true,
  });
  for (const label of ['Desktop control', 'Display scope', 'Reply voice', 'MCP servers'])
    assert.equal(rows.find((r) => r.label === label).ok, false);
  assert.match(rows.find((r) => r.label === 'Screen Recording').detail, /No recent frame/);
});
