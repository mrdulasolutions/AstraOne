'use strict';
const http = require('node:http');
const { randomUUID, timingSafeEqual } = require('node:crypto');
const { terminal } = require('./client');

function card(url) {
  return {
    name: 'AstraOne',
    description: 'Send a text task for approval by the user of this Mac.',
    version: require('../../../package.json').version,
    supportedInterfaces: [{ url: url + '/rpc', protocolBinding: 'JSONRPC', protocolVersion: '1.0' }],
    capabilities: { streaming: true, pushNotifications: false },
    securitySchemes: { local: { httpAuthSecurityScheme: { scheme: 'Bearer' } } },
    securityRequirements: [{ schemes: { local: { list: [] } } }],
    defaultInputModes: ['text/plain'],
    defaultOutputModes: ['text/plain'],
    skills: [
      {
        id: 'answer',
        name: 'Answer a text request',
        description: 'Answer with the selected model after local approval. No desktop tools or screen access.',
        tags: ['text'],
      },
    ],
  };
}
function fault(code, message) {
  throw Object.assign(Error(message), { rpcCode: code });
}
function valid(ok) {
  if (!ok) fault(-32602, 'Invalid parameters.');
}
function identifier(value) {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= 256;
}
function snapshot(task, n, artifacts = true) {
  valid(n === undefined || (Number.isSafeInteger(n) && n >= 0));
  const { history, artifacts: outputs, ...rest } = task;
  if (n !== 0) rest.history = history.slice(n === undefined ? 0 : -n);
  if (artifacts && outputs) rest.artifacts = outputs;
  return rest;
}

function createServer({ token, run, onChange = () => {} }) {
  if (typeof token !== 'string' || token.length < 32 || typeof run !== 'function')
    throw Error('Missing A2A credential or handler.');
  const auth = Buffer.from('Bearer ' + token);
  let url, server;
  const records = new Map();
  function get(id) {
    valid(identifier(id));
    const record = records.get(id);
    if (!record) fault(-32001, 'Task not found.');
    return record;
  }
  function update(record, state) {
    const { task, subscribers } = record;
    task.status = { state: 'TASK_STATE_' + state, timestamp: new Date().toISOString() };
    for (const stream of subscribers)
      stream({ statusUpdate: { taskId: task.id, contextId: task.contextId, status: task.status } });
    if (terminal(task.status.state)) {
      subscribers.clear();
      record.done();
    }
    onChange({ taskId: task.id, state: task.status.state });
  }
  function cancel(record) {
    if (record.task.status.state === 'TASK_STATE_CANCELED') return;
    if (terminal(record.task.status.state)) fault(-32002, 'Task is already complete.');
    record.controller.abort();
    update(record, 'CANCELED');
  }
  async function processTask(record, text, history) {
    const { controller, task } = record;
    if (controller.signal.aborted) return;
    const timer = setTimeout(() => cancel(record), 120000);
    controller.signal.addEventListener('abort', () => clearTimeout(timer), { once: true });
    try {
      update(record, 'WORKING');
      const reply = await run({ text, history, signal: controller.signal, taskId: task.id });
      if (controller.signal.aborted) return;
      if (reply?.rejected) return update(record, 'REJECTED');
      if (typeof reply !== 'string' || !reply.trim()) throw Error('No text.');
      const parts = [{ text: reply.slice(0, 12000) }];
      const artifact = { artifactId: randomUUID(), parts };
      task.artifacts = [artifact];
      task.history.push({
        messageId: randomUUID(),
        role: 'ROLE_AGENT',
        taskId: task.id,
        contextId: task.contextId,
        parts,
      });
      for (const stream of record.subscribers)
        stream({ artifactUpdate: { taskId: task.id, contextId: task.contextId, artifact, lastChunk: true } });
      update(record, 'COMPLETED');
    } catch {
      if (!controller.signal.aborted) update(record, 'FAILED');
    } finally {
      clearTimeout(timer);
    }
  }
  function submit({ message: m, configuration: config = {} }) {
    valid(
      config &&
        typeof config === 'object' &&
        !Array.isArray(config) &&
        identifier(m?.messageId) &&
        m.role === 'ROLE_USER' &&
        Array.isArray(m.parts) &&
        m.parts.length > 0,
    );
    if (
      m.parts.some(
        (p) =>
          typeof p?.text !== 'string' || p.url !== undefined || p.data !== undefined || p.raw !== undefined,
      )
    )
      fault(-32005, 'Only text is supported.');
    if (config.pushNotificationConfig || config.taskPushNotificationConfig)
      fault(-32003, 'Push notifications are not supported.');
    valid(config.returnImmediately === undefined || typeof config.returnImmediately === 'boolean');
    valid(config.acceptedOutputModes === undefined || Array.isArray(config.acceptedOutputModes));
    if (config.acceptedOutputModes?.length && !config.acceptedOutputModes.includes('text/plain'))
      fault(-32005, 'Only text is supported.');
    valid(
      config.historyLength === undefined ||
        (Number.isSafeInteger(config.historyLength) && config.historyLength >= 0),
    );
    const text = m.parts.map((p) => p.text).join('\n');
    valid(text.trim() && text.length <= 4000 && (m.contextId === undefined || identifier(m.contextId)));
    for (const rec of records.values()) {
      const original = rec.task.history[0];
      if (original.messageId === m.messageId) {
        valid(original.parts[0].text === text && (!m.contextId || m.contextId === original.contextId));
        return rec;
      }
    }
    if (m.taskId !== undefined) {
      valid(identifier(m.taskId));
      get(m.taskId);
      fault(-32004, 'Use a new task with the same contextId for follow-up.');
    }
    if ([...records.values()].some((r) => !terminal(r.task.status.state)))
      fault(-32004, 'A request is already in progress.');
    const contextId = m.contextId || randomUUID();
    const history = [...records.values()]
      .filter((r) => r.task.contextId === contextId && r.task.status.state === 'TASK_STATE_COMPLETED')
      .slice(-4)
      .flatMap((r) => r.task.history)
      .map((msg) => ({
        role: msg.role === 'ROLE_AGENT' ? 'assistant' : 'user',
        content: msg.parts[0].text.slice(0, 4000),
      }));
    const id = randomUUID();
    const task = {
      id,
      contextId,
      history: [{ role: 'ROLE_USER', messageId: m.messageId, contextId, taskId: id, parts: [{ text }] }],
    };
    const record = { task, controller: new AbortController(), subscribers: new Set() };
    record.wait = new Promise((done) => {
      record.done = done;
    });
    if (records.size >= 64) records.delete(records.keys().next().value);
    records.set(id, record);
    update(record, 'SUBMITTED');
    setImmediate(() => processTask(record, text, history));
    return record;
  }
  function list(params) {
    const {
      contextId,
      status,
      pageSize = 50,
      pageToken = '',
      statusTimestampAfter,
      includeArtifacts = false,
      historyLength,
    } = params;
    valid(typeof pageToken === 'string' && /^\d*$/.test(pageToken) && typeof includeArtifacts === 'boolean');
    valid(statusTimestampAfter === undefined || Number.isFinite(Date.parse(statusTimestampAfter)));
    const offset = pageToken ? Number(pageToken) : 0;
    valid(
      Number.isInteger(pageSize) && pageSize > 0 && pageSize <= 100 && Number.isInteger(offset) && offset >= 0,
    );
    const all = [...records.values()]
      .reverse()
      .map((r) => r.task)
      .filter(
        (t) =>
          (!contextId || t.contextId === contextId) &&
          (!status || t.status.state === status) &&
          (!statusTimestampAfter || Date.parse(t.status.timestamp) > Date.parse(statusTimestampAfter)),
      );
    const end = offset + pageSize;
    return {
      tasks: all.slice(offset, end).map((t) => snapshot(t, historyLength, includeArtifacts)),
      pageSize,
      totalSize: all.length,
      nextPageToken: end < all.length ? String(end) : '',
    };
  }
  async function handle(req, res) {
    let id = null;
    const envelope = (result) => ({ jsonrpc: '2.0', id, result });
    const reply = (status, obj) => {
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify(obj));
    };
    if (!server || !url || req.headers.host !== new URL(url).host || req.headers.origin)
      return reply(403, { error: 'Local clients only.' });
    if (req.method === 'GET' && req.url === '/.well-known/agent-card.json') return reply(200, card(url));
    if (req.method !== 'POST' || req.url !== '/rpc') return reply(404, { error: 'Not found.' });
    const provided = Buffer.from(req.headers.authorization || '');
    if (provided.length !== auth.length || !timingSafeEqual(provided, auth)) {
      res.setHeader('www-authenticate', 'Bearer');
      return reply(401, { error: 'Unauthorized.' });
    }
    if ((req.headers['content-type'] || '').split(';')[0].trim().toLowerCase() !== 'application/json')
      return reply(415, { error: 'JSON required.' });
    try {
      let bytes = 0;
      const parts = [];
      for await (const part of req) {
        bytes += part.length;
        if (bytes > 65536) return reply(413, { error: 'Request too large.' });
        parts.push(part);
      }
      if (!server || res.destroyed) return;
      let input;
      try {
        input = JSON.parse(Buffer.concat(parts).toString());
      } catch {
        fault(-32700, 'Parse error.');
      }
      if (
        input?.jsonrpc !== '2.0' ||
        !['number', 'string'].includes(typeof input.id) ||
        typeof input.method !== 'string'
      )
        fault(-32600, 'Invalid request.');
      id = input.id;
      if (req.headers['a2a-version'] && req.headers['a2a-version'] !== '1.0')
        fault(-32009, 'A2A 1.0 required.');
      const { method, params = {} } = input;
      valid(params && typeof params === 'object' && !Array.isArray(params));
      if (method === 'ListTasks') return reply(200, envelope(list(params)));
      if (method === 'GetTask')
        return reply(200, envelope(snapshot(get(params.id).task, params.historyLength)));
      if (method === 'CancelTask') {
        const record = get(params.id);
        cancel(record);
        return reply(200, envelope(record.task));
      }
      if (!['SendMessage', 'SendStreamingMessage', 'SubscribeToTask'].includes(method))
        fault(-32601, 'Method not found.');
      const record = method === 'SubscribeToTask' ? get(params.id) : submit(params);
      const n = method === 'SubscribeToTask' ? undefined : params.configuration?.historyLength;
      if (method === 'SendMessage') {
        if (params.configuration?.returnImmediately !== true) await record.wait;
        return reply(200, envelope({ task: snapshot(record.task, n) }));
      }
      if (terminal(record.task.status.state)) fault(-32004, 'Task already complete.');
      if (record.subscribers.size >= 8) fault(-32004, 'Too many subscribers.');
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
      const send = (event) => {
        res.write('data: ' + JSON.stringify(envelope(event)) + '\n\n');
        if (terminal(event.statusUpdate?.status?.state)) res.end();
      };
      send({ task: snapshot(record.task, n) });
      record.subscribers.add(send);
      res.once('close', () => record.subscribers.delete(send));
    } catch (error) {
      if (!res.headersSent && !res.destroyed)
        reply(200, {
          jsonrpc: '2.0',
          id,
          error: { code: error.rpcCode || -32603, message: error.rpcCode ? error.message : 'Request failed.' },
        });
      else res.end();
    }
  }
  async function start(port = 4318) {
    if (server) throw Error('Already running.');
    url = null;
    const active = (server = http.createServer({ requestTimeout: 15000, headersTimeout: 10000 }, handle));
    server.maxConnections = 24;
    await new Promise((resolve, reject) => {
      active.once('error', reject);
      active.once('close', () => reject(Error('Stopped during startup.')));
      active.listen(port, '127.0.0.1', resolve);
    });
    if (server !== active) {
      active.close();
      throw Error('Stopped during startup.');
    }
    url = 'http://127.0.0.1:' + active.address().port;
    return url;
  }
  async function stop() {
    for (const record of records.values()) if (!terminal(record.task.status.state)) cancel(record);
    records.clear();
    const active = server;
    server = null;
    if (active)
      await new Promise((resolve) => {
        active.close(resolve);
        active.closeAllConnections();
      });
  }
  return { start, stop, cancel: (id) => cancel(get(id)) };
}
module.exports = { createServer };
