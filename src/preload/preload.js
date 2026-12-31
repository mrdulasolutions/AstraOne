const { contextBridge, ipcRenderer } = require('electron');

function listen(channel, fn) {
  const listener = (_, value) => fn(value);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('glass', {
  openMacVoices: () => ipcRenderer.invoke('speech:openMacVoices'),
  personalVoice: (action) => ipcRenderer.invoke('speech:personal', action),
  previewMacVoice: (options) => ipcRenderer.invoke('speech:preview', options),
  systemVoices: () => ipcRenderer.invoke('speech:voices'),
  replyOptions: (options) => ipcRenderer.invoke('speech:replyOptions', options),
  stopReply: () => ipcRenderer.send('speech:stopReply'),
  updates: (action, value) => ipcRenderer.invoke('updates:command', action, value),
  onUpdates: (fn) => listen('updates:status', fn),
  a2a: (change) => ipcRenderer.invoke('glass:a2a', change),
  onA2A: (fn) => listen('glass:a2a', fn),
  speechOptions: (options) => ipcRenderer.invoke('speech:options', options),
  speechVocabulary: (entries) => ipcRenderer.invoke('speech:vocabulary', entries),
  speechStart: (id, multilingual) => ipcRenderer.send('speech:start', id, multilingual),
  speechInput: (id, packet) => ipcRenderer.send('speech:input', id, packet),
  workspace: (request) => ipcRenderer.invoke('glass:workspace', request),
  onAppsChanged: (fn) => listen('glass:appsChanged', fn),
  saveRoutine: (value) => ipcRenderer.invoke('glass:saveRoutine', value),
  onChoosing: (fn) => listen('glass:choosing', fn),
  pickControl: (id, text) => ipcRenderer.invoke('glass:pickControl', id, text),
  prepare: () => ipcRenderer.send('glass:prepare'),
  onSpeech: (fn) => listen('speech:event', fn),
  onTalk: (fn) => listen('speech:hotkey', fn),
  prepareDisplay: (id, retry) => ipcRenderer.invoke('screen:prepare', id, retry),
  displayReady: (id) => ipcRenderer.invoke('screen:ready', id),
  permissions: (action) => ipcRenderer.invoke('glass:permissions', action),
  startScreen: (id, provider, test) => ipcRenderer.invoke('screen:start', { id, provider, test }),
  screenFrame: (id, data, capturedAt) => ipcRenderer.send('screen:frame', id, data, capturedAt),
  onScreenRefresh: (fn) => listen('screen:refresh', fn),
  onVision: (fn) => listen('screen:vision', fn),
  visionReply: (reply) => ipcRenderer.send('screen:visionReply', reply),
  stopScreen: (id) => ipcRenderer.send('screen:stop', id),
  onScreenEnded: (fn) => listen('screen:ended', fn),
  runBenchmark: ({ id, model }) => ipcRenderer.invoke('glass:runBenchmark', { id, model }),
  cancelBenchmark: () => ipcRenderer.invoke('glass:cancelBenchmark'),
  checkConnection: (id, key) => ipcRenderer.invoke('glass:checkConnection', { id, key }),
  localModels: (id) => ipcRenderer.invoke('glass:localModels', id),
  setBypass: (on) => ipcRenderer.invoke('glass:bypass', on),
  onBypass: (fn) => listen('glass:bypass', fn),
  onApprovalClosed: (fn) => listen('glass:approvalClosed', fn),
  checkLive: () => ipcRenderer.invoke('glass:checkLive'),
  setLiveModel: (model) => ipcRenderer.invoke('glass:liveModel', model),
  startLive: (share, control, replaceId, sessionId) =>
    ipcRenderer.invoke('glass:startLive', { share, control, replaceId, sessionId }),
  endLive: (sessionId) => ipcRenderer.send('glass:endLive', sessionId),
  liveInput: (kind, data, sessionId, capturedAt) =>
    ipcRenderer.send('glass:liveInput', kind, data, sessionId, capturedAt),
  onLive: (fn) => listen('glass:live', fn),
  toggleVisibility: () => ipcRenderer.invoke('glass:toggleVisibility'),
  moveWindow: (dir) => ipcRenderer.invoke('glass:moveWindow', dir),
  panic: () => ipcRenderer.invoke('glass:panic'),
  getState: () => ipcRenderer.invoke('glass:getState'),
  readiness: () => ipcRenderer.invoke('glass:readiness'),
  privateApps: () => ipcRenderer.invoke('glass:privateApps'),
  checkOwnButton: () => ipcRenderer.invoke('glass:checkOwnButton'),
  studio: (change) => ipcRenderer.invoke('glass:studio',change),
  browserBridge: (action,name) => ipcRenderer.invoke('glass:browserBridge',action,name),
  onStudio: (fn) => listen('glass:studioState',fn),
  shortcuts: (change) => ipcRenderer.invoke('glass:shortcuts', change),
  workflows: (change) => ipcRenderer.invoke('glass:workflows', change),
  setOpenRouterKey: (key) => ipcRenderer.invoke('glass:setOpenRouterKey', { key }),
  getOpenRouterKeyPresent: () => ipcRenderer.invoke('glass:getOpenRouterKeyPresent'),
  clearProviderKey: (providerId) => ipcRenderer.invoke('glass:clearProviderKey', { providerId }),
  setOpenRouterModel: (model) => ipcRenderer.invoke('glass:setOpenRouterModel', { model }),
  listModels: (force) => ipcRenderer.invoke('glass:listModels', { force: Boolean(force) }),
  setPillOpacity: (opacity) => ipcRenderer.invoke('glass:setPillOpacity', { opacity }),
  setElevenLabsKey: (key) => ipcRenderer.invoke('glass:setElevenLabsKey', { key }),
  getElevenLabsKeyPresent: () => ipcRenderer.invoke('glass:getElevenLabsKeyPresent'),
  setElevenLabsVoice: (voiceId) => ipcRenderer.invoke('glass:setElevenLabsVoice', { voiceId }),
  setTtsAutoSpeak: (enabled) => ipcRenderer.invoke('glass:setTtsAutoSpeak', { enabled: Boolean(enabled) }),
  listVoices: (force) => ipcRenderer.invoke('glass:listVoices', { force: Boolean(force) }),
  transcribeAudio: ({ audioBuffer, mimeType }) =>
    ipcRenderer.invoke('glass:transcribeAudio', { audioBuffer, mimeType }),
  speakText: ({ text, voiceId }) => ipcRenderer.invoke('glass:speakText', { text, voiceId }),
  // —— Agent / router surface ——
  canPlan: (prompt) => ipcRenderer.invoke('glass:canPlan', prompt),
  runAgent: ({ prompt, providerId, model, screenId, control, history, endpoint }) =>
    ipcRenderer.invoke('glass:runAgent', { prompt, providerId, model, screenId, control, history, endpoint }),
  approveToolCall: ({ callId, decision }) =>
    ipcRenderer.invoke('glass:approveToolCall', { callId, decision }),
  cancelAgentRun: () => ipcRenderer.invoke('glass:cancelAgentRun'),
  getAuditLog: (limit) => ipcRenderer.invoke('glass:getAuditLog', { limit }),
  listTools: () => ipcRenderer.invoke('glass:listTools'),
  setToolPolicy: ({ toolId, policy }) => ipcRenderer.invoke('glass:setToolPolicy', { toolId, policy }),
  backup: (primary, id) => ipcRenderer.invoke('glass:backup', { primary, id }),
  setProvider: (providerId) => ipcRenderer.invoke('glass:setProvider', { providerId }),
  setProviderModel: ({ providerId, model }) =>
    ipcRenderer.invoke('glass:setProviderModel', { providerId, model }),
  setProviderApiKey: ({ providerId, key }) =>
    ipcRenderer.invoke('glass:setProviderApiKey', { providerId, key }),
  getProviderKeyPresent: (providerId) => ipcRenderer.invoke('glass:getProviderKeyPresent', { providerId }),
  onToolEvent: (fn) => {
    const ch = (_e, payload) => fn(payload);
    ipcRenderer.on('tool:event', ch);
    return () => ipcRenderer.removeListener('tool:event', ch);
  },
  onRequestApproval: (fn) => {
    const ch = (_e, descriptor) => fn(descriptor);
    ipcRenderer.on('glass:requestApproval', ch);
    return () => ipcRenderer.removeListener('glass:requestApproval', ch);
  },
  // —— MCP server management ——
  connections: (change) => ipcRenderer.invoke('glass:connections', change),
  listMcpServers: () => ipcRenderer.invoke('glass:listMcpServers'),
  addMcpServer: (config) => ipcRenderer.invoke('glass:addMcpServer', config),
  updateMcpServerAuth: ({ id, headers, bearerToken }) =>
    ipcRenderer.invoke('glass:updateMcpServerAuth', { id, headers, bearerToken }),
  removeMcpServer: (id) => ipcRenderer.invoke('glass:removeMcpServer', { id }),
  connectMcpServer: (id) => ipcRenderer.invoke('glass:connectMcpServer', { id }),
  disconnectMcpServer: (id) => ipcRenderer.invoke('glass:disconnectMcpServer', { id }),
  refreshMcpTools: (id) => ipcRenderer.invoke('glass:refreshMcpTools', { id }),
  registerMcpTool: ({ serverId, toolName, effect }) =>
    ipcRenderer.invoke('glass:registerMcpTool', { serverId, toolName, effect }),
  unregisterMcpTool: ({ serverId, toolName }) =>
    ipcRenderer.invoke('glass:unregisterMcpTool', { serverId, toolName }),
  getMcpStderr: (id) => ipcRenderer.invoke('glass:getMcpStderr', { id }),
  onMcpStatus: (fn) => {
    const ch = (_e, payload) => fn(payload);
    ipcRenderer.on('mcp:status', ch);
    return () => ipcRenderer.removeListener('mcp:status', ch);
  },
  onMcpRemoved: (fn) => {
    const ch = (_e, payload) => fn(payload);
    ipcRenderer.on('mcp:removed', ch);
    return () => ipcRenderer.removeListener('mcp:removed', ch);
  },
  // —— Astra MCP server (opt-in) ——
  getAstraServerStatus: () => ipcRenderer.invoke('glass:getAstraServerStatus'),
  setAstraServerEnabled: (enabled) => ipcRenderer.invoke('glass:setAstraServerEnabled', { enabled }),
  rotateAstraServerToken: () => ipcRenderer.invoke('glass:rotateAstraServerToken'),
  revealAstraServerToken: () => ipcRenderer.invoke('glass:revealAstraServerToken'),
  setAstraServerToolEnabled: ({ name, enabled }) =>
    ipcRenderer.invoke('glass:setAstraServerToolEnabled', { name, enabled }),
  onOverlayMessage: (fn) => {
    const ch = (_e, payload) => fn(payload);
    ipcRenderer.on('glass:overlayMessage', ch);
    return () => ipcRenderer.removeListener('glass:overlayMessage', ch);
  },
  openExternal: (url) => ipcRenderer.invoke('glass:openExternal', { url }),
  resizeToContent: (size) => ipcRenderer.invoke('glass:resizeToContent', size),
  setLayout: (mode) => ipcRenderer.invoke('glass:setLayout', { mode }),
  onHotkeyAsk: (fn) => {
    const ch = () => fn();
    ipcRenderer.on('glass:hotkeyAsk', ch);
    return () => ipcRenderer.removeListener('glass:hotkeyAsk', ch);
  },
  onPanicEvent: (fn) => {
    const ch = () => fn();
    ipcRenderer.on('glass:panic', ch);
    return () => ipcRenderer.removeListener('glass:panic', ch);
  },
  quit: () => ipcRenderer.send('glass:quit'),
  preferences: (changes) => ipcRenderer.invoke('glass:preferences', changes),
  activity: (state) => ipcRenderer.send('glass:activity', state),
  onDisplays: (fn) => listen('glass:displays', fn),
  onMenu: (fn) => listen('glass:menu', fn),
});
