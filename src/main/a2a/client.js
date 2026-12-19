'use strict';
const { randomUUID } = require('node:crypto');

function endpoint(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw Error('Enter an A2A JSON-RPC URL.');
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !(url.protocol === 'https:' || (local && url.protocol === 'http:'))
  )
    throw Error('Use HTTPS or loopback HTTP, without credentials, query or fragment.');
  return url.href;
}

const terminal = (state) =>
  ['TASK_STATE_COMPLETED', 'TASK_STATE_CANCELED', 'TASK_STATE_FAILED', 'TASK_STATE_REJECTED'].includes(state);
const paused = (state) => ['TASK_STATE_INPUT_REQUIRED', 'TASK_STATE_AUTH_REQUIRED'].includes(state);

function unwrap(raw, id) {
  const data = JSON.parse(raw);
  if (data?.jsonrpc !== '2.0' || data.id !== id || !data.result || data.error) {
    const code = Number(data?.error?.code);
    const reason = {
      [-32001]: 'Task not found.',
      [-32002]: 'Task cannot be canceled.',
      [-32004]: 'Operation unsupported.',
      [-32009]: 'Protocol version unsupported.',
    }[code];
    throw Object.assign(Error(reason || 'Agent did not return a valid A2A 1.0 response.'), { code });
  }
  return data.result;
}

// Incremental decoding retains UTF-8 characters and SSE field lines across arbitrary packet boundaries.
async function* chunks(response) {
  const decoder = new TextDecoder();
  let bytes = 0;
  for await (const chunk of response.body) {
    bytes += chunk.length;
    if (bytes > 2 * 1024 * 1024) throw Error('Agent response exceeded 2 MB.');
    yield decoder.decode(chunk, { stream: true });
  }
  yield decoder.decode();
}
async function read(response) {
  let text = '';
  for await (const chunk of chunks(response)) text += chunk;
  return text;
}

async function call({ url, token, method, params = {}, signal, onEvent, request = fetch }) {
  const id = randomUUID();
  const streaming = method === 'SendStreamingMessage' || method === 'SubscribeToTask';
  const response = await request(endpoint(url), {
    method: 'POST',
    redirect: 'error',
    headers: {
      'content-type': 'application/json',
      accept: streaming ? 'text/event-stream, application/json' : 'application/json',
      'A2A-Version': '1.0',
      ...(token ? { authorization: 'Bearer ' + token } : {}),
    },
    body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
    signal: AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(120000)]),
  });
  if (!response.ok) throw Error('Agent returned HTTP ' + response.status + '. Check its address and access.');
  if (!streaming || !response.headers.get('content-type')?.includes('text/event-stream')) {
    const result = unwrap(await read(response), id);
    onEvent?.(result);
    return result;
  }
  let pending = '',
    latest,
    count = 0;
  for await (const chunk of chunks(response)) {
    pending += chunk;
    const events = pending.split(/\r?\n\r?\n/);
    pending = events.pop();
    for (const event of events) {
      const data = event
        .split(/\r?\n/)
        .filter((l) => l.startsWith('data:'))
        .map((l) => l.slice(5).trimStart())
        .join('\n');
      if (!data) continue;
      if (++count > 4096) throw Error('A2A stream exceeded 4096 events.');
      latest = unwrap(data, id);
      onEvent?.(latest);
      const state = latest.statusUpdate?.status?.state || latest.task?.status?.state;
      if (latest.message || terminal(state) || paused(state)) return latest;
    }
  }
  if (!latest || pending.trim()) throw Error('Agent stream ended without a complete event.');
  return latest;
}

function message(text, { taskId, contextId } = {}) {
  if (typeof text !== 'string' || !text.trim() || text.length > 4000)
    throw Error('Provide a text request of up to 4000 characters.');
  return { messageId: randomUUID(), role: 'ROLE_USER', parts: [{ text }], taskId, contextId };
}
const textOf = (item) =>
  (item?.parts || [])
    .map((p) => (typeof p?.text === 'string' ? p.text : ''))
    .join('')
    .slice(0, 12000);
function summarize({ message, task }) {
  const text = [message, ...(task?.artifacts || []), task?.status?.message]
    .map(textOf)
    .filter(Boolean)
    .join('\n')
    .slice(0, 12000);
  if (task && (typeof task.id !== 'string' || !task.id || typeof task.status?.state !== 'string'))
    throw Error('Invalid A2A task.');
  if (!text && !task?.id) throw Error('Agent returned no text or task ID.');
  return {
    text,
    taskId: task?.id,
    state: task?.status?.state,
    contextId: task?.contextId || message?.contextId,
  };
}
async function discover(url, signal, request = fetch) {
  const origin = new URL(endpoint(url)).origin;
  const response = await request(origin + '/.well-known/agent-card.json', {
    redirect: 'error',
    signal: AbortSignal.any([signal, AbortSignal.timeout(6000)]),
  });
  if (!response.ok) throw Error('No public agent card was found. You can still use the configured endpoint.');
  const card = JSON.parse(await read(response));
  // Never transfer a bearer token to a card-supplied address.
  const match = card.supportedInterfaces?.find(
    (i) => i.protocolBinding === 'JSONRPC' && i.protocolVersion === '1.0' && endpoint(i.url) === endpoint(url),
  );
  if (!match) throw Error('The agent card does not advertise this exact A2A 1.0 JSON-RPC URL.');
  return { name: String(card.name).slice(0, 80), streaming: card.capabilities?.streaming === true };
}
module.exports = { endpoint, call, message, textOf, summarize, terminal, paused, discover };
