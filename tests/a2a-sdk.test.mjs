// Exercise both sides over actual HTTP using an independent implementation.
// Each peer binds an ephemeral loopback port. No user agent, API key or live data is needed.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import express from 'express';
import {
  AgentCard,
  Message,
  SendMessageRequest,
  TaskState,
  Task,
  TaskStatusUpdateEvent,
  TaskArtifactUpdateEvent,
} from '@a2a-js/sdk';
import { ClientFactory, JsonRpcTransportFactory } from '@a2a-js/sdk/client';
import { AgentEvent, DefaultRequestHandler, InMemoryTaskStore } from '@a2a-js/sdk/server';
import { jsonRpcHandler, UserBuilder } from '@a2a-js/sdk/server/express';
import { createBridge } from '../src/main/a2a/index.js';
import { createServer } from '../src/main/a2a/server.js';
import { call, message, discover } from '../src/main/a2a/client.js';

test(
  'SDK client discovers AstraOne, receives streamed results and reads task status',
  { timeout: 10000 },
  async (t) => {
    const token = randomUUID();
    const server = createServer({ token, run: async ({ text }) => 'Mac received ' + text });
    const url = await server.start(0);
    t.after(() => server.stop());
    const factory = new ClientFactory({
      transports: [
        new JsonRpcTransportFactory({
          fetchImpl: async (address, options) => {
            assert.equal(new URL(address).origin, url);
            const headers = new Headers(options?.headers);
            headers.set('authorization', 'Bearer ' + token);
            return fetch(address, { ...options, headers });
          },
        }),
      ],
    });
    const client = await factory.createFromUrl(url);
    const params = (text) => SendMessageRequest.fromJSON({ message: message(text) });
    const events = [];
    for await (const event of client.sendMessageStream(params('a voice task'))) {
      events.push(event.payload);
    }
    assert.equal(events[0].$case, 'task');
    const id = events[0].value.id;
    assert.equal(
      events.find((p) => p.$case === 'artifactUpdate').value.artifact.parts[0].content.value,
      'Mac received a voice task',
    );
    assert.equal(events.at(-1).value.status.state, TaskState.TASK_STATE_COMPLETED);
    const task = await client.getTask({ id });
    assert.equal(task.id, id);
    const res = await client.sendMessage(params('a second task'));
    assert.equal(res.artifacts[0].parts[0].content.value, 'Mac received a second task');
  },
);

// A separate opt-in run uses a real Aside MCP tool catalog as the peer's data source.
// It never invokes browser actions or reads a page or account.
async function listAsideTools() {
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { StdioClientTransport } = await import('@modelcontextprotocol/sdk/client/stdio.js');
  const mcp = new Client({ name: 'astraone-interop', version: '1.0.0' });
  try {
    await mcp.connect(
      new StdioClientTransport({ command: 'aside', args: ['mcp', '--host', 'local'], stderr: 'ignore' }),
      { timeout: 9000 },
    );
    return (await mcp.listTools()).tools
      .map((t) => t.name)
      .sort()
      .join(', ');
  } finally {
    await mcp.close();
  }
}

test(
  'AstraOne discovers and exchanges authenticated tasks with an SDK server',
  { timeout: 24000 },
  async (t) => {
    const token = randomUUID();
    const app = express();
    const listener = app.listen(0, '127.0.0.1');
    await once(listener, 'listening');
    t.after(() => {
      listener.close();
      listener.closeAllConnections();
    });
    const url = 'http://127.0.0.1:' + listener.address().port + '/rpc';
    const card = AgentCard.fromJSON({
      name: 'Test peer',
      description: 'Local integration test',
      version: '1.0.0',
      defaultInputModes: ['text/plain'],
      defaultOutputModes: ['text/plain'],
      capabilities: { streaming: true },
      supportedInterfaces: [{ url, protocolBinding: 'JSONRPC', protocolVersion: '1.0' }],
      skills: [{ id: 'echo', name: 'Echo', description: 'Return a text reply', tags: ['text'] }],
    });
    const executor = {
      async execute({ taskId, contextId, userMessage }, bus) {
        const text = userMessage.parts[0].content.value;
        if (text === 'ping') {
          bus.publish(
            AgentEvent.message(
              Message.fromJSON({
                messageId: randomUUID(),
                contextId,
                role: 'ROLE_AGENT',
                parts: [{ text: 'pong' }],
              }),
            ),
          );
          return;
        }
        bus.publish(
          AgentEvent.task(Task.fromJSON({ id: taskId, contextId, status: { state: 'TASK_STATE_WORKING' } })),
        );
        const reply =
          text === 'List available Aside tools' && process.env.ASTRA_LIVE_ASIDE === '1'
            ? await listAsideTools()
            : 'Peer received ' + text;
        bus.publish(
          AgentEvent.artifactUpdate(
            TaskArtifactUpdateEvent.fromJSON({
              taskId,
              contextId,
              artifact: { artifactId: randomUUID(), parts: [{ text: reply }] },
              lastChunk: true,
            }),
          ),
        );
        bus.publish(
          AgentEvent.statusUpdate(
            TaskStatusUpdateEvent.fromJSON({ taskId, contextId, status: { state: 'TASK_STATE_COMPLETED' } }),
          ),
        );
      },
      async cancelTask() {
        throw Error('No long tasks');
      },
    };
    app.get('/.well-known/agent-card.json', (req, res) => {
      if (req.headers.authorization) return res.sendStatus(403);
      res.json(AgentCard.toJSON(card));
    });
    app.use(
      '/rpc',
      (req, res, next) => (req.headers.authorization === 'Bearer ' + token ? next() : res.sendStatus(401)),
      express.json(),
      jsonRpcHandler({
        requestHandler: new DefaultRequestHandler(card, new InMemoryTaskStore(), executor),
        userBuilder: UserBuilder.noAuthentication,
      }),
    );
    const signal = AbortSignal.timeout(8000);
    assert.deepEqual(await discover(url, signal), { name: 'Test peer', streaming: true });
    const answer = await call({
      url,
      token,
      signal,
      method: 'SendMessage',
      params: { message: message('ping') },
    });
    assert.equal(answer.message.parts[0].text, 'pong');
    const events = [];
    await call({
      url,
      token,
      signal,
      method: 'SendStreamingMessage',
      params: { message: message('test') },
      onEvent: (e) => events.push(e),
    });
    assert.equal(
      events.find((e) => e.artifactUpdate).artifactUpdate.artifact.parts[0].text,
      'Peer received test',
    );
    assert.equal(events.at(-1).statusUpdate.status.state, 'TASK_STATE_COMPLETED');
    const task = await call({ url, token, signal, method: 'GetTask', params: { id: events[0].task.id } });
    assert.equal(task.status.state, 'TASK_STATE_COMPLETED');

    const bridge = createBridge({
      loadPrefs: () => ({ agentEndpoint: url, agentToken: token }),
      decryptKey: (k) => k,
      emit: () => {},
    });
    t.after(() => bridge.stop());
    const peer = await bridge.outbound({ action: 'check' });
    assert.equal(peer.streaming, true);
    const initial = await bridge.outbound({ action: 'send', text: 'first request' });
    assert.equal(initial.text, 'Peer received first request');
    const follow = await bridge.outbound({ action: 'follow', text: 'another request' });
    assert.equal(follow.contextId, initial.contextId);
    assert.notEqual(follow.taskId, initial.taskId);
    assert.equal(follow.text, 'Peer received another request');
    if (process.env.ASTRA_LIVE_ASIDE === '1') {
      const live = await bridge.outbound({ action: 'send', text: 'List available Aside tools' });
      assert.equal(live.state, 'TASK_STATE_COMPLETED');
      assert.match(live.text, /browser_profiles/);
      t.diagnostic('Live Aside tool discovery via A2A and MCP: ' + live.text);
    }
  },
);
