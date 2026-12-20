'use strict';

const { buildOpenAIMessages, parseOpenAIResponse } = require('./openrouter');
const { providerError } = require('./connection');
const catalog = {
  openrouter: { name: 'OpenRouter', model: 'openrouter/free' },
  openai: { name: 'OpenAI', model: 'gpt-4.1' },
  anthropic: { name: 'Anthropic', model: 'claude-sonnet-4-5' },
  gemini: {
    name: 'Gemini',
    model: 'gemini-2.5-flash',
    base: 'https://generativelanguage.googleapis.com/v1beta/openai',
  },
  cerebras: {
    name: 'Cerebras',
    base: 'https://api.cerebras.ai/v1',
    model: 'qwen-3.8-27b',
    modelIds: ['qwen-3.8-27b', 'inkling-2-small', 'gpt-oss-120b'],
  },
  xai: { name: 'Grok', model: 'grok-4.7', base: 'https://api.x.ai/v1' },
  ollama: { name: 'Ollama', model: 'qwen3-vl:8b', base: 'http://127.0.0.1:11434/v1', local: true },
  lmstudio: { name: 'LM Studio', model: '', base: 'http://127.0.0.1:1234/v1', local: true },
  codex: { name: 'Codex CLI', model: 'default', cli: true },
  claude: { name: 'Claude Code', model: 'default', cli: true },
};

function compatible(id, request = fetch) {
  const spec = catalog[id];
  if (!spec?.base) throw new Error('Unknown endpoint');
  return {
    requiresKey: !spec.local,
    supportsImages: (model) => id !== 'cerebras' || model !== 'gpt-oss-120b',
    async chat({ apiKey, model, messages, tools, signal }) {
      const headers = { 'content-type': 'application/json' };
      if (!spec.local) headers.authorization = 'Bearer ' + apiKey;
      const body = { model, messages: buildOpenAIMessages(messages, id) };
      if (id === 'cerebras') {
        // Cerebras accepts a single leading system turn. Keep the desktop
        // policy and Bypass instructions together, separate from user input.
        while (body.messages[0]?.role === 'system' && body.messages[1]?.role === 'system') {
          body.messages[0].content += '\n\n' + body.messages[1].content;
          body.messages.splice(1, 1);
        }
      }
      if (id === 'cerebras' && model === 'gpt-oss-120b') {
        for (const message of body.messages) {
          if (!Array.isArray(message.content)) continue;
          const texts = message.content.filter((part) => part.type === 'text').map((part) => part.text);
          message.content = [
            ...texts,
            'No pixels are attached. Use named controls only. Never infer coordinates.',
          ].join('\n');
        }
      }
      if (tools?.length) body.tools = tools;
      const res = await request(spec.base + '/chat/completions', {
        method: 'POST',
        headers,
        signal,
        redirect: 'error',
        body: JSON.stringify(body),
      }).catch((err) => {
        if (spec.local && !signal?.aborted)
          throw new Error('Start ' + spec.name + ' at ' + spec.base + ' and load a model.');
        throw err;
      });
      if (!res.ok) throw providerError(spec.name, res.status, await res.text());
      const reply = parseOpenAIResponse(await res.json());
      // Inkling expects the original assistant turn, including its tool calls,
      // on continuation. This stays in the current run, outside chat history.
      if (id === 'cerebras' && reply.toolCalls.length)
        reply.continuation = { provider: id, message: reply.raw.choices[0].message };
      return reply;
    },
  };
}

async function localModels(id, request = fetch) {
  if (!catalog[id]?.local) throw new Error('Select a local provider.');
  const res = await request(catalog[id].base + '/models', {
    redirect: 'error',
    signal: AbortSignal.timeout(3500),
  });
  if (!res.ok) throw new Error('Could not read the model list.');
  return (await res.json()).data.map((m) => m.id).filter(Boolean);
}

module.exports = { catalog, compatible, localModels };
