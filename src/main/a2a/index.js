'use strict';
const { randomUUID, randomBytes } = require('node:crypto');
const { setTimeout: wait } = require('node:timers/promises');
const { createServer } = require('./server');
const { call, discover, message, summarize, textOf, terminal, paused } = require('./client');

// Separate from the desktop router. An inbound peer never inherits the local
// user's tools, context, frames, Bypass, model backups or CLI credentials.
function createBridge({
  loadPrefs,
  decryptKey,
  providers,
  catalog,
  getModel,
  getApiKey,
  approve,
  emit,
  port = 4318,
}) {
  let epoch = 0;
  let local = null,
    inbound = null,
    active = null,
    remote = null,
    peer = null;
  const state = () => ({ url: local?.url || '', inbound, remote, peer, busy: !!active });
  const update = () => emit('glass:a2a', state());
  async function run({ text, signal, history, taskId }) {
    const prefs = loadPrefs();
    const id = prefs.provider;
    const model = getModel(prefs, id);
    if (!catalog[id] || catalog[id].cli || !model) return { rejected: true };
    const decision = await approve(
      {
        callId: randomUUID(),
        toolId: 'astra.a2a',
        source: 'astra-server',
        effect: 'write',
        args: { taskId, text, history },
        previewText:
          'External A2A request · Send this text' +
          (history.length ? ' and prior messages in this A2A conversation' : '') +
          ' to ' +
          catalog[id].name +
          ' and share its answer with the caller? ' +
          text,
      },
      signal,
    );
    const after = loadPrefs();
    if (decision !== 'approve' || after.provider !== id || getModel(after, id) !== model)
      return { rejected: true };
    signal.throwIfAborted();
    const result = await providers[id].chat({
      apiKey: getApiKey(id),
      model,
      signal,
      tools: [],
      messages: [
        {
          role: 'system',
          content:
            'Answer this external agent’s text request. You have no device access, tools or other chat history. Do not claim to have taken actions.',
        },
        ...history,
        { role: 'user', content: text },
      ],
    });
    return result.text;
  }
  async function disable() {
    const old = local;
    local = null;
    inbound = null;
    update();
    await old?.server.stop();
  }
  async function enable() {
    if (local) return;
    const prefs = loadPrefs();
    if (!catalog[prefs.provider] || catalog[prefs.provider].cli || !getModel(prefs, prefs.provider))
      throw Error('Choose a local or hosted API model before enabling inbound A2A.');
    if (!catalog[prefs.provider].local && !getApiKey(prefs.provider))
      throw Error('Add a key in Models before enabling incoming requests.');
    const token = randomBytes(32).toString('hex');
    const service = {
      token,
      server: createServer({
        token,
        run,
        onChange: (task) => {
          if (local !== service) return;
          inbound = task;
          update();
        },
      }),
    };
    local = service;
    try {
      service.url = await service.server.start(port);
    } catch {
      if (local === service) local = null;
      throw Error('Could not open A2A on port ' + port + '. Check for another local server.');
    }
    if (local !== service) await service.server.stop();
    update();
  }
  function connection() {
    const { agentEndpoint: url, agentToken } = loadPrefs();
    if (!url) throw Error('Save a trusted agent endpoint first.');
    const token = agentToken ? decryptKey(agentToken) : '';
    if (agentToken && !token) throw Error('Reconnect with the agent token.');
    return { url, token };
  }
  function disconnect() {
    const previous = active;
    // Once polling has ended, a remote job can still be running.
    if (remote?.taskId && !terminal(remote.state) && !previous?.sending) {
      try {
        void requestCancel(connection(), remote.taskId).catch(() => {});
      } catch {}
    }
    active = remote = peer = null;
    previous?.abort();
    update();
  }
  function requestCancel(config, taskId) {
    return call({ ...config, method: 'CancelTask', params: { id: taskId }, signal: AbortSignal.timeout(6000) });
  }
  async function outbound({ action, text, stream = false }, parent) {
    if (active) throw Error('An A2A operation is in progress.');
    const config = connection();
    const controller = new AbortController();
    const signal = parent ? AbortSignal.any([controller.signal, parent]) : controller.signal;
    signal.throwIfAborted();
    const following = action === 'follow';
    const send = action === 'send' || following;
    const last = remote;
    if (!send && action !== 'check' && !last?.taskId) throw Error('No task to check.');
    if (following && !last?.contextId) throw Error('No conversation to continue.');
    if (send && last?.taskId && !terminal(last.state) && !(following && paused(last.state)))
      throw Error('Check or cancel the existing task first.');
    const outgoing = send
      ? message(text, {
          taskId: following && paused(last.state) ? last.taskId : undefined,
          contextId: following ? last.contextId : undefined,
        })
      : null;
    if (send) remote = { text: '', state: 'SENDING', taskId: outgoing.taskId, contextId: outgoing.contextId };
    controller.sending = send;
    active = controller;
    update();
    let cancellation;
    const progress = { ...remote };
    const cancel = () => {
      if (send && progress.taskId && !terminal(progress.state)) {
        cancellation = requestCancel(config, progress.taskId).catch(() => null);
      }
    };
    signal.addEventListener('abort', cancel, { once: true });
    const artifacts = new Map();
    const event = (value) => {
      if (signal.aborted || active !== controller) return;
      if (![value.message, value.task, value.statusUpdate, value.artifactUpdate].some(Boolean))
        throw Error('The agent did not return a text task or message.');
      if (value.message || value.task) {
        Object.assign(progress, summarize(value));
        if (value.message) progress.state = 'TASK_STATE_COMPLETED';
      }
      if (value.statusUpdate) {
        const { taskId, contextId, status } = value.statusUpdate;
        if (!progress.taskId || progress.taskId !== taskId || !status?.state)
          throw Error('Unexpected A2A task update.');
        Object.assign(progress, { taskId, contextId, state: status.state });
        if (!artifacts.size && status.message) progress.text = textOf(status.message);
      }
      if (value.artifactUpdate) {
        const { artifact, append, taskId } = value.artifactUpdate;
        if (!progress.taskId || progress.taskId !== taskId || !artifact?.artifactId)
          throw Error('Unexpected A2A artifact.');
        const key = artifact.artifactId;
        if (!artifacts.has(key) && artifacts.size >= 32) throw Error('Too many A2A artifacts.');
        artifacts.set(key, ((append ? artifacts.get(key) || '' : '') + textOf(artifact)).slice(0, 12000));
        progress.text = [...artifacts.values()].join('\n').slice(0, 12000);
      }
      remote = { ...progress };
      update();
    };
    try {
      if (action === 'check') {
        peer = null;
        const discovered = await discover(config.url, signal);
        signal.throwIfAborted();
        peer = discovered;
        return peer;
      }
      if (send) {
        const params = { message: outgoing, configuration: { returnImmediately: true } };
        const live = stream || peer?.streaming;
        await call({
          ...config,
          signal,
          method: live ? 'SendStreamingMessage' : 'SendMessage',
          params,
          onEvent: event,
        });
        // A non-streaming agent can return a pending task. Poll without resending.
        for (
          let n = 0;
          n < 18 && progress.taskId && !terminal(progress.state) && !paused(progress.state);
          n++
        ) {
          await wait(1000, undefined, { signal });
          const task = await call({ ...config, signal, method: 'GetTask', params: { id: progress.taskId } });
          event({ task });
        }
      } else if (action === 'subscribe') {
        await call({
          ...config,
          signal,
          method: 'SubscribeToTask',
          params: { id: last.taskId },
          onEvent: event,
        });
      } else {
        const task = await call({
          ...config,
          signal,
          method: action === 'cancel' ? 'CancelTask' : 'GetTask',
          params: { id: last.taskId },
        });
        event({ task });
      }
      signal.throwIfAborted();
      return progress;
    } catch (error) {
      if (send) {
        const result = await cancellation;
        if (active === controller)
          remote = result
            ? summarize({ task: result })
            : { ...progress, state: signal.aborted ? 'STOPPED_LOCALLY' : 'UNKNOWN' };
      }
      if (signal.aborted) throw Error('Stopped locally. Check remote status before retrying.');
      if (error instanceof SyntaxError || error instanceof TypeError)
        throw Error('Cannot read this A2A response. Verify the endpoint.');
      throw error;
    } finally {
      signal.removeEventListener('abort', cancel);
      if (active === controller) {
        active = null;
        update();
      }
    }
  }
  async function handle(change = {}) {
    try {
      switch (change.action) {
        case 'enable':
          await enable();
          break;
        case 'disable':
          epoch++;
          await disable();
          break;
        case 'rotate': {
          const rotation = ++epoch;
          await disable();
          if (rotation === epoch) await enable();
          break;
        }
        case 'token':
          return { token: local?.token };
        case 'cancelInbound':
          if (inbound) local?.server.cancel(inbound.taskId);
          break;
        case 'interrupt':
          active?.abort();
          break;
        case 'check':
        case 'send':
        case 'status':
        case 'follow':
        case 'cancel':
        case 'subscribe':
          await outbound(change);
          break;
      }
      return state();
    } catch (e) {
      return { ...state(), error: e.message };
    }
  }
  async function stop() {
    epoch++;
    disconnect();
    await disable();
  }
  return { handle, stop, disconnect, outbound };
}
module.exports = { createBridge };
