'use strict';

async function updateConnections(change) {
  const state = await api.connections(change);
  if (state.error) return setReply(state.error);
  $('toggleRex').disabled = !state.installed && !state.rex;
  $('toggleRex').textContent = state.rex ? 'Disconnect' : state.installed ? 'Connect' : 'Not installed';
  $('toggleRex').setAttribute('aria-pressed', String(state.rex));
  $('agentEndpoint').value = state.url;
  $('agentEndpoint').disabled = !!state.url;
  $('connectAgent').hidden = !!state.url;
  $('agentToken').parentElement.hidden = !!state.url;
  $('removeAgent').hidden = !state.url;
  $('agentToken').value = '';
  $('a2aOutgoing').hidden = !state.url;
  if (change?.type === 'agent') $('a2aInput').value = '';
  renderA2A(await api.a2a());
  if (change) setReply('Connections updated. Try a request from the menu bar.');
}
function wireConnections() {
  wireA2A();
  $('toggleRex').onclick = () =>
    updateConnections({ type: 'rex', on: $('toggleRex').getAttribute('aria-pressed') !== 'true' });
  $('connectAgent').onclick = () => {
    const url = $('agentEndpoint').value.trim();
    if (!url) return setReply('Enter an agent endpoint first.');
    void updateConnections({ type: 'agent', url, token: $('agentToken').value.trim() });
  };
  $('removeAgent').onclick = () => updateConnections({ type: 'agent', url: '' });
  $('codexModel').onclick = () => {
    selectPage('models');
    configureProvider('codex');
    setReply('Sign in to the Codex CLI, then choose Use model.');
  };
  $('codexTools').onclick = () => selectPage('agents');
  $('copyCodex').onclick = async () => {
    const port = Number($('copyCodex').dataset.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) return;
    try {
      await navigator.clipboard.writeText(
        'codex mcp add astraone --url http://127.0.0.1:' + port + '/ --bearer-token-env-var ASTRAONE_TOKEN',
      );
      setReply('Setup command copied. Set ASTRAONE_TOKEN separately.');
    } catch {
      setReply('Copy failed. Use the Codex configuration below.');
    }
  };
  $('addAside').onclick = async () => {
    const id = 'aside';
    const button = $('addAside');
    button.disabled = true;
    try {
      const added = await api.addMcpServer({
        id,
        type: 'stdio',
        command: 'aside',
        args: ['mcp', '--host', 'local'],
      });
      if (!added.ok) return setReply(added.error);
      setReply('Discovering Aside tools…');
      const result = await api.connectMcpServer(id);
      setReply(
        result.ok
          ? 'Aside connected. Register only the browser tools you want below.'
          : 'Check that Aside and its CLI are installed, then reconnect below.',
      );
    } finally {
      button.disabled = false;
      await loadMcpServers();
    }
  };
}

function taskLabel(state) {
  return String(state || '')
    .replace(/^TASK_STATE_/, '')
    .replaceAll('_', ' ')
    .toLowerCase();
}
function renderA2A({ url, inbound, remote, peer, busy, error }) {
  const ended = (state) => ['completed', 'failed', 'rejected', 'canceled'].includes(taskLabel(state));
  const pending = remote?.taskId && !ended(remote.state);
  const follow =
    remote?.contextId && (!pending || ['input required', 'auth required'].includes(taskLabel(remote.state)));
  $('a2aEnable').textContent = url ? 'Turn off' : 'Enable';
  $('a2aEnable').setAttribute('aria-pressed', String(!!url));
  $('a2aAddress').hidden = !url;
  $('a2aURL').textContent = url ? url + '/rpc' : '';
  $('a2aInbound').textContent = inbound ? 'Latest request · ' + taskLabel(inbound.state) : 'Ready for requests';
  $('a2aDecline').hidden = !inbound || ended(inbound.state);
  $('a2aPeer').textContent = peer
    ? peer.name + (peer.streaming ? ' · Streaming' : ' · Polling')
    : 'Public card not checked';
  $('a2aCheck').disabled = busy;
  $('a2aSend').disabled = !!(busy || pending);
  $('a2aFollow').hidden = !follow;
  $('a2aFollow').disabled = busy;
  $('a2aStatus').hidden = !remote?.taskId || busy;
  $('a2aWatch').hidden = !pending || !peer?.streaming || busy;
  $('a2aCancel').hidden = !pending && !busy;
  $('a2aCancel').textContent = busy ? 'Stop' : 'Cancel task';
  $('a2aProgress').textContent = remote
    ? 'Latest task · ' + taskLabel(remote.state)
    : busy
      ? 'Checking agent…'
      : '';
  $('a2aReply').hidden = !remote?.text;
  $('a2aReply').value = remote?.text || '';
  if (error) setReply(error);
}
function wireA2A() {
  $('a2aControls').innerHTML = `
    <div id="a2aOutgoing" hidden>
      <div class="setting"><span id="a2aPeer"></span><button id="a2aCheck">Check agent card</button></div>
      <label>Send directly to this agent<textarea rows="3" id="a2aInput" maxlength="4000" placeholder="A task or follow-up, without your screen or chat history"></textarea></label>
      <div class="row">
        <button class="primary" id="a2aSend">Send new task</button>
        <button id="a2aFollow" hidden>Follow up</button>
        <button id="a2aStatus" hidden>Refresh</button>
        <button id="a2aWatch" hidden>Watch live</button>
        <button id="a2aCancel" hidden>Cancel task</button>
      </div>
      <p role="status" id="a2aProgress"></p>
      <textarea rows="4" readonly hidden aria-label="Agent answer" id="a2aReply"></textarea>
    </div>
    <div class="group">
      <div class="setting">
        <span>Accept requests on this Mac<em>Allow a local agent to send text to the selected API or local model. Approve every request. No desktop tools or screen access.</em></span>
        <button id="a2aEnable">Enable</button>
      </div>
      <div id="a2aAddress" hidden>
        <div class="setting"><span id="a2aURL"></span>
          <button id="a2aCopyToken">Copy token</button>
          <button id="a2aRotate">Rotate</button>
        </div>
        <p>Use one trusted client per session. Anyone with this token can read the session’s A2A tasks. Stop or rotate to clear them and revoke access.</p>
        <div class="setting"><span id="a2aInbound"></span><button id="a2aDecline" hidden>Cancel</button></div>
      </div>
    </div>`;
  let state = {};
  api.onA2A((next) => {
    state = next;
    renderA2A(next);
    if (next.busy && job && next.remote && !pendingApproval) setReply('A2A · ' + taskLabel(next.remote.state));
  });
  async function invoke(action) {
    const send = ['send', 'follow'].includes(action);
    const text = send ? $('a2aInput').value.trim() : '';
    if (send && !text) return setReply('Enter a text task first.');
    setReply('');
    const next = await api.a2a({ action, text });
    if (send && !next.error && $('a2aInput').value.trim() === text) $('a2aInput').value = '';
    if (next.error) setReply(next.error);
    else if (action === 'rotate') setReply('New token created. Copy it to your trusted client.');
  }
  $('a2aEnable').onclick = () =>
    invoke($('a2aEnable').getAttribute('aria-pressed') === 'true' ? 'disable' : 'enable');
  $('a2aRotate').onclick = () => {
    if (confirm('Replace the A2A token, stop incoming tasks and clear A2A task history?'))
      void invoke('rotate');
  };
  $('a2aDecline').onclick = () => invoke('cancelInbound');
  $('a2aCheck').onclick = () => invoke('check');
  $('a2aSend').onclick = () => invoke('send');
  $('a2aFollow').onclick = () => invoke('follow');
  $('a2aStatus').onclick = () => invoke('status');
  $('a2aWatch').onclick = () => invoke('subscribe');
  $('a2aCancel').onclick = () => invoke(state.busy ? 'interrupt' : 'cancel');
  $('a2aCopyToken').onclick = async () => {
    const { token } = await api.a2a({ action: 'token' });
    if (!token) return setReply('Enable incoming requests first.');
    try {
      await navigator.clipboard.writeText(token);
      setReply('A2A token copied. Clear your clipboard after connecting the client.');
    } catch {
      setReply('Unable to copy the token.');
    }
  };
}
