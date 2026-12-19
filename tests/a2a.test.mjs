import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer } from '../src/main/a2a/server.js';
import { createBridge } from '../src/main/a2a/index.js';
import { call, message, discover } from '../src/main/a2a/client.js';
import { configure } from '../src/main/tools/connections.js';
import { createRegistry } from '../src/main/tools/registry.js';

async function fixture(t, run) {
  const token = randomUUID();
  const server = createServer({ token, run });
  const url = (await server.start(0)) + '/rpc';
  t.after(() => server.stop());
  const rpc = (method, params, onEvent) =>
    call({ url, token, method, params, onEvent, signal: AbortSignal.timeout(3000) });
  return { token, url, rpc };
}

function bridge(t, { prefs = {}, approve, chat, emit = () => {} } = {}) {
  const app = createBridge({
    port: 0,
    loadPrefs: () => ({ provider: 'test', ...prefs }),
    approve,
    providers: { test: { chat } },
    catalog: { test: { name: 'Example model' } },
    getModel: () => 'fake',
    getApiKey: () => 'private',
    decryptKey: (t) => t,
    emit,
  });
  t.after(() => app.stop());
  return app;
}

test('A2A requires a distinct token, rejects browser origins, unsupported media and push notifications', async (t) => {
  const { token, url, rpc } = await fixture(t, assert.fail);
  assert.equal((await fetch(url, { method: 'POST' })).status, 401);
  assert.equal(
    (
      await fetch(url, {
        method: 'POST',
        headers: { authorization: 'Bearer ' + token, origin: 'https://example.com' },
      })
    ).status,
    403,
  );
  await assert.rejects(
    rpc('SendMessage', { message: message('question'), configuration: { taskPushNotificationConfig: {} } }),
    { code: -32003 },
  );
  await assert.rejects(
    rpc('SendMessage', { message: { ...message('x'), parts: [{ url: 'file:///never-opened' }] } }),
    { code: -32005 },
  );
  await assert.rejects(rpc('SendMessage', { message: message('x'), configuration: { historyLength: -1 } }), {
    code: -32602,
  });
});

test('A2A deduplicates requests, isolates contexts and paginates recent tasks', async (t) => {
  const histories = [];
  const { rpc } = await fixture(t, async ({ history }) => {
    histories.push(history);
    return 'received';
  });
  const first = { message: message('first') };
  const { task } = await rpc('SendMessage', first);
  assert.equal((await rpc('SendMessage', first)).task.id, task.id);
  const next = await rpc('SendMessage', {
    message: message('second', { contextId: task.contextId }),
    configuration: { historyLength: 0 },
  });
  assert.equal(next.task.history, undefined);
  await rpc('SendMessage', { message: message('third') });
  assert.deepEqual(histories, [
    [],
    [
      { role: 'user', content: 'first' },
      { role: 'assistant', content: 'received' },
    ],
    [],
  ]);
  const one = await rpc('ListTasks', { pageSize: 1, contextId: task.contextId });
  assert.equal(one.totalSize, 2);
  assert.equal(one.tasks[0].artifacts, undefined);
  const two = await rpc('ListTasks', {
    pageSize: 1,
    pageToken: one.nextPageToken,
    contextId: task.contextId,
    includeArtifacts: true,
  });
  assert.equal(two.nextPageToken, '');
  assert.equal(two.tasks[0].artifacts[0].parts[0].text, 'received');
  await assert.rejects(rpc('CancelTask', { id: task.id }), { code: -32002 });
});

test('A2A subscriptions see immediate state and cancellation interrupts the pending request', async (t) => {
  let abort;
  const { rpc } = await fixture(
    t,
    async ({ signal }) =>
      new Promise((resolve) => {
        signal.addEventListener('abort', () => {
          abort = true;
          resolve('too late');
        });
      }),
  );
  const { task } = await rpc('SendMessage', {
    message: message('wait'),
    configuration: { returnImmediately: true },
  });
  const events = [];
  let cancel;
  await rpc('SubscribeToTask', { id: task.id }, (event) => {
    events.push(event);
    if (event.task) cancel = rpc('CancelTask', { id: task.id });
  });
  assert.equal(events[0].task.id, task.id);
  assert.equal(events.at(-1).statusUpdate.status.state, 'TASK_STATE_CANCELED');
  assert.equal((await cancel).artifacts, undefined);
  assert.ok(abort);
  assert.equal((await rpc('CancelTask', { id: task.id })).status.state, 'TASK_STATE_CANCELED');
});

test('Inbound tasks never inherit local prompts, tools or grants and rotation destroys the old session', async (t) => {
  let approvals = 0,
    calls = 0;
  const instance = bridge(t, {
    prefs: { bypass: true, history: ['unrelated'] },
    approve: async (descriptor) => {
      assert.equal(descriptor.source, 'astra-server');
      return ++approvals === 1 ? 'deny' : 'approve';
    },
    chat: async ({ messages, tools }) => {
      calls++;
      assert.deepEqual(tools, []);
      assert.deepEqual(messages.slice(1), [{ role: 'user', content: 'hello' }]);
      return { text: 'approved response' };
    },
  });
  assert.equal((await instance.handle()).url, '');
  const { url } = await instance.handle({ action: 'enable' });
  const { token } = await instance.handle({ action: 'token' });
  const request = () =>
    call({ url: url + '/rpc', token, method: 'SendMessage', params: { message: message('hello') } });
  assert.equal((await request()).task.status.state, 'TASK_STATE_REJECTED');
  assert.equal(calls, 0);
  assert.equal((await request()).task.status.state, 'TASK_STATE_COMPLETED');
  assert.equal(approvals, 2);
  assert.equal(calls, 1);
  const rotated = await instance.handle({ action: 'rotate' });
  assert.equal(rotated.inbound, null);
  assert.notEqual((await instance.handle({ action: 'token' })).token, token);
  await assert.rejects(call({ url: rotated.url + '/rpc', token, method: 'ListTasks' }), /401/);
  await instance.stop();
  assert.equal((await instance.handle({ action: 'token' })).token, undefined);
});

test('Outgoing chat tool uses a verified peer and supports streaming, context follow-ups and status', async (t) => {
  const { url, token } = await fixture(t, async ({ text, history }) => text + ' ' + history.length);
  const prefs = { agentEndpoint: url, agentToken: token };
  const events = [];
  const instance = bridge(t, { prefs, emit: (_, state) => events.push(structuredClone(state)) });
  assert.equal((await instance.handle({ action: 'check' })).peer.streaming, true);
  const registry = createRegistry();
  configure(registry, prefs, (t) => t, instance);
  const ctx = { signal: AbortSignal.timeout(3000) };
  const ask = registry.get('astra.delegate');
  const first = await ask.handler({ text: 'hello' }, ctx);
  assert.equal(first.state, 'TASK_STATE_COMPLETED');
  assert.equal(first.text, 'hello 0');
  assert.equal((await ask.handler({ text: 'more', followUp: true }, ctx)).text, 'more 2');
  assert.equal((await registry.get('astra.agentTask').handler({ action: 'status' }, ctx)).text, 'more 2');
  assert.ok(events.some((e) => e.remote?.state === 'TASK_STATE_WORKING'));
  assert.ok(!JSON.stringify(events).includes(token));
  instance.disconnect();
  assert.equal((await instance.handle()).remote, null);
});

test('A2A remote cancellation is propagated when an agent run is interrupted', async (t) => {
  let aborted = false;
  const { url, token } = await fixture(
    t,
    async ({ signal }) =>
      new Promise((resolve) =>
        signal.addEventListener('abort', () => {
          aborted = true;
          resolve('discarded');
        }),
      ),
  );
  const ctrl = new AbortController();
  const instance = bridge(t, {
    prefs: { agentEndpoint: url, agentToken: token },
    emit: (_, state) => {
      if (state.remote?.state === 'TASK_STATE_WORKING') ctrl.abort();
    },
  });
  await assert.rejects(
    instance.outbound({ action: 'send', text: 'pause', stream: true }, ctrl.signal),
    /Stopped locally/,
  );
  assert.ok(aborted);
  assert.equal((await instance.handle()).remote.state, 'TASK_STATE_CANCELED');
});

test('A2A discovery never follows an untrusted agent card to a different credential destination', async () => {
  await assert.rejects(
    discover('https://trusted.test/rpc', AbortSignal.timeout(2000), async (url, init) => {
      assert.equal(url, 'https://trusted.test/.well-known/agent-card.json');
      assert.equal(init.redirect, 'error');
      assert.equal(init.headers, undefined);
      return Response.json({
        supportedInterfaces: [
          { protocolVersion: '1.0', protocolBinding: 'JSONRPC', url: 'https://elsewhere.test/rpc' },
        ],
      });
    }),
    /exact/,
  );
});

test(
  'A non-streaming handoff polls the current task without re-sending the prompt',
  { timeout: 5000 },
  async (t) => {
    let calls = 0;
    const { url, token } = await fixture(t, async () => {
      calls++;
      return 'ready';
    });
    const instance = bridge(t, { prefs: { agentEndpoint: url, agentToken: token } });
    const snapshot = await instance.handle({ action: 'send', text: 'wait for a result' });
    assert.equal(snapshot.remote.text, 'ready');
    assert.equal(snapshot.remote.state, 'TASK_STATE_COMPLETED');
    assert.equal(calls, 1);
  },
);

test(
  'Stopping a bridge cancels a pending approval and prevents a late answer',
  { timeout: 5000 },
  async (t) => {
    let asked, respond;
    const pending = new Promise((resolve) => {
      asked = resolve;
    });
    const approval = new Promise((resolve) => {
      respond = resolve;
    });
    const instance = bridge(t, {
      approve: async () => {
        asked();
        return approval;
      },
      chat: assert.fail,
    });
    const { url } = await instance.handle({ action: 'enable' });
    const { token } = await instance.handle({ action: 'token' });
    await call({
      url: url + '/rpc',
      token,
      method: 'SendMessage',
      params: { message: message('pending'), configuration: { returnImmediately: true } },
    });
    await pending;
    await instance.stop();
    respond('approve');
    assert.equal((await instance.handle()).inbound, null);
  },
);
