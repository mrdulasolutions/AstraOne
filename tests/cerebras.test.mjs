import test from 'node:test';
import assert from 'node:assert/strict';
import { createRouter } from '../src/main/agents/router.js';
import { createRegistry } from '../src/main/tools/registry.js';
import { definitions } from '../src/main/tools/builtins/desktop.js';
import { catalog, compatible } from '../src/main/providers/catalog.js';
import { checkConnection } from '../src/main/providers/connection.js';
import { buildOpenAIMessages } from '../src/main/providers/openrouter.js';

const providerId = 'cerebras';

test('Cerebras discovers account models using the key only in the authorization header', async () => {
  const models = await checkConnection(providerId, 'Cerebras', 'fixture', async (url, init) => {
    assert.equal(url, 'https://api.cerebras.ai/v1/models');
    assert.equal(init.redirect, 'error');
    assert.deepEqual(init.headers, { authorization: 'Bearer fixture' });
    return Response.json({ data: [{ id: 'private-model' }, { id: 'fixture' }] });
  });
  assert.deepEqual(models, ['private-model']);
  assert.equal(catalog.cerebras.model, 'qwen-3.8-27b');
  assert.ok(catalog.cerebras.modelIds.includes(catalog.cerebras.model));
});

async function simulate(model, first) {
  const requests = [],
    actions = [],
    log = [];
  const registry = createRegistry();
  for (const definition of definitions)
    registry.register({
      ...definition,
      handler: async (action) => {
        actions.push(action);
        return { verified: true, message: 'Simulated input.' };
      },
    });
  const provider = compatible(providerId, async (url, init) => {
    assert.equal(url, 'https://api.cerebras.ai/v1/chat/completions');
    assert.equal(init.headers.authorization, 'Bearer fixture');
    assert.equal(init.redirect, 'error');
    requests.push(JSON.parse(init.body));
    const message = requests.length === 1 ? first : { role: 'assistant', content: 'Finished' };
    return Response.json({ choices: [{ message }] });
  });
  const router = createRouter({
    registry,
    permissions: { evaluate: () => 'auto' },
    awaitApproval: () => 'deny',
    bypass: () => true,
    currentApp: () => 'at.studio.AsideBrowser',
    observeForeground: async () => ({ label: 'Fixture button' }),
    auditLog: { record: (e) => log.push(e) },
    providers: { cerebras: provider },
    getProviderApiKey: () => 'fixture',
  });
  const output = await router.run({
    prompt: 'Click the fixture button',
    providerId,
    model,
    screen: { signal: new AbortController().signal, next: async () => 'SYNTHETIC_FRAME' },
  });
  return { requests, actions, output, log };
}
const call = (name, args) => ({
  role: 'assistant',
  content: null,
  reasoning: 'fixture-continuation',
  tool_calls: [{ type: 'function', id: 'one', function: { name, arguments: JSON.stringify(args) } }],
});

test('Inkling receives the original tool turn on follow-up without exposing it in output or audit', async () => {
  const first = call('astra_press_button', { label: 'Fixture button', webOnly: true });
  const { requests, actions, output, log } = await simulate('inkling-2-small', first);
  assert.equal(actions.length, 1);
  assert.equal(requests.length, 2);
  for (const request of requests) {
    assert.equal(request.messages.filter((m) => m.role === 'system').length, 1);
    assert.match(request.messages[0].content, /desktop AI assistant/);
    assert.match(request.messages[0].content, /Full Bypass is active/);
    assert.doesNotMatch(request.messages[0].content, /Fixture button/);
  }
  assert.match(JSON.stringify(requests[0]), /data:image\/jpeg;base64,SYNTHETIC_FRAME/);
  assert.deepEqual(
    requests[1].messages.find((m) => m.role === 'assistant'),
    first,
  );
  assert.equal(requests[1].messages.find((m) => m.role === 'tool').tool_call_id, 'one');
  assert.doesNotMatch(JSON.stringify({ output, log }), /fixture-continuation/);
  const ordinary = buildOpenAIMessages([
    { role: 'assistant', content: 'ok', continuation: { provider: providerId, message: first } },
  ]);
  assert.deepEqual(ordinary, [{ role: 'assistant', content: 'ok' }]);
});

test('Cerebras text model keeps accessible labels and rejects pixel actions even with a feed', async () => {
  const { requests, actions } = await simulate(
    'gpt-oss-120b',
    call('astra_desktop', { action: 'click', x: 100, y: 100 }),
  );
  assert.equal(actions.length, 0);
  assert.doesNotMatch(JSON.stringify(requests), /SYNTHETIC_FRAME|image_url/);
  assert.match(JSON.stringify(requests), /Fixture button/);
  const tools = requests[0].tools.map((t) => t.function);
  assert.ok(!tools.some((t) => t.name === 'astra_annotate'));
  assert.ok(
    !tools.find((t) => t.name === 'astra_desktop').parameters.properties.action.enum.includes('click'),
  );
});
