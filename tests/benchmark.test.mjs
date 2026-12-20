import test from 'node:test';
import assert from 'node:assert/strict';
import { runBenchmark } from '../src/main/benchmark.js';

const options = { id: 'openai', model: 'synthetic-model', apiKey: 'test-api-secret' };
const press = {
  name: 'astra_press_button',
  arguments: { label: 'Show more', context: 'Summary', webOnly: true },
};
const fill = {
  name: 'astra_fill_field',
  arguments: { label: 'Project name', text: 'Blue Ridge', webOnly: true },
};
const select = { name: 'astra_select_tab', arguments: { tab: '3' } };
function reply(...tools) {
  return { toolCalls: tools.map((tool, i) => ({ id: 'call-' + i, ...tool })) };
}
function fake(chat, overrides = {}) {
  return runBenchmark({ ...options, provider: { chat }, ...overrides });
}
function correct({ messages }) {
  const prompt = messages.find((m) => m.role === 'user').content;
  if (prompt.startsWith('Click')) return reply(press);
  if (prompt.startsWith('Fill')) return reply(fill);
  if (prompt.startsWith('Switch')) return reply(select);
  return messages.at(-1).role === 'tool_result' ? reply(fill) : reply(press);
}

test('Local commands exercise all simulated goals with no provider calls', async () => {
  const result = await runBenchmark({ id: 'local', provider: { chat: assert.fail } });
  assert.equal(result.id, 'local');
  assert.equal(result.model, 'Local commands');
  assert.equal(result.passed, 4);
  assert.equal(result.total, 4);
  assert.equal(result.calls, 0);
  assert.ok(result.elapsedMs >= 0 && result.medianMs >= 0);
  assert.ok(result.rows.every((row) => row.passed && row.ms >= 0 && !row.calls && row.detail));
});

test('Chat routes only synthetic text and desktop tools, ending on the last verified transition', async () => {
  for (const id of ['openai', 'anthropic']) {
    const sent = [];
    const result = await fake(
      (options) => {
        sent.push(structuredClone({ ...options, signal: undefined }));
        return correct(options);
      },
      { id },
    );
    assert.equal(result.passed, 4);
    assert.equal(result.calls, 5);
    assert.deepEqual(
      result.rows.map((row) => row.calls),
      [1, 1, 2, 1],
    );
    assert.equal(sent.length, 5);
    for (const { tools, messages, apiKey, model, retry } of sent) {
      assert.equal(retry, false);
      assert.equal(apiKey, options.apiKey);
      assert.equal(model, options.model);
      assert.deepEqual(tools.map((t) => (id === 'anthropic' ? t.name : t.function.name)).sort(), [
        'astra_desktop',
        'astra_fill_field',
        'astra_inspect_app',
        'astra_press_button',
        'astra_select_tab',
      ]);
      assert.ok(messages.every((m) => typeof m.content === 'string'));
      assert.doesNotMatch(JSON.stringify(messages), /test-api-secret|image_jpeg|\/Users\//);
    }
    assert.doesNotMatch(sent[2].messages.at(-1).content, /"role":"field"/);
    assert.equal(sent[3].messages.at(-1).role, 'tool_result');
    assert.match(sent[3].messages.at(-1).content, /"verified":true/);
    assert.match(sent[3].messages.at(-1).content, /"role":"field"/);
    assert.match(sent[3].messages.at(-1).content, /"context":"Reviews","expanded":false/);
  }
});

test('Text-only success, incorrect targets, stale batches and hidden fields never count as verified', async () => {
  for (const response of [
    { text: 'All done. test-private-output' },
    reply({ ...press, arguments: { ...press.arguments, context: 'Reviews' } }),
    reply({ ...press, arguments: { label: 'Show more', webOnly: true } }),
    reply({ ...fill, arguments: { ...fill.arguments, text: 'wrong' } }),
    reply({ ...fill, arguments: { ...fill.arguments, app: 'Mail' } }),
    reply({ ...select, arguments: { tab: '2' } }),
    reply({ name: 'other_tool', arguments: {} }),
    reply(press, fill),
    reply(select, press),
    reply({ name: 'astra_desktop', arguments: { action: 'key', key: 'enter' } }),
  ]) {
    const result = await fake(() => response);
    assert.equal(result.passed, 0);
    assert.equal(result.calls, 4);
    assert.doesNotMatch(JSON.stringify(result), /test-private-output/);
  }
  const outOfOrder = await fake(() => reply(fill));
  assert.deepEqual(
    outOfOrder.rows.map((row) => row.passed),
    [false, true, false, false],
  );
  const stopped = await fake(({ messages }) =>
    messages.at(-1).role === 'tool_result' ? { text: 'Completed.' } : reply(press),
  );
  assert.deepEqual(
    stopped.rows.map((row) => row.passed),
    [true, false, false, false],
  );
});

test('Read-only loops consume at most eight requests, including keyless chat models', async () => {
  let calls = 0;
  const result = await runBenchmark({
    id: 'ollama',
    model: 'simulated',
    provider: {
      requiresKey: false,
      chat: () => {
        calls++;
        return reply({ name: 'astra_inspect_app', arguments: {} });
      },
    },
  });
  assert.equal(calls, 8);
  assert.equal(result.calls, calls);
  assert.equal(result.passed, 0);
});

test('Connection failures stop requests without reflecting provider errors or keys', async () => {
  for (const status of [401, 429, 503, undefined]) {
    const result = await fake(() => {
      throw Object.assign(Error('test-sensitive-payload ' + options.apiKey), { status });
    });
    assert.equal(result.passed, 0);
    assert.equal(result.calls, 1);
    assert.equal(result.rows.length, 4);
    assert.equal(result.medianMs, result.rows[0].ms);
    assert.doesNotMatch(JSON.stringify(result), /test-api-secret|test-sensitive-payload/);
    assert.match(result.rows[1].detail, /Skipped/);
  }
  for (const id of ['codex', 'claude']) await assert.rejects(fake(assert.fail, { id }), /chat model/);
});

test('Skipped rows do not pull latency down after a provider error', async (t) => {
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const result = await fake(() => {
    now = 720;
    throw Error('offline');
  });
  assert.deepEqual(
    result.rows.map((row) => row.ms),
    [720, 0, 0, 0],
  );
  assert.equal(result.medianMs, 720);
});

test('Cancellation propagates in flight and settles even when a provider ignores its signal', async () => {
  const controller = new AbortController();
  let signal;
  const pending = fake(
    (options) => {
      signal = options.signal;
      return new Promise(() => {});
    },
    { signal: controller.signal },
  );
  assert.equal(signal.aborted, false);
  controller.abort('private reason');
  await assert.rejects(pending, { name: 'AbortError', message: 'Benchmark cancelled.' });
  assert.ok(signal.aborted);
  await assert.rejects(fake(assert.fail, { signal: controller.signal }), { name: 'AbortError' });
});

test('The 75 second deadline spans the whole benchmark and aborts the pending call', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let request;
  let calls = 0;
  const pending = fake((opts) => {
    calls++;
    if (calls === 1) {
      t.mock.timers.tick(60000);
      return correct(opts);
    }
    request = opts;
    return new Promise(() => {});
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(request.signal.aborted, false);
  t.mock.timers.tick(15000);
  const result = await pending;
  assert.ok(request.signal.aborted);
  assert.equal(result.calls, 2);
  assert.equal(result.passed, 1);
  assert.ok(result.rows.slice(1).every((row) => /time limit/.test(row.detail)));
});
