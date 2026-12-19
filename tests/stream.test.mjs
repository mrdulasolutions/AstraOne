import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createScreen } from '../src/main/screen.js';
import { createRouter } from '../src/main/agents/router.js';
import { createRegistry } from '../src/main/tools/registry.js';
import { checkConnection, providerError } from '../src/main/providers/connection.js';
import { compatible } from '../src/main/providers/catalog.js';
const bytes = (n) => Uint8Array.of(255, 216, n, 255, 217).buffer;

test('Live frames are consumed only by active requests, ending the stream cancels pending reads', async () => {
  const feed = createScreen('one', 'xai', 1);
  feed.push(bytes(1));
  const next = feed.next();
  feed.push(new ArrayBuffer(5));
  feed.push(bytes(2));
  assert.equal(await next, Buffer.from(bytes(2)).toString('base64'));
  const pending = feed.next();
  feed.stop();
  feed.push(bytes(3));
  await assert.rejects(pending, /stopped/);
  await assert.rejects(feed.next(), /stopped/);
});

test('Every model turn gets the next stream frame, including after tools, without pixel history', async () => {
  const requests = [];
  const registry = createRegistry();
  registry.register({
    id: 'test.read',
    source: 'builtin',
    effect: 'read',
    description: 'test',
    jsonSchema: { type: 'object' },
    handler: async () => ({ ok: true }),
  });
  const feed = createScreen('one', 'xai', 1);
  const grok = compatible('xai', async (url, opts) => {
    assert.equal(url, 'https://api.x.ai/v1/chat/completions');
    assert.equal(opts.headers.authorization, 'Bearer synthetic');
    requests.push(JSON.parse(opts.body));
    const message =
      requests.length === 1
        ? { tool_calls: [{ id: 'abc', function: { name: 'test_read', arguments: '{}' } }] }
        : { content: 'done' };
    return Response.json({ choices: [{ message }] });
  });
  const router = createRouter({
    registry,
    permissions: { evaluate: () => 'auto' },
    providers: { xai: grok },
    getProviderApiKey: () => 'synthetic',
    awaitApproval: async () => 'deny',
  });
  const result = router.run({ providerId: 'xai', prompt: 'Test', model: 'grok-4.7', screen: feed });
  feed.push(bytes(1));
  await new Promise((resolve) => setImmediate(resolve));
  feed.push(bytes(2));
  assert.equal((await result).text, 'done');
  assert.equal(requests.length, 2);
  for (const [i, request] of requests.entries()) {
    const images = request.messages
      .flatMap((m) => (Array.isArray(m.content) ? m.content : []))
      .filter((v) => v.type === 'image_url');
    assert.deepEqual(
      images.map((m) => m.image_url.url),
      ['data:image/jpeg;base64,' + Buffer.from(bytes(i + 1)).toString('base64')],
    );
  }
  assert.equal(requests[1].messages.at(-2).role, 'tool');
  feed.stop();
});

test('Provider checks use the correct service headers without sending a chat', async () => {
  for (const [id, host, header] of [
    ['xai', 'api.x.ai', 'authorization'],
    ['openrouter', 'openrouter.ai', 'authorization'],
    ['gemini', 'generativelanguage.googleapis.com', 'x-goog-api-key'],
    ['openai', 'api.openai.com', 'authorization'],
    ['anthropic', 'api.anthropic.com', 'x-api-key'],
  ]) {
    const models = await checkConnection(id, id, 'synthetic', async (url, opts) => {
      assert.equal(new URL(url).host, host);
      assert.equal(opts.redirect, 'error');
      assert.equal(opts.headers[header], header === 'authorization' ? 'Bearer synthetic' : 'synthetic');
      assert.ok(!url.includes('synthetic') && !opts.body);
      return Response.json(
        id === 'openrouter'
          ? { data: { label: 'test' } }
          : id === 'gemini'
            ? { models: [{ name: 'models/test' }] }
            : { data: [{ id: 'test' }] },
      );
    });
    assert.deepEqual(models, id === 'openrouter' ? [] : ['test']);
  }
  await assert.rejects(checkConnection('ollama', 'local', 'secret'), /Unknown/);
});

test('400 responses distinguish credentials from input, never reflecting keys or bodies', async () => {
  const bad = providerError('Grok', 400, 'Incorrect API key provided xai-secret');
  assert.match(bad.message, /rejected the key/);
  assert.doesNotMatch(bad.message, /xai-secret/);
  assert.match(providerError('Grok', 400, 'invalid image').message, /screen input/);
  assert.match(providerError('Grok', 400, 'invalid tool schema').message, /tool request/);
  assert.doesNotMatch(providerError('Grok', 400, 'request failed').message, /key/);
  await assert.rejects(
    checkConnection('xai', 'Grok', 'test', async () => new Response('invalid key', { status: 401 })),
    /rejected the key/,
  );
});
