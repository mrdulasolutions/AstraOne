'use strict';
const { randomUUID } = require('node:crypto');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const rex = '/Applications/Rex.app/Contents/Helpers/Rex Server.rex/Contents/MacOS/rex';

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

// One text-only A2A 1.0 request. An accepted task may still be running remotely.
async function delegate(url, token, text, signal, request = fetch) {
  if (typeof text !== 'string' || !text.trim() || text.length > 4000)
    throw Error('Provide a short text request.');
  const id = randomUUID();
  const response = await request(endpoint(url), {
    method: 'POST',
    redirect: 'error',
    headers: {
      'content-type': 'application/json',
      'A2A-Version': '1.0',
      ...(token ? { authorization: 'Bearer ' + token } : {}),
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id,
      method: 'SendMessage',
      params: {
        message: { messageId: randomUUID(), role: 'ROLE_USER', parts: [{ text }] },
      },
    }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(45000)]),
  });
  if (!response.ok) throw Error('Agent returned HTTP ' + response.status + '. Check its address and access.');
  const envelope = await response.json();
  if (envelope?.jsonrpc !== '2.0' || envelope.id !== id || !envelope.result || envelope.error)
    throw Error('Agent did not return a valid A2A 1.0 response.');
  const { message, task } = envelope.result;
  const parts = [message, task?.status?.message, ...(task?.artifacts || [])].flatMap(
    (item) => item?.parts || [],
  );
  const reply = parts
    .map((p) => (typeof p?.text === 'string' ? p.text : ''))
    .filter(Boolean)
    .join('\n')
    .slice(0, 12000);
  if (!reply && !task?.id) throw Error('Agent returned no text or task ID.');
  return { text: reply, taskId: task?.id, state: task?.status?.state };
}

async function sessions(signal, run = promisify(execFile)) {
  const { stdout } = await run(rex, ['ls', '--autostart=false', '--json'], {
    signal,
    timeout: 6000,
    maxBuffer: 256 * 1024,
  });
  return JSON.parse(stdout)
    .sessions.slice(0, 100)
    .map(({ session_id, label }) => ({ id: session_id, label }));
}

function configure(registry, prefs, decode) {
  registry.unregister('astra.rexSessions');
  registry.unregister('astra.delegate');
  if (prefs.rexSessions)
    registry.register({
      id: 'astra.rexSessions',
      source: 'builtin',
      effect: 'read',
      alwaysConfirm: true,
      description: 'List Rex terminal session names and IDs without reading pane contents or running commands.',
      jsonSchema: { type: 'object', properties: {}, additionalProperties: false },
      handler: (_, ctx) => sessions(ctx.signal),
    });
  if (prefs.agentEndpoint)
    registry.register({
      id: 'astra.delegate',
      source: 'builtin',
      effect: 'exec',
      alwaysConfirm: true,
      description:
        'Send a standalone text task to the connected A2A agent only when asked to delegate. Report a pending task as pending. Never include secrets.',
      jsonSchema: {
        type: 'object',
        properties: { text: { type: 'string', maxLength: 4000 } },
        required: ['text'],
        additionalProperties: false,
      },
      renderPreview: ({ text }) => 'Send to ' + prefs.agentEndpoint + ' — ' + text,
      handler: ({ text }, ctx) => delegate(prefs.agentEndpoint, decode(prefs.agentToken), text, ctx.signal),
    });
}
module.exports = { configure, endpoint, delegate, rex, sessions };
