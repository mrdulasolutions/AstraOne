'use strict';
const { endpoint, call, message, summarize } = require('../a2a/client');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const rex = '/Applications/Rex.app/Contents/Helpers/Rex Server.rex/Contents/MacOS/rex';

async function delegate(url, token, text, signal, request) {
  return summarize(
    await call({ url, token, signal, method: 'SendMessage', params: { message: message(text) }, request }),
  );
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

function configure(registry, prefs, decode, a2a) {
  registry.unregister('astra.agentTask');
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
        'Send a new text task to the connected A2A agent only when asked to delegate. Use followUp for the last conversation. Report pending as pending. Never include secrets.',
      jsonSchema: {
        type: 'object',
        properties: {
          text: { type: 'string', maxLength: 4000 },
          followUp: { type: 'boolean' },
          stream: { type: 'boolean', description: 'Use only for a streaming-capable agent.' },
        },
        required: ['text'],
        additionalProperties: false,
      },
      renderPreview: ({ text, followUp }) =>
        (followUp ? 'Continue with ' : 'Send to ') + prefs.agentEndpoint + ' — ' + text,
      handler: ({ text, followUp, stream }, ctx) =>
        a2a
          ? a2a.outbound(
              { action: followUp === true ? 'follow' : 'send', text, stream: stream === true },
              ctx.signal,
            )
          : delegate(prefs.agentEndpoint, decode(prefs.agentToken), text, ctx.signal),
    });
  if (prefs.agentEndpoint && a2a)
    registry.register({
      id: 'astra.agentTask',
      source: 'builtin',
      effect: 'exec',
      alwaysConfirm: true,
      description:
        'Check or cancel the most recent remote A2A task only when the user asks. Cancellation can leave remote side effects.',
      jsonSchema: {
        type: 'object',
        properties: { action: { type: 'string', enum: ['status', 'cancel'] } },
        required: ['action'],
        additionalProperties: false,
      },
      renderPreview: ({ action }) =>
        (action === 'cancel' ? 'Cancel the latest task at ' : 'Check the latest task at ') +
        prefs.agentEndpoint,
      handler: ({ action }, ctx) => {
        if (!['status', 'cancel'].includes(action)) throw Error('Choose status or cancel.');
        return a2a.outbound({ action }, ctx.signal);
      },
    });
}
module.exports = { configure, endpoint, delegate, rex, sessions };
