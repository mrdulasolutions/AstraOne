import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { createRegistry } from '../src/main/tools/registry.js';
import { createRouter } from '../src/main/agents/router.js';
import { createPermissions } from '../src/main/tools/permissions.js';
import { delegate, endpoint, sessions, configure } from '../src/main/tools/connections.js';
import { settings, createOutput } from '../src/main/speech/output.js';
import commands from '../src/shared/commands.js';

function route(primary, backup, registry = createRegistry()) {
  return createRouter({
    registry,
    permissions: createPermissions(),
    awaitApproval: async () => 'approve',
    providers: { xai: { chat: primary }, anthropic: { chat: backup } },
    getProviderApiKey: (id) => id + '-test',
  });
}
const options = {
  providerId: 'xai',
  model: 'primary',
  prompt: 'hello',
  backup: { id: 'anthropic', model: 'second' },
};
const fail = (status) => {
  throw Object.assign(Error('unavailable'), { status });
};

test('A transient failure uses only the backup credential, schema and current frame', async () => {
  let frames = 0;
  const registry = createRegistry();
  configure(registry, { rexSessions: true });
  const router = route(
    ({ apiKey, tools }) => {
      assert.equal(apiKey, 'xai-test');
      assert.equal(tools[0].function.name, 'astra_rexSessions');
      fail(429);
    },
    ({ apiKey, tools, messages, model }) => {
      assert.equal(apiKey, 'anthropic-test');
      assert.equal(tools[0].name, 'astra_rexSessions');
      assert.equal(messages.at(-1).content[1].data, 'frame');
      assert.equal(model, 'second');
      return { text: 'ok' };
    },
    registry,
  );
  const result = await router.run({
    ...options,
    screen: {
      next() {
        frames++;
        return 'frame';
      },
      signal: new AbortController().signal,
    },
  });
  assert.equal(result.usedBackup, 'anthropic');
  assert.equal(frames, 1);
});
test('Backup requires opt-in and never retries invalid keys or cancellations', async () => {
  for (const status of [400, 401, 403, 422, 503]) {
    const router = route(() => fail(status), assert.fail);
    await assert.rejects(
      router.run({ ...options, backup: status === 503 ? null : options.backup }),
      /unavailable/,
    );
  }
  const controller = new AbortController();
  const router = route(() => {
    controller.abort();
    fail(503);
  }, assert.fail);
  await assert.rejects(router.run({ ...options, signal: controller.signal }));
});
test('Backup cannot replay actions or receive tool results after an outage', async () => {
  const registry = createRegistry();
  let calls = 0,
    attempts = 0,
    backups = 0;
  registry.register({
    id: 'demo.read',
    source: 'builtin',
    description: 'Test',
    effect: 'read',
    jsonSchema: { type: 'object' },
    handler: async () => {
      calls++;
      return { text: 'private result' };
    },
  });
  const router = route(
    () => {
      if (attempts++) fail(503);
      return { toolCalls: [{ id: '1', name: 'demo_read', arguments: {} }] };
    },
    () => {
      backups++;
      return { text: 'unexpected' };
    },
    registry,
  );
  await assert.rejects(router.run(options), /unavailable/);
  assert.equal(calls, 1);
  assert.equal(backups, 0);
});

test('A2A sends only delegated text and checks response correlation', async () => {
  const signal = new AbortController().signal;
  for (const bad of [
    'http://example.com',
    'https://secret@agent.test',
    'file:///tmp',
    'https://example.com?key=123',
  ])
    assert.throws(() => endpoint(bad));
  for (const result of [
    { message: { parts: [{ text: 'OK' }] } },
    { task: { id: 'job', status: { state: 'TASK_STATE_WORKING' } } },
  ]) {
    const out = await delegate(
      'http://127.0.0.1:1234/rpc',
      'test-token',
      'review',
      signal,
      async (url, init) => {
        assert.equal(init.redirect, 'error');
        assert.equal(init.headers.authorization, 'Bearer test-token');
        assert.equal(init.headers['A2A-Version'], '1.0');
        const data = JSON.parse(init.body);
        assert.equal(data.method, 'SendMessage');
        assert.deepEqual(data.params.message.parts, [{ text: 'review' }]);
        return Response.json({ id: data.id, jsonrpc: '2.0', result });
      },
    );
    if (result.task) assert.equal(out.state, 'TASK_STATE_WORKING');
    else assert.equal(out.text, 'OK');
  }
  await assert.rejects(
    delegate('https://agent.test', '', 'review', signal, async () =>
      Response.json({ id: 'wrong', result: {} }),
    ),
    /valid A2A/,
  );
});
test('Rex and A2A tools can be removed and Rex never returns pane contents', async () => {
  assert.deepEqual(commands.plan('Switch to Rex'), { action: 'activateApp', app: 'Rex' });
  const registry = createRegistry();
  configure(registry, { rexSessions: true, agentEndpoint: 'https://agent.test' });
  assert.equal(registry.get('astra.delegate').alwaysConfirm, true);
  const out = await sessions(new AbortController().signal, async (exe, args) => {
    assert.deepEqual(args, ['ls', '--autostart=false', '--json']);
    return { stdout: JSON.stringify({ sessions: [{ session_id: 'a', label: 'b', pane: 'private' }] }) };
  });
  assert.deepEqual(out, [{ id: 'a', label: 'b' }]);
  configure(registry, {});
  assert.equal(registry.list().length, 0);
});

test('Mac voices need no key and send speech via stdin, and Stop cancels playback', async () => {
  assert.equal(settings({}).engine, 'system');
  assert.equal(settings({ apiKey_elevenlabs: 'saved' }).engine, 'elevenlabs');
  assert.equal(settings({ apiKey_elevenlabs: 'saved', replyEngine: 'system' }).engine, 'system');
  const child = new EventEmitter();
  child.stdin = new PassThrough();
  child.kill = () => child.emit('close', null);
  const output = createOutput((exe, args) => {
    assert.equal(exe, '/usr/bin/say');
    assert.deepEqual(args, ['-v', 'Ava', '-r', '180', '-f', '-']);
    return child;
  });
  const done = output.speak('Hello [[rate 200]]', settings({ systemVoice: 'Ava' }));
  assert.doesNotMatch(child.stdin.read().toString(), /\[\[/);
  output.stop();
  assert.equal((await done).ok, false);
});
