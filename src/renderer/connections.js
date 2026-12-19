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
  if (change) setReply('Connections updated. Try a request from the menu bar.');
}
function wireConnections() {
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
