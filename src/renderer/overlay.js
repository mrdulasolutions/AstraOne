const $ = (id) => document.getElementById(id);

let resizeDebounce = null;
let attention = false,
  wakePulse = 0,
  missingTarget = false,
  liveBusy = false,
  choosing = false;
// Background failures belong in the existing status row. The tray advertises
// the issue without exposing its details or taking focus from another app.
function noteIssue(message) {
  if (compact()) {
    attention = true;
    missingTarget = /no (?:visible control matched|match in this window)|folder not found/i.test(message || '');
  }
  if (message) setReply(message);
  updateMenu();
}

const PROMPT_MAX_HEIGHT = 200;
const PROMPT_LINE_MIN = 38;

/** Auto-grow prompt: stays one line until text wraps, then expands up to max height. */
function syncPromptSize() {
  const ta = $('prompt');
  if (!ta || ta.tagName !== 'TEXTAREA') return;
  ta.style.height = 'auto';
  const fullScroll = ta.scrollHeight;
  const h = Math.min(Math.max(fullScroll, PROMPT_LINE_MIN), PROMPT_MAX_HEIGHT);
  ta.style.height = `${h}px`;
  ta.style.overflowY = fullScroll > PROMPT_MAX_HEIGHT ? 'auto' : 'hidden';
  scheduleResizeToPill();
}

/** True size of the pill + reply panel (not capped by the current window — avoids a shrink feedback loop). */
function measurePillContentSize() {
  if (compact()) return null;
  const settings = !$('settingsPanel').classList.contains('is-hidden');
  if (settings)
    return {
      settings: true,
      width: wizard() ? 706 : 790,
      height: Math.min(screen.availHeight - 16, wizard() ? 740 : 634),
    };
  const shell = document.querySelector('.pill-shell');
  if (!shell) return null;
  const w = 432;
  const h = Math.ceil(shell.getBoundingClientRect().height + 24);
  return { width: w, height: h };
}

/** Shrink OS window to hug the pill; uses scrollWidth so we never clip the full toolbar. */
function scheduleResizeToPill() {
  clearTimeout(resizeDebounce);
  resizeDebounce = setTimeout(() => {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const size = measurePillContentSize();
        if (!size || !window.glass.resizeToContent) return;
        void window.glass.resizeToContent(size);
      });
    });
  }, 60);
}

function setReply(text) {
  const el = $('reply');
  const s = String(text || '')
    .replace(/\s+/g, ' ')
    .trim();
  el.textContent = s;
  $('automationSettings').hidden = !s.endsWith('Privacy & Security → Automation.');
  if (!$('settingsPanel').classList.contains('is-hidden')) {
    $('settingsMessage').hidden = !s;
    $('settingsMessage').textContent = s;
  }
  scheduleResizeToPill();
}

function showAnswer(text) {
  const panel = $('replyPanel');
  const body = $('replyBody');
  if (!panel || !body) return;
  body.textContent = String(text || '');
  panel.classList.remove('is-hidden');
  scheduleResizeToPill();
  if (ttsAutoSpeak && text && text.trim()) {
    void speakAnswer(text);
  }
}

function clearAnswer() {
  stopTts();
  const panel = $('replyPanel');
  if (!panel) return;
  panel.classList.add('is-hidden');
  const body = $('replyBody');
  if (body) body.textContent = '';
  scheduleResizeToPill();
}

// ——— Approval card + tool events ———

function shortToolName(id) {
  if (!id) return '';
  const parts = id.split('.');
  return parts[parts.length - 1] || id;
}

let backgroundDraft = null;
function showApprovalCard(descriptor) {
  backgroundDraft = compact() ? $('prompt').value : null;
  compactView(false);
  closeSettings();
  $('replyPanel').classList.add('is-hidden');
  pendingApproval = descriptor;
  updateMenu();
  const card = $('approvalCard');
  if (!card) return;
  card.dataset.effect = descriptor.effect || '';
  $('approvalToolId').textContent =
    descriptor.toolId + (descriptor.serverId ? ` · ${descriptor.serverId}` : ` · ${descriptor.source || ''}`);
  $('approvalPreview').textContent =
    (bypassEnabled && ['mcp', 'astra-server'].includes(descriptor.source)
      ? 'An external agent is requesting access outside your session. '
      : '') + (descriptor.previewText || descriptor.description || 'No preview available.');
  try {
    $('approvalArgs').textContent = JSON.stringify(descriptor.args || {}, null, 2);
  } catch {
    $('approvalArgs').textContent = String(descriptor.args || '');
  }
  const serverBtn = $('btnApproveServer');
  if (serverBtn) serverBtn.style.display = descriptor.source === 'mcp' && descriptor.serverId ? '' : 'none';
  card.classList.remove('is-hidden');
  $('btnDeny')?.focus();
  scheduleResizeToPill();
}

function hideApprovalCard() {
  pendingApproval = null;
  updateMenu();
  if ($('replyBody').textContent) $('replyPanel').classList.remove('is-hidden');
  $('approvalCard')?.classList.add('is-hidden');
  // A pre-existing draft should survive a background approval without
  // holding the menu open. Leave it open if the user started editing.
  if (backgroundDraft === $('prompt').value && $('settingsPanel').classList.contains('is-hidden'))
    compactView(true);
  backgroundDraft = null;
  scheduleResizeToPill();
}

function resolveApproval(decision) {
  if (!pendingApproval) return;
  const callId = pendingApproval.callId;
  hideApprovalCard();
  void window.glass.approveToolCall({ callId, decision });
}

function handleToolEvent(payload) {
  if (!payload) return;
  switch (payload.phase) {
    case 'fallback':
      setReply('Trying backup · ' + catalog[payload.providerId].name);
      break;
    case 'thinking':
      setReply('Thinking…');
      break;
    case 'calling':
      setReply(`Calling ${shortToolName(payload.toolId)}…`);
      break;
    case 'awaiting_approval':
      // The approval card is shown via the separate onRequestApproval channel; here we
      // just update the menu so the user sees what's going on.
      setReply(`Awaiting approval: ${shortToolName(payload.toolId)}`);
      break;
    case 'result':
      if (payload.verified === false) setReply('Input sent · Checking result…');
      else if (payload.status === 'ok') setReply(`✓ ${shortToolName(payload.toolId)}`);
      else if (payload.status === 'denied') setReply(`Denied: ${shortToolName(payload.toolId)}`);
      else setReply(`✗ ${shortToolName(payload.toolId)}${payload.error ? `: ${payload.error}` : ''}`);
      break;
    case 'final':
      // Final text is delivered via runAgent's return value; the menu clears.
      setReply('');
      break;
    default:
      break;
  }
}

let localCommands = false;
let catalog = {},
  mode = 'ask',
  bypassEnabled = false;
let epoch = 0,
  job,
  historyTurns = [],
  previousDisplayTurn,
  task = '',
  speechEpoch = 0;
const api = window.glass;
const benchmarkPage = createBenchmarkPage(api);
const workspacePage = createWorkspacePage(api);
function showRoutine(config) {
  $('routineSection').value = config?.section || '';
  $('routineField').value = config?.field || '';
  $('clearRoutine').hidden = !config;
  $('routineNote').textContent = config
    ? 'In Aside, say “Run routine with Blue Ridge” to enter Blue Ridge. Use standard voice or text.'
    : 'Only the labels are saved on this Mac. Use standard voice or text.';
}
async function saveRoutine(clear) {
  const config = clear
    ? null
    : { section: $('routineSection').value.trim(), field: $('routineField').value.trim() };
  if (await api.saveRoutine(config).catch(() => false)) showRoutine(config);
  else
    $('routineNote').textContent =
      'Use two short, exact labels. Sensitive fields and instructions are excluded.';
}
$('saveRoutine').onclick = () => saveRoutine(false);
$('clearRoutine').onclick = () => saveRoutine(true);
let resumeOffer,
  changingProvider = false;
function directSelection() {
  const { scope, displayId, displays, allReady } = preferences;
  if (scope === 'all' && allReady) return 'all:' + displays.map((d) => d.id).join(',');
  if (scope === 'primary' && displays?.some((d) => d.id === displayId)) return String(displayId);
}

// Keep only a suggestion. A new destination always needs a fresh click,
// even in the setup wizard. Never pass a stream or a Bypass grant along.
function offerResume(selection) {
  if (!selection || selection !== directSelection() || feed.active || live.active) return;
  resumeOffer = { selection, provider: activeProvider };
  $('streamIssue').hidden = true;
  setReply('');
  updateMenu();
}
async function activateProvider(id) {
  const ticket = epoch;
  const selection = id !== activeProvider && feed.ready && !feed.viewOnly && directSelection();
  if (changingProvider) return false;
  changingProvider = true;
  try {
    const result = await api.setProvider(id);
    if (!result?.ok) throw Error(result?.error || 'Unable to switch providers.');
    await refreshState();
    if (ticket !== epoch || activeProvider !== id) return false;
    offerResume(selection);
    return true;
  } finally {
    changingProvider = false;
  }
}
function endLiveManually() {
  const selection = live.canSwitchDisplay && directSelection();
  live.stop();
  offerResume(selection);
}
function renderResume(spec) {
  if (
    resumeOffer &&
    (live.active ||
      feed.active ||
      resumeOffer.provider !== activeProvider ||
      resumeOffer.selection !== directSelection() ||
      !spec?.model ||
      !(spec.hasKey || spec.cli || spec.local))
  )
    resumeOffer = null;
  const button = $('screen');
  if (!resumeOffer && $('resumeNote').hidden) return;
  $('resumeNote').hidden = !resumeOffer;
  button.classList.toggle('resume', !!resumeOffer);
  if (feed.active) return;
  button.querySelector('span').textContent = resumeOffer ? 'Resume sharing' : 'Share screen';
  const description = resumeOffer
    ? 'Share ' +
      displayName() +
      ' with ' +
      spec.name +
      ' on request?' +
      (spec.backup ? ' ' + catalog[spec.backup].name + ' is the backup.' : '')
    : '';
  if ($('resumeDetail').textContent !== description) $('resumeDetail').textContent = description;
  button.title = button.ariaLabel = description
    ? 'Resume sharing. ' + description
    : 'Share display with ' + spec?.name + ' on every request and tool turn';
}

const feed = createScreenFeed((on, reason) => {
  // The old capture ends intentionally when changing destinations.
  if (!on && (live.active || changingProvider)) reason = '';
  $('streamIssue').hidden = on || !reason;
  $('streamIssue').textContent = on ? '' : reason;
  $('screenBar').hidden = !on || (feed.ready && !feed.viewOnly);
  $('screenLabel').textContent = feed.ready
    ? feed.viewOnly
      ? preferences.privateApp ? 'Private app filter · View only' : 'Live · View only. Allow Screen Recording in Permissions for desktop control.'
      : 'Live · Selected display shared with ' + catalog[activeProvider]?.name + ' on each turn'
    : 'Starting screen share…';
  $('screen').querySelector('span').textContent = on ? 'Stop sharing' : 'Share screen';
  $('btnLive').disabled = false;
  $('screen').setAttribute('aria-pressed', String(on));
  $('screen').title = $('screen').ariaLabel = on
    ? 'Stop screen sharing'
    : 'Share display with ' + catalog[activeProvider]?.name + ' on every request and tool turn';
  if (reason) noteIssue(reason);
  updateMenu();
});
function toggleScreen() {
  if (feed.active) return feed.stop();
  if (changingProvider) return;
  if (preferences.scope === 'picker' && compact()) compactView(false);
  if (job || pendingApproval || live.active) return;
  const spec = catalog[activeProvider];
  if (!spec) return;

  if (
    resumeOffer &&
    (resumeOffer.provider !== activeProvider ||
      resumeOffer.selection !== directSelection() ||
      bypassEnabled ||
      switchingDisplay ||
      authorizing ||
      micRecorder)
  )
    return updateMenu();
  setReply('');
  void feed.start(activeProvider, !!resumeOffer);
}

function selectPage(page) {
  closeMenus();
  for (const b of document.querySelectorAll('[data-page]')) {
    $(b.dataset.page).hidden = page !== b.dataset.page;
    b.classList.toggle('active', page === b.dataset.page);
  }
  document.querySelector('.pages').scrollTop = 0;
  $('settingsMessage').hidden = true;
  setupPage(page);
  updateMenu();
  guide.watch();
  if (page === 'workspace' || page === 'layout') void workspacePage.refresh();
  if (page === 'layout') void shortcutPage.refresh();
  if (page === 'tools') {
    void loadTools();
    void loadAuditLog();
  }
  if (page === 'mcp') {
    void loadMcpServers();
    void updateConnections();
  } else $('agentToken').value = '';
  if (page === 'agents') void loadAcpStatus();
  if (page === 'privacy') void privateSharing.refresh();
  if (page === 'voice' && !wizard())
    api.getElevenLabsKeyPresent().then((k) => {
      if (k.present) void loadVoices(false);
    });
}
function openSettings(page = 'models', setup = false) {
  if (live.active || pendingApproval || job || micRecorder) return;
  $('settingsPanel').classList.toggle('wizard', setup);
  $('settingsPanel').classList.remove('is-hidden');
  compactView(false);
  $('replyPanel').classList.add('is-hidden');
  selectPage(page);
  syncPromptSize();
}
function closeSettings() {
  workspacePage.close();
  benchmarkPage.close();
  closeMenus();
  $('settingsPanel').classList.add('is-hidden');
  $('settingsPanel').classList.remove('wizard');
  updateMenu();
  guide.watch();
  $('agentToken').value = '';
  $('providerKey').value = '';
  $('elevenlabsKey').value = '';
  $('acpTokenDisplay').textContent = '••••••••••';
  for (const name of ['Claude', 'Codex', 'Generic']) $('acpSnippet' + name).textContent = '';
  if ($('replyBody').textContent) $('replyPanel').classList.remove('is-hidden');
  $('prompt').focus();
  scheduleResizeToPill();
}
function applyScreenAwareReplyCap() {
  const height = screen.availHeight;
  document.documentElement.style.setProperty('--max-height', Math.max(270, height - 48) + 'px');
  document.documentElement.style.setProperty(
    '--reply-max-h',
    Math.max(100, Math.min(400, height - 420)) + 'px',
  );
  document.documentElement.style.setProperty(
    '--panel-height',
    Math.max(180, Math.min(450, height - 334)) + 'px',
  );
}
function configureProvider(id) {
  const spec = catalog[id];
  $('providerSelect').value = id;
  renderBackup(id);
  describeModel(spec, id);
  $('providerKey').value = '';
  $('modelId').value = spec.model;
  modelSuggestions.set(spec.modelIds || []);
  $('openrouter').hidden = id !== 'openrouter';
  $('keyField').hidden = !!(spec.local || spec.cli);
  $('clearProvider').hidden = !spec.hasKey;
  $('discover').hidden = !!spec.cli;
  $('discover').textContent = spec.local ? 'Find installed models' : 'Check connection';
  $('providerKey').placeholder = spec.hasKey
    ? 'Key saved · paste to replace'
    : 'Enter your ' + spec.name + ' key';
  $('providerHelp').textContent = spec.cli
    ? 'Uses the installed ' +
      spec.name +
      ' and its current login. Set the model to “default” to use the CLI default. Prompts and shared screen frames go to that account.'
    : spec.local
      ? 'Connects to ' +
        spec.base +
        ' on this computer. Choose a vision model with tool support for desktop tasks.'
      : 'Prompts, tool results and shared screen frames go to ' + spec.name + '.';
  if (id === 'cerebras')
    $('providerHelp').textContent +=
      ' For screen sharing choose qwen-3.8-27b or inkling-2-small. gpt-oss-120b accepts text only.';
}
function renderBackup(id) {
  const spec = catalog[id];
  const hidden = !!(spec.local || spec.cli);
  $('backupGroup').hidden = $('saveKeyOnly').hidden = hidden;
  const backups = Object.entries(catalog).filter(
    ([other, b]) => other !== id && b.hasKey && !b.local && !b.cli && b.model,
  );
  setChoices(
    $('backupProvider'),
    [
      choice('', 'Off', 'No retry', 'shield-alert'),
      ...backups.map(([other, b]) => choice(other, b.name, b.model)),
    ],
    spec.backup || '',
  );
  $('backupHint').textContent = backups.length
    ? 'If ' +
      spec.name +
      ' is busy or offline, the backup can receive your request, recent history and shared frame. Applies to new chats and follow-ups.'
    : 'Save a key for another API provider to enable automatic retry.';
}
let bypassVersion = 0;
async function refreshState() {
  const version = bypassVersion;
  const s = await api.getState();
  desktopCommands.setInstalledApps(s.installedApps || []);
  localCommands = s.platform === 'darwin';
  showRoutine(s.asideRoutine);
  catalog = s.catalog;
  currentModelId = s.openrouterModel;
  currentVoiceId = s.elevenlabsVoiceId;
  ttsAutoSpeak = s.ttsAutoSpeak;
  renderReplyOptions(s.replyOptions);
  if (activeProvider !== s.provider) {
    feed.stop();
    historyTurns = [];
    previousDisplayTurn = undefined;
    renderHistory();
    clearAnswer();
  }
  activeProvider = s.provider;
  renderProviders(catalog, activeProvider);
  configureProvider(activeProvider);
  const spec = catalog[activeProvider];
  $('privacyModel').textContent = spec.local
    ? 'Requests go to the local ' + spec.name + ' server.'
    : 'Requests, recent messages, tool results and shared frames go to ' + spec.name + '.';
  if (spec.backup) $('privacyModel').textContent += ' Backup provider: ' + catalog[spec.backup].name + '.';
  $('providerName').textContent = spec.name;
  $('providerChip').title =
    spec.name + ' · ' + spec.model + (spec.backup ? ' · Backup: ' + catalog[spec.backup].name : '');
  $('liveModel').value = s.liveModel;
  $('ttsAutoSpeak').checked = ttsAutoSpeak;
  $('elevenlabsKey').placeholder = (await api.getElevenLabsKeyPresent()).present
    ? 'Key saved · paste to replace'
    : 'Enter ElevenLabs key';
  applyPillOpacity(s.pillOpacity);
  if (!feed.active)
    $('screen').title = $('screen').ariaLabel =
      'Share display with ' + spec.name + ' on every request and tool turn';
  // A grant or revoke can arrive while the voice settings are loading.
  if (version === bypassVersion) renderMode(s.bypassEnabled);
  else updateMenu();
  if (s.platform !== 'darwin')
    document.querySelectorAll('kbd').forEach((el) => {
      el.textContent = el.textContent.replace('⌘', 'Ctrl');
    });
  scheduleResizeToPill();
}
function renderMode(grant) {
  bypassEnabled = !!grant;
  if (grant) mode = 'bypass';
  else if (mode === 'bypass') mode = 'ask';
  $('mode').querySelector('span').textContent = 'Permissions';
  for (const btn of document.querySelectorAll('[data-mode]'))
    btn.setAttribute('aria-pressed', String(btn.dataset.mode === mode));
  $('modeHelp').textContent = {
    ask: 'Review clicks, typing and scrolling before they run.',
    guide: 'AstraOne can point things out without taking control.',
    bypass: 'All enabled tools run without approval, including inspection and MCP. Press ⌘ Esc to stop.',
  }[mode];
  if (preferences.privateApp) $('modeHelp').textContent = 'View only while private app sharing is enabled.';
  $('quickHelp').textContent = $('modeHelp').textContent;
  $('mode').classList.toggle('bypass', !!grant);
  $('bypassBar').hidden = !grant;
  updateMenu();
  scheduleResizeToPill();
}
let captionSide = '',
  liveTranscript = '';
const live = createLive({
  status(text, error) {
    if (error) return noteIssue(text);
    setReply(text);
  },
  changed(on, share, phase, viewOnly) {
    captionSide = liveTranscript = '';
    liveBusy = false;
    const ready = phase === 'ready';
    const chip = $('providerChip');
    const spec = catalog[activeProvider];
    const provider = on ? 'gemini' : activeProvider;
    $('quickLogo').src = providerLogo(provider);
    $('quickLogo').dataset.logo = provider;
    $('providerName').textContent = on ? 'Gemini Live' : spec.name;
    chip.title = on
      ? 'Gemini Live · ' + $('liveModel').value
      : spec.name + ' · ' + spec.model + (spec.backup ? ' · Backup: ' + catalog[spec.backup].name : '');
    chip.setAttribute('aria-label', on ? 'Gemini Live' : 'Change provider, ' + spec.name);
    $('btnLive').setAttribute('aria-pressed', String(on));
    $('btnAsk').disabled = on && !ready;
    document.body.classList.toggle('geminiLive', on);
    document.body.classList.toggle('liveViewOnly', on && (!share || viewOnly));
    $('liveBar').hidden = !on;
    $('liveBar').dataset.phase = phase || '';
    $('liveLabel').textContent = !on
      ? ''
      : !ready
        ? {
            connecting: 'Connecting to Gemini Live…',
            microphone: 'Starting microphone…',
            display: 'Starting display stream…',
          }[phase]
        : !share
          ? 'Microphone only'
          : viewOnly
            ? preferences.privateApp ? 'Microphone + filtered apps · View only' : 'Microphone + window · View only'
            : preferences.scope === 'all'
              ? 'Microphone + all displays'
              : 'Microphone + ' + displayName();
    $('btnLive').querySelector('span').textContent = on ? 'End live' : 'Gemini Live';
    for (const id of ['btnMic', 'screen', 'providerChip', 'btnSettings', 'mode', 'btnReplySpeak'])
      $(id).disabled = on;
    $('prompt').placeholder = on ? 'Interrupt or steer the conversation…' : 'What would you like to do?';
    document.body.classList.toggle('busy', on);
    updateMenu();
  },
  caption({ type, text }) {
    if (type === 'turn' || type === 'interrupt') {
      captionSide = '';
      liveTranscript = '';
      liveBusy = false;
      updateMenu();
      return;
    }
    if (!liveBusy) {
      liveBusy = true;
      updateMenu();
    }
    if (type === 'input') {
      liveTranscript += text;
      if (/^(?:hey[ ,]+)?astra[ ,]+stop[.!?]*$/i.test(liveTranscript.trim())) {
        void api.panic();
        return;
      }
    }
    if (captionSide !== type) {
      $('question').textContent = type === 'input' ? 'You' : 'AstraOne';
      $('replyBody').textContent = '';
      captionSide = type;
      updateMenu();
    }
    $('replyPanel').classList.remove('is-hidden');
    $('replyBody').textContent += text;
    $('replyBody').scrollTop = $('replyBody').scrollHeight;
    scheduleResizeToPill();
  },
});

api.onChoosing((value) => {
  choosing = value;
  if (value) setReply(value.count === 1 ? 'Say “Click one” or cancel.' : 'Say “Click one” through “Click ' + value.count + '” or cancel.');
  updateMenu();
});
const pairedPageRequest = text => /\bpaired (?:page|tab)\b/i.test(text);
async function send(spoken, endpoint) {
  const voice = typeof spoken === 'string';
  const prompt = voice ? spoken.trim() : $('prompt').value.trim();
  if (!prompt) {
    $('prompt').focus();
    return;
  }
  if (!$('settingsPanel').classList.contains('is-hidden') || (pendingApproval && !job && !live.active))
    return;
  if (micRecorder) {
    setReply('Finish dictation before sending.');
    return;
  }
  if (switchingDisplay) return setReply('Wait for the selected display to connect.');
  if ((live.active || !localCommands) && pairedPageRequest(prompt))
    return noteIssue('Use standard voice or text for a paired browser page.');
  if (choosing) {
    const choice = choosing;
    if (await api.pickControl(choice.id, prompt)) {
      if (!voice) {
        $('prompt').value = '';
        syncPromptSize();
      }
    } else if (choosing === choice) setReply('Choose a visible number or say “Hide numbers.”');
    return;
  }
  if (
    desktopCommands.workflowRequest(prompt) &&
    (live.active || !localCommands || !(await api.canPlan(prompt)))
  ) return noteIssue('Use standard voice or text with the workflow browser in front. Check the name and value in Shortcuts.');
  if (
    desktopCommands.shortcutRequest(prompt) &&
    (live.active || !localCommands || !(await api.canPlan(prompt)))
  ) return noteIssue('Use standard voice or text with the saved app in front. Check the name in Shortcuts.');
  if (
    desktopCommands.routineRequest(prompt) &&
    (live.active || !localCommands || !(await api.canPlan(prompt)))
  )
    return noteIssue(
      'Use standard mode with the saved browser in front. In Shortcuts, check the routine name and the example command.',
    );
  if (!live.active && localCommands && desktopCommands.continuation(prompt) && !(await api.canPlan(prompt)))
    return noteIssue('No matching navigation in this window. Name the tab or scroll direction again.');
  if (live.active) {
    if (!live.send(prompt)) return setReply('Gemini Live is still connecting. Send once it’s listening.');
    $('prompt').value = '';
    syncPromptSize();
    return;
  }
  const spec = catalog[activeProvider];
  const localCommand =
    localCommands &&
    (pairedPageRequest(prompt) || desktopCommands.displayPress(prompt) || desktopCommands.workflowRequest(prompt) || desktopCommands.shortcutRequest(prompt) || desktopCommands.helpRequest(prompt) || desktopCommands.plan(prompt) ||
      ((!spec?.hasKey || (feed.active && !feed.ready)) && (await api.canPlan(prompt))));
  if (!localCommand && !spec?.cli && !spec?.local && !spec?.hasKey) {
    if (!compact()) openSettings();
    if (voice) {
      speech.standby();
      if (!$('prompt').value) $('prompt').value = prompt;
    }
    noteIssue('Choose a model or connect an account to continue.');
    return;
  }
  if (!localCommand && feed.active && !feed.ready) {
    if (voice && !$('prompt').value) $('prompt').value = prompt;
    return noteIssue('Wait for screen sharing to start.');
  }
  const ticket = ++epoch;
  const previous = job;
  // Recents stay available locally. A new display starts a new model context.
  const boundary = historyTurns.indexOf(previousDisplayTurn) + 1;
  const context = historyTurns.slice(boundary);
  if (previous) {
    context.push(
      { role: 'user', content: task, localOnly: pairedPageRequest(task) || desktopCommands.workflowRequest(task) || desktopCommands.shortcutRequest(task) || desktopCommands.routineRequest(task) || /\bfill\b/i.test(task) },
      {
        role: 'assistant',
        content: 'Interrupted. Earlier actions may already have completed. Follow the latest instruction.',
      },
    );
    await api.cancelAgentRun();
    await previous.catch(() => {});
    if (ticket !== epoch) return;
  }
  attention = false;
  clearAnswer();
  task = prompt;
  if (!voice) $('prompt').value = '';
  $('prompt').placeholder = 'Change direction or add a detail…';
  syncPromptSize();
  document.body.classList.add('busy');
  $('providerChip').disabled = $('btnSettings').disabled = $('mode').disabled = true;
  setReply('Thinking…');
  updateMenu();
  try {
    job = api.runAgent({
      endpoint: voice ? endpoint : undefined,
      prompt,
      providerId: activeProvider,
      screenId: feed.id,
      control: mode !== 'guide',
      history: context.filter((turn) => !turn.localOnly),
    });
    const r = await job;
    if (ticket !== epoch) return;
    if (r.timing) benchmarkPage.timing(r.timing);
    if (!r.ok) throw new Error(r.error || 'Request failed');
    setReply(r.usedBackup ? 'Answered by backup · ' + catalog[r.usedBackup].name : '');
    // Keep results in history and honor the current menu state, even if the
    // user dismissed the menu during a slow turn.
    if (r.needsAttention || !r.text?.trim()) noteIssue();
    $('question').textContent = task;
    historyTurns = [
      ...historyTurns.slice(0, boundary),
      ...context,
      { role: 'user', content: prompt, localOnly: r.localOnly },
      { role: 'assistant', content: r.text, localOnly: r.localOnly },
    ].slice(-8);
    renderHistory();
    showAnswer(r.text || 'No text returned. Check the selected model.');
  } catch (e) {
    if (ticket === epoch) {
      if (!$('prompt').value) $('prompt').value = prompt;
      syncPromptSize();
      noteIssue(e.message);
    }
  } finally {
    if (ticket === epoch) {
      job = null;
      document.body.classList.remove('busy');
      $('providerChip').disabled = $('btnSettings').disabled = $('mode').disabled = false;
      $('prompt').placeholder = 'What would you like to do?';
      updateMenu();
    }
  }
}
function reset() {
  benchmarkPage.timing(null);
  attention = false;
  resumeOffer = null;
  if ($('disclosure').open) $('disclosure').close('cancel');
  guide.stop();
  speech.stop();
  ++epoch;
  job = null;
  task = captionSide = '';
  historyTurns = [];
  previousDisplayTurn = undefined;
  if (micRecorder) {
    micRecorder.onstop = micRecorder.ondataavailable = null;
    stopMicRecording();
    micRecorder = null;
  }
  micStream?.getTracks().forEach((t) => t.stop());
  micStream = null;
  micChunks = [];
  updateMicBtn(false);
  feed.stop();
  live.stop();
  hideApprovalCard();
  clearAnswer();
  closeSettings();
  document.body.classList.remove('busy');
  $('providerChip').disabled = $('btnSettings').disabled = $('mode').disabled = false;
  $('prompt').value = '';
  $('prompt').placeholder = 'What would you like to do?';
  $('question').textContent = '';
  $('mcpRemoteBearer').value = $('mcpRemoteHeaders').value = '';
  $('approvalArgs').textContent = $('approvalPreview').textContent = '';
  syncPromptSize();
  setReply('');
  compactView(true);
}
function connect() {
  api.onPanicEvent(reset);
  api.onMenu(menuAction);

  api.onHotkeyAsk(() => {
    if (!compact()) void send();
  });
  api.onBypass((enabled) => {
    bypassVersion++;
    renderMode(enabled);
  });
  api.onApprovalClosed((id) => {
    if (pendingApproval?.callId === id) hideApprovalCard();
  });
  $('revoke').onclick = () => api.setBypass(false);
  $('automationSettings').onclick = () =>
    api.permissions('settings:automation').catch((e) => setReply(e.message));
  $('dismissStatus').onclick = () => setReply('');
  $('screen').onclick = $('endScreen').onclick = toggleScreen;
  $('keepScreenOff').onclick = () => {
    resumeOffer = null;
    updateMenu();
    scheduleResizeToPill();
    $('prompt').focus();
  };
  $('mode').onclick = () => openSettings('tools');
  for (const b of document.querySelectorAll('[data-mode]'))
    b.onclick = async () => {
      if (authorizing || mode === b.dataset.mode) return;
      if (preferences.privateApp) return setReply('Turn off the private app filter in Privacy to change control mode.');
      if (b.dataset.mode === 'bypass' && (feed.viewOnly || preferences.scope === 'picker'))
        return setReply('Choose Full display under Privacy before enabling desktop control.');
      authorizing = true;
      updateMenu();
      let grant;
      try {
        grant = await api.setBypass(b.dataset.mode === 'bypass');
      } finally {
        authorizing = false;
        updateMenu();
      }
      if (grant === 'picker') return pickWindow();
      if (b.dataset.mode === 'bypass') {
        // The main-process event is authoritative, even if a Stop or display
        // disconnect arrives before this dialog promise resolves.
        if (grant) resumeOffer = null;
        return;
      }
      mode = b.dataset.mode === 'guide' ? 'guide' : 'ask';
      renderMode(false);
    };
  wireProviderMenu();
  $('btnSettings').onclick = () =>
    $('settingsPanel').classList.contains('is-hidden') ? openSettings('general') : closeSettings();
  for (const b of document.querySelectorAll('[data-page]')) b.onclick = () => selectPage(b.dataset.page);
  $('providerSelect').onchange = (e) => configureProvider(e.target.value);
  $('liveModel').onchange = async (e) => {
    $('liveCheck').textContent = '';
    e.target.value = await api.setLiveModel(e.target.value);
  };
  $('testLive').onclick = async () => {
    $('testLive').disabled = $('liveModel').disabled = true;
    $('liveCheck').textContent = 'Checking Gemini Live…';
    try {
      const result = await api.checkLive();
      $('liveCheck').textContent = result.ok ? 'Connected · No audio or video sent.' : result.error;
    } catch {
      $('liveCheck').textContent = 'Could not check Gemini Live.';
    } finally {
      $('testLive').disabled = $('liveModel').disabled = false;
    }
  };
  $('saveKeyOnly').onclick = async () => {
    const providerId = $('providerSelect').value;
    const model = $('modelId').value.trim();
    const key = $('providerKey').value.trim();
    if (!key || !model) return setReply('Enter a model ID and a key.');
    await api.setProviderApiKey({ providerId, key });
    await api.setProviderModel({ providerId, model });
    await refreshState();
    setReply('Saved ' + catalog[providerId].name + '. ' + catalog[activeProvider].name + ' remains active.');
  };
  $('backupProvider').onchange = async (event) => {
    const primary = $('providerSelect').value,
      id = event.target.value;
    if (
      id &&
      !confirm(
        'Allow ' +
          catalog[id].name +
          ' to receive the request, recent context, tool definitions and shared screen frame if ' +
          catalog[primary].name +
          ' is unavailable? The backup can request tools under the current permission mode.',
      )
    )
      return renderBackup(primary);
    if (await api.backup(primary, id)) {
      catalog[primary].backup = id;
      if (primary === activeProvider) await refreshState();
      setReply(id ? 'Backup enabled for ' + catalog[primary].name : 'Backup off');
    } else {
      renderBackup(primary);
      setReply('Stop the current session or check your backup key before changing backups.');
    }
  };
  $('saveProvider').onclick = async () => {
    const providerId = $('providerSelect').value;
    const model = $('modelId').value.trim();
    if (!model) return setReply('Enter a model ID first.');
    const key = $('providerKey').value.trim();
    const ticket = epoch;
    try {
      if (key) await api.setProviderApiKey({ providerId, key });
      await api.setProviderModel({ providerId, model });
      if (ticket !== epoch || !(await activateProvider(providerId))) return;
      if (wizard()) return goStep('tools');
      closeSettings();
      if (!resumeOffer) setReply(catalog[providerId].name + ' · ' + model);
    } catch (error) {
      if (ticket === epoch) setReply(error.message);
    }
  };
  $('clearProvider').onclick = async () => {
    const id = $('providerSelect').value;
    if (!confirm('Remove the saved ' + catalog[id].name + ' key?')) return;
    await api.clearProviderKey(id);
    await refreshState();
    configureProvider(id);
    setReply('Key removed');
  };
  $('discover').onclick = async () => {
    const id = $('providerSelect').value;
    const local = catalog[id].local;
    const key = $('providerKey').value.trim();
    $('discover').disabled = true;
    setReply('Checking ' + catalog[id].name + '…');
    let r;
    try {
      r = local ? await api.localModels(id) : await api.checkConnection(id, key);
    } finally {
      $('discover').disabled = false;
    }
    if (
      id !== $('providerSelect').value ||
      key !== $('providerKey').value.trim() ||
      $('settingsPanel').classList.contains('is-hidden')
    )
      return;
    if (r.error) return setReply(r.error);
    if (!local) {
      modelSuggestions.set(r.models.length ? r.models : catalog[id].modelIds || []);
      const hint = r.models.length
        ? r.models.includes($('modelId').value.trim())
          ? 'Model listed.'
          : 'Model ID not listed. Aliases may still work.'
        : '';
      return setReply(
        catalog[id].name + ' accepted the key. ' + hint + (key ? ' Choose Use model to save.' : ''),
      );
    }
    if ($('providerSelect').value !== id) return;
    if (!r.models?.length) return setReply(r.error || 'No installed models found.');
    modelSuggestions.set(r.models);
    if (!r.models.includes($('modelId').value)) $('modelId').value = r.models[0];
    setReply(r.models.length + ' models found · select a model ID');
  };
  $('btnLive').onclick = async () => {
    if (live.active) return endLiveManually();
    if ($('disclosure').open) return;
    if (micRecorder || job || pendingApproval) return setReply('Stop the current task first.');
    const choice = await discloseLive();
    if (!['yes', 'picker', 'voice'].includes(choice) || job || pendingApproval) return;
    if (!catalog.gemini?.hasKey) {
      openSettings();
      configureProvider('gemini');
      return setReply('Add a Gemini key for Live voice and screen sharing.');
    }
    if (choice === 'picker') await changeOptions({ scope: 'picker' });
    closeSettings();
    clearAnswer();
    captionSide = '';
    speech.stop();
    void live.start(choice !== 'voice', mode !== 'guide' && !preferences.privateApp, feed.id);
  };
  $('endLive').onclick = endLiveManually;
  $('btnPanic').onclick = () => api.panic();
  $('btnAsk').onclick = send;

  $('btnReplyClose').onclick = () => {
    historyTurns = [];
    previousDisplayTurn = undefined;
    renderHistory();
    clearAnswer();
  };
  $('btnReplyCopy').onclick = async () => {
    try {
      await navigator.clipboard.writeText($('replyBody').textContent);
      setReply('Copied');
    } catch {
      setReply('Copy failed');
    }
  };
  $('prompt').oninput = syncPromptSize;
  $('prompt').addEventListener('focus', syncPromptSize);
  $('prompt').onkeydown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      void send();
    }
  };
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('select:open, :popover-open'))
      return;
    if (pendingApproval) resolveApproval('deny');
    else if ($('disclosure').open) return;
    else if (!$('settingsPanel').classList.contains('is-hidden')) closeSettings();
    else if (job || micRecorder || live.active) api.panic();
    else {
      if ($('settingsPanel').classList.contains('is-hidden')) compactView(true);
      closeSettings();
    }
  });
  document.querySelectorAll('.model-list').forEach((list) =>
    list.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') e.target.closest('.model-row')?.click();
    }),
  );
  new ResizeObserver(scheduleResizeToPill).observe(document.querySelector('.pill-shell'));
  window.addEventListener('resize', applyScreenAwareReplyCap);
}

function applyPillOpacity(alpha) {
  const a = Math.min(1, Math.max(0, Number(alpha) || 0));
  document.documentElement.style.setProperty('--surface-alpha', String(a));
  const slider = $('pillOpacity');
  const label = $('pillOpacityValue');
  const pct = Math.round(a * 100);
  if (slider && slider.value !== String(pct)) slider.value = String(pct);
  if (label) label.textContent = `${pct}%`;
}

let modelCatalog = [];
let modelFilter = 'all';
let currentModelId = '';

let voiceCatalog = [];
let voiceFilter = 'all';
let currentVoiceId = '';
let ttsAutoSpeak = false;

let micRecorder = null;
let micStream = null;
let micChunks = [];
let micMime = 'audio/webm;codecs=opus';

let currentTtsAudio = null;

let pendingApproval = null; // descriptor of the call currently shown in the approval card
let activeProvider = 'openrouter';

function formatPricePerMillion(perToken) {
  if (!perToken || perToken === 0) return 'free';
  const perMil = Number(perToken) * 1_000_000;
  if (perMil < 0.01) return `$${perMil.toFixed(4)}/M`;
  if (perMil < 1) return `$${perMil.toFixed(3)}/M`;
  return `$${perMil.toFixed(2)}/M`;
}

function formatContext(n) {
  if (!n) return null;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n % 1_000_000 ? 1 : 0)}M ctx`;
  if (n >= 1000) return `${Math.round(n / 1000)}K ctx`;
  return `${n} ctx`;
}

function modelMatchesFilter(m, filter) {
  if (filter === 'free') return m.free;
  if (filter === 'vision') return m.vision;
  if (filter === 'audio') return m.audio || m.outputsAudio;
  return true;
}

function escapeHtml(s) {
  return String(s || '').replace(
    /[<>&"]/g,
    (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c],
  );
}

function rebuildModelList() {
  const list = $('modelList');
  const search = $('modelSearch');
  if (!list) return;
  const q = (search?.value || '').toLowerCase().trim();
  const filtered = modelCatalog.filter((m) => {
    if (!modelMatchesFilter(m, modelFilter)) return false;
    if (!q) return true;
    return m.id.toLowerCase().includes(q) || m.name.toLowerCase().includes(q);
  });
  // Sort: vision first (most relevant for screen sharing), then free, then alpha.
  filtered.sort((a, b) => {
    if (a.vision !== b.vision) return a.vision ? -1 : 1;
    if (a.free !== b.free) return a.free ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
  if (!filtered.length) {
    list.innerHTML = '<li class="model-empty">No models match the filter or search.</li>';
    return;
  }
  list.innerHTML = filtered
    .slice(0, 200)
    .map((m) => {
      const tags = [];
      if (m.free) tags.push('<span class="badge free">FREE</span>');
      else tags.push(`<span class="badge paid">${formatPricePerMillion(m.pricing.prompt)} in</span>`);
      if (m.vision) tags.push('<span class="badge vision">VISION</span>');
      if (m.audio) tags.push('<span class="badge audio">AUDIO</span>');
      const ctx = formatContext(m.contextLength);
      if (ctx) tags.push(`<span class="badge">${ctx}</span>`);
      const sel = m.id === currentModelId ? ' is-selected' : '';
      return `<li class="model-row${sel}" data-id="${escapeHtml(m.id)}" tabindex="0" role="option" aria-selected="${m.id === currentModelId}">
      <div class="model-row-name">${escapeHtml(m.name)}</div>
      <div class="model-row-id">${escapeHtml(m.id)}</div>
      <div class="model-row-tags">${tags.join('')}</div>
    </li>`;
    })
    .join('');
}

function renderModelMeta(id) {
  const meta = $('modelMeta');
  if (!meta) return;
  if (!id) {
    meta.textContent = 'Pick a model from the list below. Filters narrow it down.';
    return;
  }
  const m = modelCatalog.find((x) => x.id === id);
  if (!m) {
    meta.innerHTML = `<div class="meta-desc">Selected: <code>${escapeHtml(id)}</code> — will be sent to OpenRouter as-is (not in fetched catalog).</div>`;
    return;
  }
  const badges = [];
  if (m.free) badges.push('<span class="badge free">FREE</span>');
  else
    badges.push(
      `<span class="badge paid">${formatPricePerMillion(m.pricing.prompt)} in · ${formatPricePerMillion(m.pricing.completion)} out</span>`,
    );
  if (m.vision) badges.push('<span class="badge vision">VISION</span>');
  if (m.audio) badges.push('<span class="badge audio">AUDIO IN</span>');
  if (m.outputsAudio) badges.push('<span class="badge audio">AUDIO OUT</span>');
  const ctx = formatContext(m.contextLength);
  if (ctx) badges.push(`<span class="badge">${ctx}</span>`);
  meta.innerHTML = `
    <div class="meta-row"><strong>${escapeHtml(m.name)}</strong> &nbsp;<span style="font-size:10px;opacity:.55;font-family:ui-monospace,monospace;">${escapeHtml(m.id)}</span></div>
    <div class="meta-row">${badges.join('')}</div>
    ${m.description ? `<div class="meta-desc">${escapeHtml(m.description)}</div>` : ''}
  `;
}

// ——— ElevenLabs: voice catalog ———

function voiceMatchesFilter(v, filter) {
  if (filter === 'premade') return v.category === 'premade';
  if (filter === 'cloned') return v.category === 'cloned';
  if (filter === 'professional') return v.category === 'professional' || v.category === 'generated';
  return true;
}

function rebuildVoiceList() {
  const list = $('voiceList');
  const search = $('voiceSearch');
  if (!list) return;
  if (!voiceCatalog.length) {
    list.innerHTML = '';
    return;
  }
  const q = (search?.value || '').toLowerCase().trim();
  const filtered = voiceCatalog.filter((v) => {
    if (!voiceMatchesFilter(v, voiceFilter)) return false;
    if (!q) return true;
    if (v.name.toLowerCase().includes(q)) return true;
    const labelText = Object.values(v.labels || {})
      .join(' ')
      .toLowerCase();
    if (labelText.includes(q)) return true;
    return false;
  });
  filtered.sort((a, b) => a.name.localeCompare(b.name));
  if (!filtered.length) {
    list.innerHTML = '<li class="model-empty">No voices match the filter or search.</li>';
    return;
  }
  list.innerHTML = filtered
    .slice(0, 200)
    .map((v) => {
      const labelKeys = ['gender', 'accent', 'age', 'use_case', 'descriptive'];
      const tags = labelKeys
        .map((k) => v.labels?.[k])
        .filter(Boolean)
        .map((t) => `<span class="badge">${escapeHtml(String(t))}</span>`);
      if (v.category) tags.unshift(`<span class="badge">${escapeHtml(v.category)}</span>`);
      const sel = v.voice_id === currentVoiceId ? ' is-selected' : '';
      return `<li class="model-row${sel}" data-vid="${escapeHtml(v.voice_id)}" tabindex="0" role="option" aria-selected="${v.voice_id === currentVoiceId}">
      <div class="model-row-name">${escapeHtml(v.name)}</div>
      <div class="model-row-id">${escapeHtml(v.voice_id)}</div>
      <div class="model-row-tags">${tags.join('')}</div>
    </li>`;
    })
    .join('');
}

function renderVoiceMeta(id) {
  const meta = $('voiceMeta');
  if (!meta) return;
  if (!voiceCatalog.length) {
    meta.textContent = 'Add an ElevenLabs key, then click ↻ Refresh to load voices.';
    return;
  }
  if (!id) {
    meta.textContent = 'Pick a voice from the list above.';
    return;
  }
  const v = voiceCatalog.find((x) => x.voice_id === id);
  if (!v) {
    meta.innerHTML = `<div class="meta-desc">Selected: <code>${escapeHtml(id)}</code> (not in fetched catalog).</div>`;
    return;
  }
  const labels = Object.entries(v.labels || {})
    .map(([k, val]) => `<span class="badge">${escapeHtml(k)}: ${escapeHtml(String(val))}</span>`)
    .join('');
  meta.innerHTML = `
    <div class="meta-row"><strong>${escapeHtml(v.name)}</strong> &nbsp;<span style="font-size:10px;opacity:.55;font-family:ui-monospace,monospace;">${escapeHtml(v.voice_id)}</span></div>
    ${labels ? `<div class="meta-row">${labels}</div>` : ''}
    ${v.description ? `<div class="meta-desc">${escapeHtml(v.description)}</div>` : ''}
  `;
}

async function loadVoices(force) {
  const meta = $('voiceMeta');
  if (meta) meta.textContent = 'Loading voices from ElevenLabs…';
  const r = await window.glass.listVoices(force);
  if (!r.ok) {
    voiceCatalog = [];
    rebuildVoiceList();
    if (meta) meta.textContent = r.error || 'Could not load voices.';
    return;
  }
  voiceCatalog = r.voices || [];
  rebuildVoiceList();
  renderVoiceMeta(currentVoiceId);
}

// Spoken replies share one playback lifecycle across both engines.
let speaking = false;
let systemVoices = [],
  voicesLoaded = false,
  accessState = 'loading',
  savedVoice = '';
let requestingVoice = false;
function macVoiceChoice(voice) {
  const locale = voice.language.replaceAll('_', '-');
  const detail = voice.quality === 'Personal' ? 'Personal · ' + locale : locale;
  const item = choice(voice.id, voice.name, detail, 'audio-lines');
  item.dataset.quality = voice.quality;
  return item;
}
function updateVoiceHint() {
  const selected = $('systemVoice').value;
  const missing = selected && !systemVoices.some((v) => v.id === selected);
  const pending = selected !== savedVoice && !missing;
  $('applyMacVoice').hidden = !pending;
  $('macVoiceHint').textContent = !voicesLoaded
    ? 'Looking for installed voices…'
    : missing
      ? 'Voice unavailable. Refresh access or choose another voice.'
      : pending
        ? 'Preview this voice before saving it.'
        : !systemVoices.length
          ? 'No voices found. Check Read & Speak and refresh.'
          : 'Personal, Premium and Enhanced voices appear first.';
}
function showVoiceAccess() {
  const count = systemVoices.filter((v) => v.quality === 'Personal').length;
  const denied = accessState === 'denied';
  const ready = accessState === 'authorized';
  const button = $('personalVoiceAccess');
  $('personalVoiceRow').hidden = accessState === 'loading';
  $('personalVoiceStatus').textContent = requestingVoice
    ? 'Respond to the macOS permission prompt.'
    : ready
      ? count
        ? count + (count === 1 ? ' voice available' : ' voices available') + ' · Spoken on this Mac.'
        : 'Access granted. Finish creating a voice in Accessibility → Personal Voice, then refresh.'
      : denied
        ? 'In Accessibility → Personal Voice, allow applications and enable AstraOne.'
        : accessState === 'ask'
          ? 'Use a voice you created on this Mac. Requires your permission.'
          : accessState === 'unavailable'
            ? 'Could not load native voices. Refresh to try again.'
            : 'Requires a supported Apple silicon Mac with macOS 14 or later.';
  button.hidden = !['ask', 'denied', 'authorized'].includes(accessState);
  button.disabled = requestingVoice;
  button.textContent = denied || ready ? 'Open Settings' : 'Allow access';
}
function renderReplyOptions({ engine, voice, rate }) {
  setChoices(
    $('replyEngine'),
    [
      choice('system', 'macOS', 'On this Mac', 'audio-lines'),
      choice('elevenlabs', 'ElevenLabs', 'Cloud', 'audio-lines'),
    ],
    engine,
  );
  $('macVoices').hidden = engine !== 'system';
  const match = voice && systemVoices.find((v) => v.id === voice || v.legacyName === voice);
  savedVoice = match?.id || voice || '';
  $('speakerHint').textContent =
    engine === 'system' ? 'Read answers on this Mac. No key needed.' : 'Send answer text to ElevenLabs.';
  setChoices(
    $('systemVoice'),
    [
      choice('', 'System default', 'macOS', 'audio-lines'),
      ...(voice && !match
        ? [choice(voice, 'Saved voice', voicesLoaded ? 'Unavailable' : 'Loading', 'audio-lines')]
        : []),
      ...systemVoices.map(macVoiceChoice),
    ],
    savedVoice,
  );
  setChoices(
    $('systemRate'),
    ['Relaxed', 'Normal', 'Fast'].map((label, i) =>
      choice([145, 180, 220][i], label, 'Speed', 'audio-lines'),
    ),
    String(rate),
  );
  updateVoiceHint();
  showVoiceAccess();
}
async function loadSystemVoices() {
  const refresh = $('refreshMacVoices');
  if (refresh.disabled) return;
  refresh.disabled = true;
  try {
    const result = await api.systemVoices();
    systemVoices = result.voices;
    accessState = result.personal;
    voicesLoaded = true;
    renderReplyOptions((await api.getState()).replyOptions);
  } catch {
    $('macVoiceHint').textContent = 'Could not load Mac voices. Try refreshing.';
  } finally {
    refresh.disabled = false;
  }
}
async function managePersonalVoice() {
  if (requestingVoice) return;
  stopTts();
  if (accessState !== 'ask') {
    await api.personalVoice('settings').catch(() => {});
    $('personalVoiceStatus').textContent =
      'Open Accessibility → Personal Voice. Allow AstraOne, then refresh here.';
    return;
  }
  requestingVoice = true;
  showVoiceAccess();
  try {
    let status = await api.personalVoice('request');
    for (let i = 0; i < 120 && status === 'ask' && !$('voice').hidden && !compact(); i++) {
      await new Promise((resolve) => setTimeout(resolve, 500));
      status = await api.personalVoice('status');
    }
  } finally {
    requestingVoice = false;
    await loadSystemVoices();
    showVoiceAccess();
  }
}
function stopTts() {
  ++speechEpoch;
  if (speaking) {
    api.stopReply();
    speech.guard(false);
  }
  if (currentTtsAudio) {
    try {
      currentTtsAudio.pause();
    } catch {}
    currentTtsAudio.src = '';
    currentTtsAudio = null;
  }
  updateSpeakBtn(false);
}

function updateSpeakBtn(on) {
  const changed = speaking !== on;
  speaking = on;
  if (changed) updateMenu();
  $('previewVoice').textContent = on ? 'Stop' : 'Preview voice';
  const btn = $('btnReplySpeak');
  if (!btn) return;
  btn.textContent = speaking ? 'Stop' : 'Speak';
  btn.classList.toggle('is-on', speaking);
}

async function speakAnswer(text, preview) {
  stopTts();
  if (!text || !text.trim()) return;
  const ticket = speechEpoch;
  updateSpeakBtn(true);
  speech.guard(true);
  const r = await (preview ? api.previewMacVoice(preview) : api.speakText({ text })).catch(() => ({
    ok: false,
    error: 'Unable to play voice.',
  }));
  if (ticket !== speechEpoch) return;
  if (!r.ok || !r.base64) {
    stopTts();
    if (!r.ok) setReply(r.error || 'TTS failed');
    return;
  }
  const audio = new Audio(`data:${r.mimeType || 'audio/mpeg'};base64,${r.base64}`);
  currentTtsAudio = audio;
  audio.onended = audio.onerror = () => {
    if (audio === currentTtsAudio) stopTts();
  };
  try {
    await audio.play();
  } catch (e) {
    if (ticket !== speechEpoch) return;
    stopTts();
    setReply(`Playback failed: ${e.message || e}`);
  }
}

// ——— ElevenLabs: STT (mic recording) ———

function updateMicBtn(recording) {
  const btn = $('btnMic');
  if (!btn) return;
  btn.classList.toggle('is-recording', recording);
  const label = btn.querySelector('.mic-label');
  if (label) label.textContent = recording ? 'Finish' : 'Dictate';
  updateMenu();
  btn.title = recording ? 'Stop recording and transcribe' : 'Record voice → transcribes into the prompt';
}

async function startMicRecording() {
  if (micRecorder || live.active) return;
  const ticket = epoch;
  if (!(await api.getElevenLabsKeyPresent()).present) {
    openSettings('voice');
    setReply('Add an ElevenLabs key for dictation.');
    return;
  }
  if (ticket !== epoch) return;
  stopTts();
  if (!navigator.mediaDevices?.getUserMedia) {
    setReply('Microphone not available in this environment.');
    return;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    if (ticket !== epoch || live.active || micRecorder) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }
    micStream = stream;
  } catch (e) {
    setReply('Mic access denied. Allow in System Settings → Privacy & Security → Microphone, then restart.');
    return;
  }
  micChunks = [];
  micMime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
    ? 'audio/webm;codecs=opus'
    : MediaRecorder.isTypeSupported('audio/mp4')
      ? 'audio/mp4'
      : 'audio/webm';
  micRecorder = new MediaRecorder(micStream, { mimeType: micMime });
  micRecorder.ondataavailable = (e) => {
    if (e.data?.size) micChunks.push(e.data);
  };
  micRecorder.onstop = onMicStopped;
  micRecorder.start();
  updateMicBtn(true);
  setReply('Recording · Choose Finish to transcribe.');
}

async function onMicStopped() {
  const ticket = epoch;
  const stream = micStream;
  micStream = null;
  micRecorder = null;
  updateMicBtn(false);
  if (stream) stream.getTracks().forEach((t) => t.stop());
  const chunks = micChunks;
  micChunks = [];
  if (!chunks.length) {
    setReply('No audio captured.');
    return;
  }
  setReply('Transcribing…');
  const blob = new Blob(chunks, { type: micMime });
  const buf = await blob.arrayBuffer();
  if (ticket !== epoch) return;
  const r = await window.glass.transcribeAudio({ audioBuffer: buf, mimeType: micMime });
  if (ticket !== epoch) return;
  if (!r.ok) {
    setReply(r.error || 'Transcription failed');
    return;
  }
  const promptEl = $('prompt');
  if (promptEl) {
    const existing = (promptEl.value || '').trim();
    promptEl.value = existing ? `${existing} ${r.text}` : r.text;
    promptEl.focus();
    promptEl.selectionStart = promptEl.selectionEnd = promptEl.value.length;
    syncPromptSize();
  }
  setReply('Transcribed.');
}

function stopMicRecording() {
  if (!micRecorder) return;
  try {
    micRecorder.stop();
  } catch {}
}

// ——— Agent settings: tools + audit log ———

async function loadTools() {
  const list = $('toolList');
  if (!list) return;
  const r = await window.glass.listTools();
  if (!r?.ok || !r.tools?.length) {
    list.innerHTML = '<li class="model-empty">No tools registered yet.</li>';
    return;
  }
  list.innerHTML = r.tools
    .map((t) => {
      const policy = t.policy || '';
      const opts = (val, label) =>
        `<option value="${val}" ${policy === val ? 'selected' : ''}>${label}</option>`;
      return `<li class="tool-row" data-id="${escapeHtml(t.id)}">
      <span class="tool-id">${escapeHtml(t.id)}</span>
      <span class="tool-effect" data-effect="${escapeHtml(t.effect)}">${escapeHtml(t.effect)}</span>
      ${
        t.locked
          ? t.id === 'astra.desktop'
            ? '<span>Toolbar mode</span>'
            : '<span>Ask first</span>'
          : `<select class="tool-policy" aria-label="Policy for ${escapeHtml(t.id)}" data-id="${escapeHtml(t.id)}">
        <option value="" ${!policy ? 'selected' : ''}>Default</option>
        ${opts('auto', 'Automatic')}
        ${opts('prompt', 'Ask first')}
        ${opts('always-prompt', 'Always ask')}
      </select>`
      }
    </li>`;
    })
    .join('');
}

// ——— Agent Control Plane (Astra MCP server) ———

function renderAcpSnippets(port, token) {
  const url = `http://127.0.0.1:${port}/`;
  const t = token || '<paste-token-here>';
  $('acpSnippetClaude').textContent = JSON.stringify(
    {
      mcpServers: {
        astraone: {
          type: 'http',
          url,
          headers: { Authorization: `Bearer ${t}` },
        },
      },
    },
    null,
    2,
  );
  $('acpSnippetCodex').textContent =
    `[mcp_servers.astraone]\n` +
    `url = "${url}"\n` +
    `bearer_token_env_var = "ASTRAONE_TOKEN"\n` +
    `# Set ASTRAONE_TOKEN in the environment that starts Codex.\n`;
  $('acpSnippetGeneric').textContent =
    `URL:        ${url}\n` +
    `Header:     Authorization: Bearer ${t}\n` +
    `Transport:  Streamable HTTP (MCP 2025-06-18)\n` +
    `Binding:    127.0.0.1 only — never expose beyond loopback`;
}

function renderAcpToolList(tools) {
  const host = $('acpToolList');
  if (!host) return;
  host.innerHTML = tools
    .map(
      (t) => `
    <div class="acp-tool-row">
      <span class="acp-tool-name">${escapeHtml(t.name)}</span>
      <span class="tool-effect" data-effect="${escapeHtml(t.effect)}">${escapeHtml(t.effect)}</span>
      <label class="acp-toggle"><input type="checkbox" class="pill-toggle acp-tool-toggle" data-name="${escapeHtml(t.name)}" ${t.enabled ? 'checked' : ''} /></label>
      <div class="acp-tool-desc">${escapeHtml(t.description)}</div>
    </div>
  `,
    )
    .join('');
}

async function loadAcpStatus() {
  const r = await window.glass.getAstraServerStatus();
  if (!r?.ok) return;
  const enabledToggle = $('acpEnabled');
  if (enabledToggle) enabledToggle.checked = Boolean(r.enabled);
  const chip = $('acpStatusChip');
  if (chip) {
    if (r.running) {
      chip.dataset.state = 'on';
      chip.textContent = 'RUNNING';
    } else if (r.enabled) {
      chip.dataset.state = 'error';
      chip.textContent = 'ENABLED · NOT RUNNING';
    } else {
      chip.dataset.state = 'off';
      chip.textContent = 'OFF';
    }
  }
  const showWhenEnabled = ['acpEndpoint', 'acpTokenRow', 'acpSnippets', 'acpToolList'];
  for (const id of showWhenEnabled) {
    const el = $(id);
    if (el) el.hidden = !r.enabled;
  }
  $('codexSetup').hidden = !r.running;
  if (r.running) $('copyCodex').dataset.port = r.port;
  if (r.enabled) {
    $('acpEndpoint').textContent = `http://127.0.0.1:${r.port}/  (loopback only)`;
    renderAcpToolList(r.tools || []);
    // Snippets render with placeholder token; full token only appears after Reveal.
    renderAcpSnippets(r.port, null);
  }
}

// ——— MCP server management ———

async function loadMcpServers() {
  const host = $('mcpServers');
  if (!host) return;
  const r = await window.glass.listMcpServers();
  const servers = (r?.ok && r.servers) || [];
  $('addAside').hidden = servers.some((s) => s.id === 'aside');
  if (!servers.length) {
    host.innerHTML =
      '<p class="model-hint">No MCP servers yet. Add Aside or configure a local or remote server.</p>';
    return;
  }
  // Detect the common gotcha: connected servers with zero registered tools.
  const connectedNoTools = servers.filter(
    (s) => s.status === 'connected' && (s.discoveredTools || []).every((t) => !t.registered),
  );
  const banner = connectedNoTools.length
    ? `<div class="mcp-banner">⚠ ${connectedNoTools.length} connected MCP server${connectedNoTools.length > 1 ? 's have' : ' has'} no tools registered yet. The agent can't call them until you click <strong>Register all</strong> (or pick individual tools) on each server below.</div>`
    : '';
  host.innerHTML = banner + servers.map(renderMcpServerCard).join('');
}

function renderMcpServerCard(s) {
  const isHttp = s.type === 'http';
  const isConnected = s.status === 'connected';
  const isConnecting = s.status === 'connecting';
  const cardClass = isConnected
    ? 'is-connected'
    : isConnecting
      ? 'is-connecting'
      : s.status === 'error'
        ? 'is-error'
        : '';

  // Body lines differ per transport.
  let body = '';
  let warn = '';
  if (isHttp) {
    body = `<div class="mcp-server-cmd">${escapeHtml(s.config.url || '')}</div>`;
    const authLine = s.hasBearerToken
      ? `<div class="mcp-server-meta">🔒 Authorization: Bearer <code>•••••</code> · <button type="button" class="link-btn" data-mcp-action="edit-auth" data-id="${escapeHtml(s.id)}">edit</button></div>`
      : `<div class="mcp-server-meta">No auth header set · <button type="button" class="link-btn" data-mcp-action="edit-auth" data-id="${escapeHtml(s.id)}">add bearer token</button></div>`;
    body += authLine;
    // additional headers (non-Authorization) summarized
    const headerKeys = Object.keys(s.config.headers || {}).filter((k) => k.toLowerCase() !== 'authorization');
    if (headerKeys.length) {
      body += `<div class="mcp-server-meta">Headers: ${headerKeys.map(escapeHtml).join(', ')}</div>`;
    }
    if (!/^https:/i.test(s.config.url || '')) {
      warn = `<div class="mcp-server-warn">⚠ URL is not HTTPS — traffic + bearer token will travel in plaintext.</div>`;
    }
  } else {
    const cmd = `${escapeHtml(s.config.command || '')} ${escapeHtml((s.config.args || []).join(' '))}`.trim();
    body = `<div class="mcp-server-cmd">${cmd}</div>`;
    if (s.isAbsoluteCommand === false) {
      warn = `<div class="mcp-server-warn">⚠ Command is not an absolute path — packaged builds may not resolve it. Prefer the full path (e.g. /opt/homebrew/bin/npx).</div>`;
    }
  }

  const errBlock = s.lastError ? `<div class="mcp-server-error">${escapeHtml(s.lastError)}</div>` : '';
  const connectBtn = isConnected
    ? `<button type="button" class="pill-btn" data-mcp-action="disconnect" data-id="${escapeHtml(s.id)}">Disconnect</button>`
    : `<button type="button" class="pill-btn pill-btn-primary" data-mcp-action="connect" data-id="${escapeHtml(s.id)}" ${isConnecting ? 'disabled' : ''}>Connect</button>`;
  const unregistered = isConnected ? (s.discoveredTools || []).filter((t) => !t.registered).length : 0;
  const refreshBtn = isConnected
    ? `<button type="button" class="pill-btn" data-mcp-action="refresh" data-id="${escapeHtml(s.id)}">↻ Refresh tools</button>`
    : '';
  const addAllBtn =
    isConnected && unregistered > 0
      ? `<button type="button" class="pill-btn pill-btn-primary" data-mcp-action="add-all" data-id="${escapeHtml(s.id)}" title="Add every discovered tool from this server to the registry">＋ Register all (${unregistered})</button>`
      : '';
  const toolsBlock = isConnected ? renderMcpToolList(s) : '';
  const transportBadge = isHttp
    ? '<span class="mcp-transport-badge" data-t="http">HTTP</span>'
    : '<span class="mcp-transport-badge" data-t="stdio">stdio</span>';

  return `<div class="mcp-server-card ${cardClass}" data-id="${escapeHtml(s.id)}">
    <div class="mcp-server-head">
      <span class="mcp-server-id">${escapeHtml(s.id)}</span>
      ${transportBadge}
      <span class="mcp-server-status" data-status="${escapeHtml(s.status)}">${escapeHtml(s.status)}</span>
    </div>
    ${body}
    ${warn}
    ${errBlock}
    <div class="mcp-server-actions">
      ${connectBtn}
      ${addAllBtn}
      ${refreshBtn}
      <button type="button" class="pill-btn pill-btn-danger" data-mcp-action="remove" data-id="${escapeHtml(s.id)}">Remove</button>
    </div>
    ${toolsBlock}
  </div>`;
}

function renderMcpToolList(s) {
  const tools = s.discoveredTools || [];
  if (!tools.length) return '<p class="model-hint">No tools discovered.</p>';
  const rows = tools.map((t) => renderMcpToolRow(s.id, t)).join('');
  return `<ul class="mcp-tool-list">${rows}</ul>`;
}

function renderMcpToolRow(serverId, t) {
  const effectBadge = `<span class="tool-effect" data-effect="${escapeHtml(t.effect)}">${escapeHtml(t.effect)}</span>`;
  const action = t.registered
    ? `<button type="button" class="pill-btn" data-mcp-action="unregister" data-server="${escapeHtml(serverId)}" data-tool="${escapeHtml(t.name)}">Unregister</button>`
    : `<button type="button" class="pill-btn pill-btn-primary" data-mcp-action="register" data-server="${escapeHtml(serverId)}" data-tool="${escapeHtml(t.name)}">Add to registry</button>`;
  const warnings = (t.warnings || [])
    .slice(0, 6)
    .map(
      (w) =>
        `<span class="badge" data-severity="${escapeHtml(w.severity)}" title="${escapeHtml(w.message)}">${escapeHtml(w.kind)}</span>`,
    )
    .join('');
  const desc = t.description ? `<div class="mcp-tool-desc">${escapeHtml(t.description)}</div>` : '';
  return `<li class="mcp-tool-row">
    <div class="mcp-tool-row-head">
      <span class="mcp-tool-name">${escapeHtml(t.name)}</span>
      ${effectBadge}
      ${action}
    </div>
    ${desc}
    ${warnings ? `<div class="mcp-tool-warnings">${warnings}</div>` : ''}
  </li>`;
}

function parseRemoteMcpForm() {
  const id = ($('mcpRemoteId')?.value || '').trim();
  const url = ($('mcpRemoteUrl')?.value || '').trim();
  const bearerToken = ($('mcpRemoteBearer')?.value || '').trim();
  const headerLines = ($('mcpRemoteHeaders')?.value || '').split('\n');
  const headers = {};
  for (const line of headerLines) {
    const colon = line.indexOf(':');
    if (colon <= 0) continue;
    const k = line.slice(0, colon).trim();
    const v = line.slice(colon + 1).trim();
    if (k && k.toLowerCase() !== 'authorization') headers[k] = v;
  }
  return { id, type: 'http', url, bearerToken, headers, enabled: false };
}

function parseMcpForm() {
  const id = ($('mcpAddId')?.value || '').trim();
  const command = ($('mcpAddCommand')?.value || '').trim();
  const args = ($('mcpAddArgs')?.value || '')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  const envLines = ($('mcpAddEnv')?.value || '').split('\n');
  const env = {};
  for (const line of envLines) {
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const k = line.slice(0, eq).trim();
    const v = line.slice(eq + 1);
    if (k) env[k] = v;
  }
  return { id, type: 'stdio', command, args, env, enabled: false };
}

async function loadAuditLog() {
  const list = $('auditList');
  if (!list) return;
  const r = await window.glass.getAuditLog(20);
  $('activitySummary').textContent='';
  if (!r?.ok || !r.entries?.length) {
    list.innerHTML = '<li class="model-empty">No tool calls yet.</li>';
    return;
  }
  // Show newest first.
  const entries = [...r.entries].reverse();
  const desktop = entries.filter(e=>e.id==='astra.desktop');
  const proved = desktop.filter(e=>e.verified===true).length;
  const uncertain = desktop.filter(e=>e.verified===false).length;
  const failed = desktop.filter(e=>e.status!=='ok').length;
  if(desktop.length) $('activitySummary').textContent=desktop.length+' desktop calls · '+proved+' verified · '+uncertain+' unverified · '+failed+' stopped or failed';
  const reasons={missing:'Control not found',scope:'Check display scope',permission:'Check access',protected:'Protected control',ambiguous:'Multiple matches',changed:'Target changed',timeout:'Timed out',cancelled:'Cancelled',invalid:'Invalid request',uncertain:'Check before repeating',failed:'Action failed'};
  list.innerHTML = entries
    .map((e) => {
      let ts;
      try {
        ts = new Date(e.ts).toLocaleTimeString();
      } catch {
        ts = '—';
      }
      const label = String(e.action || e.id || '').replace(/([a-z])([A-Z])/g,'$1 $2');
      const outcome=e.outcome || (e.verified===true?'verified':e.verified===false?'unverified':e.status==='ok'?'completed':e.status);
      const hint = e.reason && Object.hasOwn(reasons,e.reason) ? reasons[e.reason] : outcome==='unverified'?'Check before repeating':'';
      const route = e.source==='live'?'Live':e.provider==='local'?'Local':e.provider||e.source||'';
      return `<li class="audit-row">
      <span class="audit-ts">${escapeHtml(ts)}</span>
      <span class="audit-id">${escapeHtml(label)}<em>${escapeHtml([route,hint].filter(Boolean).join(' · '))}</em></span>
      <span class="audit-status" data-status="${escapeHtml(outcome||'')}">${escapeHtml(outcome||'')} · ${Math.round(e.duration_ms || 0)}ms</span>
    </li>`;
    })
    .join('');
}

async function loadModels(force) {
  const meta = $('modelMeta');
  if (meta) meta.textContent = 'Loading model catalog from OpenRouter…';
  const r = await window.glass.listModels(force);
  if (!r.ok) {
    if (meta) meta.textContent = `Couldn't load models: ${r.error || 'unknown error'}.`;
    return;
  }
  modelCatalog = r.models || [];
  rebuildModelList();
  renderModelMeta(currentModelId);
}

function wireExternalLink(el) {
  if (!el) return;
  el.addEventListener('click', (e) => {
    e.preventDefault();
    const href = el.getAttribute('href');
    if (href) void window.glass.openExternal(href);
  });
}

function wire() {
  $('btnHide').addEventListener('click', () => window.glass.toggleVisibility());

  $('btnSettingsDone').onclick = () => ($('tools').hidden ? closeSettings() : guide.done());

  document.querySelectorAll('#about a').forEach(wireExternalLink);
  wireExternalLink($('linkOpenRouter'));
  wireExternalLink($('linkOpenRouterModels'));

  const searchInput = $('modelSearch');
  if (searchInput) {
    searchInput.addEventListener('input', () => rebuildModelList());
  }

  const modelListEl = $('modelList');
  if (modelListEl) {
    modelListEl.addEventListener('click', async (e) => {
      const row = e.target.closest('.model-row');
      if (!row) return;
      const id = row.dataset.id;
      if (!id) return;
      currentModelId = id;
      $('modelId').value = id;
      rebuildModelList();
      renderModelMeta(id);
    });
  }

  const filterEl = $('modelFilters');
  if (filterEl) {
    filterEl.addEventListener('click', (e) => {
      const btn = e.target.closest('.chip');
      if (!btn) return;
      modelFilter = btn.dataset.filter || 'all';
      for (const c of filterEl.querySelectorAll('.chip')) {
        c.classList.toggle('is-active', c === btn);
      }
      rebuildModelList();
    });
  }

  const refreshBtn = $('btnRefreshModels');
  if (refreshBtn) {
    refreshBtn.addEventListener('click', () => {
      refreshBtn.disabled = true;
      const original = refreshBtn.textContent;
      refreshBtn.textContent = '↻ Refreshing…';
      void loadModels(true).finally(() => {
        refreshBtn.disabled = false;
        refreshBtn.textContent = original;
      });
    });
  }

  // ——— ElevenLabs settings wiring ———

  const btnSaveEl = $('btnSaveElevenKey');
  if (btnSaveEl) {
    btnSaveEl.addEventListener('click', async () => {
      const v = $('elevenlabsKey').value.trim();
      const r = await window.glass.setElevenLabsKey(v);
      $('elevenlabsKey').value = '';
      setReply(r.saved ? 'ElevenLabs key saved.' : 'No change (enter a key to save).');
      await refreshState();
      if (r.saved) void loadVoices(true);
    });
  }

  const voiceSearch = $('voiceSearch');
  if (voiceSearch) voiceSearch.addEventListener('input', () => rebuildVoiceList());

  const voiceListEl = $('voiceList');
  if (voiceListEl) {
    voiceListEl.addEventListener('click', async (e) => {
      const row = e.target.closest('.model-row');
      if (!row) return;
      const id = row.dataset.vid;
      if (!id) return;
      currentVoiceId = id;
      await window.glass.setElevenLabsVoice(id);
      rebuildVoiceList();
      renderVoiceMeta(id);
    });
  }

  const voiceFiltersEl = $('voiceFilters');
  if (voiceFiltersEl) {
    voiceFiltersEl.addEventListener('click', (e) => {
      const btn = e.target.closest('.chip');
      if (!btn) return;
      voiceFilter = btn.dataset.vfilter || 'all';
      for (const c of voiceFiltersEl.querySelectorAll('.chip')) {
        c.classList.toggle('is-active', c === btn);
      }
      rebuildVoiceList();
    });
  }

  const refreshVoicesBtn = $('btnRefreshVoices');
  if (refreshVoicesBtn) {
    refreshVoicesBtn.addEventListener('click', () => {
      refreshVoicesBtn.disabled = true;
      const original = refreshVoicesBtn.textContent;
      refreshVoicesBtn.textContent = '↻ Refreshing…';
      void loadVoices(true).finally(() => {
        refreshVoicesBtn.disabled = false;
        refreshVoicesBtn.textContent = original;
      });
    });
  }

  $('systemVoice').onchange = () => {
    stopTts();
    updateVoiceHint();
  };
  $('personalVoiceAccess').onclick = () =>
    managePersonalVoice().catch(() => setReply('Check Personal Voice in Accessibility.'));
  window.addEventListener('focus', () => {
    if (
      !requestingVoice &&
      !$('voice').hidden &&
      !wizard() &&
      !$('settingsPanel').classList.contains('is-hidden') &&
      $('applyMacVoice').hidden
    )
      void loadSystemVoices();
  });
  async function saveReply(apply) {
    stopTts();
    const opts = await api.replyOptions({
      engine: $('replyEngine').value,
      voice: apply ? $('systemVoice').value : savedVoice,
      rate: $('systemRate').value,
    });
    const draft = $('systemVoice').value;
    renderReplyOptions(opts);
    if (!apply && opts.engine === 'system' && draft !== savedVoice) {
      $('systemVoice').value = draft;
      updateVoiceHint();
    }
  }
  $('applyMacVoice').onclick = () => saveReply(true);
  $('systemRate').onchange = $('replyEngine').onchange = () => saveReply(false);
  $('refreshMacVoices').onclick = loadSystemVoices;
  $('manageMacVoices').onclick = async () => {
    stopTts();
    const opened = await api.openMacVoices().catch(() => false);
    $('macVoiceHint').textContent = opened
      ? 'Open System voice details, download a voice, then refresh here.'
      : 'Open System Settings → Accessibility → Read & Speak → System voice, then refresh here.';
  };
  $('previewVoice').onclick = () =>
    speaking
      ? stopTts()
      : speakAnswer(
          'Hi, I’m Astra. What would you like to do next?',
          $('replyEngine').value === 'system'
            ? { voice: $('systemVoice').value, rate: $('systemRate').value }
            : undefined,
        );
  const ttsToggle = $('ttsAutoSpeak');
  if (ttsToggle) {
    ttsToggle.addEventListener('change', async () => {
      ttsAutoSpeak = ttsToggle.checked;
      if (!ttsAutoSpeak) stopTts();
      await window.glass.setTtsAutoSpeak(ttsToggle.checked);
    });
  }

  const btnMic = $('btnMic');
  if (btnMic) {
    btnMic.addEventListener('click', () => {
      if (micRecorder) stopMicRecording();
      else if (dictation === 'cloud') {
        speech.stop();
        void startMicRecording();
      } else {
        stopTts();
        speech.dictate(dictation === 'v3');
      }
    });
  }

  const btnSpeak = $('btnReplySpeak');
  if (btnSpeak) {
    btnSpeak.addEventListener('click', () => {
      if (live.active) return;
      if (speaking) stopTts();
      else {
        const text = $('replyBody')?.textContent || '';
        if (text.trim()) void speakAnswer(text);
      }
    });
  }

  const linkElKeys = $('linkElevenLabsKeys');
  if (linkElKeys) wireExternalLink(linkElKeys);

  // ——— Approval card + tool-event stream ———

  $('btnApprove')?.addEventListener('click', () => resolveApproval('approve'));
  $('btnApproveServer')?.addEventListener('click', () => resolveApproval('approve_server_session'));
  $('btnDeny')?.addEventListener('click', () => resolveApproval('deny'));

  document.addEventListener('keydown', (e) => {
    if (!pendingApproval) return;
    const meta = e.metaKey || e.ctrlKey;
    if (meta && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      resolveApproval('approve');
    }
    if (meta && e.key.toLowerCase() === 'n') {
      e.preventDefault();
      resolveApproval('deny');
    }
  });

  window.glass.onToolEvent(handleToolEvent);
  window.glass.onRequestApproval(showApprovalCard);

  // ——— Provider + Anthropic + tool policies ———

  $('toolList')?.addEventListener('change', async (e) => {
    const t = e.target;
    if (!t?.classList?.contains('tool-policy')) return;
    const id = t.dataset.id;
    const policy = t.value || null;
    await window.glass.setToolPolicy({ toolId: id, policy });
  });

  wireConnections();
  // ——— MCP server settings ———

  $('btnMcpAdd')?.addEventListener('click', async () => {
    const cfg = parseMcpForm();
    if (!cfg.id || !cfg.command) {
      setReply('Local MCP server needs an id and a command.');
      return;
    }
    const r = await window.glass.addMcpServer(cfg);
    if (!r?.ok) {
      setReply(r?.error || 'Could not add server');
      return;
    }
    $('mcpAddId').value = '';
    $('mcpAddCommand').value = '';
    $('mcpAddArgs').value = '';
    $('mcpAddEnv').value = '';
    $('mcpAddLocalForm').open = false;
    setReply(`Added local MCP server "${cfg.id}".`);
    await loadMcpServers();
    await loadTools();
  });

  $('btnMcpAddRemote')?.addEventListener('click', async () => {
    const cfg = parseRemoteMcpForm();
    if (!cfg.id || !cfg.url) {
      setReply('Remote MCP server needs an id and a URL.');
      return;
    }
    const r = await window.glass.addMcpServer(cfg);
    if (!r?.ok) {
      setReply(r?.error || 'Could not add server');
      return;
    }
    $('mcpRemoteId').value = '';
    $('mcpRemoteUrl').value = '';
    $('mcpRemoteBearer').value = '';
    $('mcpRemoteHeaders').value = '';
    setReply(`Added remote MCP server "${cfg.id}".`);
    await loadMcpServers();
    await loadTools();
  });

  $('mcpServers')?.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-mcp-action]');
    if (!btn) return;
    const action = btn.dataset.mcpAction;
    const id = btn.dataset.id;
    const serverId = btn.dataset.server;
    const toolName = btn.dataset.tool;
    btn.disabled = true;
    try {
      if (action === 'connect') {
        setReply(`Connecting to ${id}…`);
        const r = await window.glass.connectMcpServer(id);
        if (!r?.ok) setReply(`Connect failed: ${r?.error || 'unknown error'}`);
        else setReply(`Connected to ${id}.`);
      } else if (action === 'disconnect') {
        await window.glass.disconnectMcpServer(id);
        setReply(`Disconnected ${id}.`);
      } else if (action === 'refresh') {
        const r = await window.glass.refreshMcpTools(id);
        if (!r?.ok) setReply(`Refresh failed: ${r?.error || ''}`);
        else setReply(`Refreshed tools for ${id}.`);
      } else if (action === 'remove') {
        if (!confirm(`Remove MCP server "${id}"? Any registered tools from this server will be removed too.`))
          return;
        await window.glass.removeMcpServer(id);
        setReply(`Removed ${id}.`);
      } else if (action === 'register') {
        const r = await window.glass.registerMcpTool({ serverId, toolName });
        if (!r?.ok) setReply(`Register failed: ${r?.error || ''}`);
        else setReply(r.alreadyRegistered ? `${toolName} already registered.` : `Registered ${toolName}.`);
        await loadTools();
      } else if (action === 'add-all') {
        const serverR = await window.glass.listMcpServers();
        const srv = (serverR?.servers || []).find((s) => s.id === id);
        const pending = (srv?.discoveredTools || []).filter((t) => !t.registered);
        if (!pending.length) {
          setReply('Nothing to register.');
        } else {
          setReply(`Registering ${pending.length} tool${pending.length > 1 ? 's' : ''}…`);
          let added = 0;
          for (const t of pending) {
            const rr = await window.glass.registerMcpTool({ serverId: id, toolName: t.name });
            if (rr?.ok && !rr.alreadyRegistered) added += 1;
          }
          setReply(`Registered ${added} tool${added === 1 ? '' : 's'} from ${id}.`);
          await loadTools();
        }
      } else if (action === 'unregister') {
        await window.glass.unregisterMcpTool({ serverId, toolName });
        setReply(`Unregistered ${toolName}.`);
        await loadTools();
      } else if (action === 'edit-auth') {
        const value = window.prompt(
          `Bearer token for "${id}" (leave blank to clear). Saved in the local profile.`,
          '',
        );
        if (value === null) return; // user cancelled
        const r = await window.glass.updateMcpServerAuth({ id, bearerToken: value });
        if (r?.ok) setReply(value ? `Updated bearer token for ${id}.` : `Cleared bearer token for ${id}.`);
        else setReply(r?.error || 'Could not update auth');
      }
      await loadMcpServers();
    } finally {
      btn.disabled = false;
    }
  });

  // Auto-refresh server list on status events so connection states stay live.
  window.glass.onMcpStatus?.(() => {
    void loadMcpServers();
  });
  window.glass.onMcpRemoved?.(() => {
    void loadMcpServers();
  });

  // ——— Agent Control Plane (PR-D) ———

  $('acpEnabled')?.addEventListener('change', async (e) => {
    const enabled = e.target.checked;
    setReply(enabled ? 'Starting Astra MCP server…' : 'Stopping Astra MCP server…');
    const r = await window.glass.setAstraServerEnabled(enabled);
    if (!r?.ok) setReply(r?.error || 'Server toggle failed');
    else setReply(enabled ? `Astra MCP server running on 127.0.0.1:${r.port}` : 'Astra MCP server stopped.');
    await loadAcpStatus();
  });

  $('btnAcpReveal')?.addEventListener('click', async () => {
    const r = await window.glass.revealAstraServerToken();
    if (!r?.ok || !r.token) {
      setReply('No token to reveal — enable the server first.');
      return;
    }
    const display = $('acpTokenDisplay');
    if (display) {
      display.textContent = r.token;
      display.classList.add('is-revealed');
    }
    // Re-render snippets with the actual token in place.
    const status = await window.glass.getAstraServerStatus();
    if (status?.ok) renderAcpSnippets(status.port, r.token);
    setTimeout(async () => {
      if (display) {
        display.textContent = '••••••••••••••••';
        display.classList.remove('is-revealed');
      }
      // Re-render snippets back to placeholder.
      const s2 = await window.glass.getAstraServerStatus();
      if (s2?.ok) renderAcpSnippets(s2.port, null);
    }, 30_000);
  });

  $('btnAcpCopy')?.addEventListener('click', async () => {
    const r = await window.glass.revealAstraServerToken();
    if (!r?.ok || !r.token) {
      setReply('No token to copy — enable the server first.');
      return;
    }
    try {
      await navigator.clipboard.writeText(r.token);
      setReply("Token copied to clipboard (clear it from the clipboard when you're done).");
    } catch (e) {
      setReply('Copy failed: ' + (e?.message || e));
    }
  });

  $('btnAcpRotate')?.addEventListener('click', async () => {
    if (
      !window.confirm(
        'Rotate the Astra MCP server bearer token? Any agents using the current token must be updated with the new one.',
      )
    )
      return;
    setReply('Rotating token…');
    await window.glass.rotateAstraServerToken();
    setReply('Rotated. Reveal + Copy to get the new value.');
    await loadAcpStatus();
  });

  $('acpToolList')?.addEventListener('change', async (e) => {
    const t = e.target;
    if (!t?.classList?.contains('acp-tool-toggle')) return;
    await window.glass.setAstraServerToolEnabled({ name: t.dataset.name, enabled: t.checked });
  });

  // External agents calling astra_show_overlay_message land here.
  window.glass.onOverlayMessage?.((payload) => {
    if (payload?.text) noteIssue(payload.text);
  });

  const opacitySlider = $('pillOpacity');
  if (opacitySlider) {
    // Live preview as the user drags; persist on release to avoid spamming IPC.
    opacitySlider.addEventListener('input', () => {
      applyPillOpacity(Number(opacitySlider.value) / 100);
    });
    opacitySlider.addEventListener('change', () => {
      void window.glass.setPillOpacity(Number(opacitySlider.value) / 100);
    });
  }
}

let voicePhase = 'off',
  voiceEnabled = false,
  dictation = 'unified';
const compact = () => document.body.classList.contains('compact');
function compactView(on) {
  if (on && pendingApproval) return;
  if (on) closeMenus();
  const opening = !on && compact();
  document.body.classList.toggle('compact', on);
  if (!on) {
    attention = false;
    renderHistory();
  }
  if (!on) requestAnimationFrame(syncPromptSize);
  updateMenu(opening ? measurePillContentSize() : null);
  scheduleResizeToPill();
}
function updateMenu(openSize = null) {
  const labels = {
    standby: $('wakePhrase').value === 'short' ? 'Astra' : 'Hey Astra',
    conversation: 'Listening',
    once: 'Listening',
    dictate: 'Dictating',
    loading: 'Loading…',
  };
  const hearing = ['once', 'conversation', 'dictate'].includes(voicePhase);
  const running = document.body.classList.contains('busy');
  const awake = voicePhase !== 'off';
  const bypass = bypassEnabled;
  const sharing = live.active ? live.sharing : feed.active;
  const spec = catalog[activeProvider];
  const needsSetup = spec && !spec.local && !spec.cli && !spec.hasKey;
  $('menuState').textContent = live.active
    ? live.ready
      ? 'Live'
      : 'Connecting'
    : running
      ? 'Working'
      : hearing
        ? 'Listening'
        : bypass
          ? 'Bypass'
          : needsSetup
            ? 'Set up'
            : 'Ready';
  $('menuState').classList.toggle('needsSetup', !live.active && !!needsSetup);
  $('contextText').textContent = live.active
    ? live.ready
      ? live.sharing
        ? (live.viewOnly ? (preferences.privateApp ? 'Filtered apps' : 'Window') : displayName()) + ' → Google'
        : 'Mic → Google'
      : 'Gemini Live setup'
    : sharing
      ? feed.ready
        ? feed.viewOnly
          ? preferences.privateApp ? 'Filtered apps on request' : 'Selected view on request'
          : preferences.scope === 'all'
            ? 'All displays shared on request'
            : displayName() + ' on request'
        : 'Starting screen share…'
      : 'Screen sharing off';
  if (spec?.backup && !live.active) $('contextText').textContent += ' · Backup: ' + catalog[spec.backup].name;
  api.activity({
    docked: compact(),
    attention,
    liveBusy,
    liveHearing: liveBusy && captionSide === 'input',
    wakePulse,
    speaking,
    missing: attention && missingTarget,
    dictating: voicePhase === 'dictate',
    choosing: choosing?.count || 0,
    control: mode !== 'guide',
    openSize,
    settings: !$('settingsPanel').classList.contains('is-hidden'),
    working: running,
    sharing,
    screenReady: live.active ? live.sharing : feed.ready && !feed.viewOnly,
    wakeReady: voiceEnabled && voicePhase === 'standby',
    mic: !!(awake || live.hasAudio || micRecorder),
    liveReady: live.ready,
    listening: hearing && !speaking,
    bypass,
    live: !!live.active,
    approval: !!pendingApproval,
    modal: authorizing || $('disclosure').open,
  });
  updateDisplayLocks();
  $('providerChip').disabled = !!(running || pendingApproval || live.active || micRecorder);
  for (const b of document.querySelectorAll('#quickModes button'))
    b.disabled = !!(running || pendingApproval);
  $('wakeButton').setAttribute('aria-pressed', String(voiceEnabled));
  $('wakeButton').title = voiceEnabled
    ? 'Turn off hands-free listening'
    : 'Enable local hands-free listening';
  $('wakeButton').querySelector('span').textContent = labels.standby;
  $('wakeButton').disabled = !!(live.active || micRecorder);
  renderResume(spec);
  $('screen').disabled =
    live.active ||
    (!feed.active && running) ||
    !!(resumeOffer && (bypassEnabled || pendingApproval || switchingDisplay || authorizing || micRecorder));
  $('wakeEnabled').checked = voiceEnabled;
  $('speechBar').hidden = !awake;
  $('speechLabel').textContent =
    voicePhase === 'standby'
      ? 'On-device standby · Say “' + labels.standby + '”'
      : voicePhase === 'conversation'
        ? $('stayAwake').checked
          ? 'Listening until stopped · Say “Astra, go to sleep”'
          : 'Listening · Follow-ups for 20 seconds'
        : 'Parakeet · ' + (labels[voicePhase] || voicePhase);
  $('btnMic').classList.toggle('is-recording', voicePhase === 'dictate' || !!micRecorder);
  $('btnMic').querySelector('span').textContent =
    voicePhase === 'dictate' || micRecorder ? 'Finish' : 'Dictate';
  scheduleResizeToPill();
}
const speech = createSpeech({
  async cancel() {
    stopTts();
    const ticket = ++epoch;
    const previous = job;
    if (previous) {
      await api.cancelAgentRun();
      await previous.catch(() => {});
    }
    if (ticket !== epoch) return;
    job = null;
    document.body.classList.remove('busy');
    $('providerChip').disabled = $('btnSettings').disabled = $('mode').disabled = false;
    $('prompt').placeholder = 'What would you like to do?';
    setReply('Cancelled');
    updateMenu();
  },
  changed(phase, enabled) {
    if (phase === 'conversation' || phase === 'once') {
      wakePulse++;
      missingTarget = false;
    }
    voicePhase = phase;
    voiceEnabled = enabled;
    updateMenu();
  },
  async command(text, endpoint) {
    if (
      authorizing ||
      $('disclosure').open ||
      pendingApproval ||
      live.active ||
      !$('settingsPanel').classList.contains('is-hidden')
    ) {
      speech.standby();
      return;
    }
    stopTts();
    await send(text, endpoint);
    speech.extend();
    updateMenu();
  },
  dictation(text) {
    compactView(false);
    $('prompt').value = [$('prompt').value.trim(), text].filter(Boolean).join(' ');
    $('prompt').focus();
    syncPromptSize();
    setReply('Transcribed on this Mac');
  },
  fail: noteIssue,
});
let talkNow;
function setupVoice() {
  setChoices(
    $('wakePhrase'),
    [
      choice('hey', 'Hey Astra', 'Two words', 'audio-lines'),
      choice('short', 'Astra or Hey Astra', 'Either phrase', 'audio-lines'),
    ],
    'hey',
  );
  const save = () =>
    api.speechOptions({
      shortName: $('wakePhrase').value === 'short',
      stayAwake: $('stayAwake').checked,
      dictation,
    });
  const ready = api.speechOptions().then((options) => {
    speechModels = options;
    $('wakePhrase').value = options.shortName ? 'short' : 'hey';
    speech.phrase(options.shortName);
    $('stayAwake').checked = options.stayAwake;
    speech.followUps(options.stayAwake);
    dictation = options.dictation;
    $('dictationEngine').value = dictation;
    $('btnMic').title = dictation === 'cloud' ? 'Dictate with ElevenLabs' : 'Dictate locally with Parakeet';
    updateMenu();
  });
  $('stayAwake').onchange = () => {
    speech.followUps($('stayAwake').checked);
    save();
    updateMenu();
  };
  $('wakePhrase').onchange = () => {
    speech.phrase($('wakePhrase').value === 'short');
    save();
    updateMenu();
  };
  $('dictationEngine').onchange = () => {
    dictation = $('dictationEngine').value;
    $('btnMic').title = dictation === 'cloud' ? 'Dictate with ElevenLabs' : 'Dictate locally with Parakeet';
    save();
  };
  $('wakeEnabled').onchange = (e) => speech.enable(e.target.checked);
  $('wakeButton').onclick = () => speech.enable(!speech.enabled);
  $('micOff').onclick = () => speech.stop();
  $('collapse').onclick = () => {
    closeSettings();
    compactView(true);
  };
  talkNow = () => {
    if (live.active || micRecorder || pendingApproval) return;
    stopTts();
    closeSettings();
    speech.talk();
  };
  api.onTalk(talkNow);
  new MutationObserver(() => updateMenu()).observe(document.body, {
    attributes: true,
    attributeFilter: ['class'],
  });
  return ready;
}

const guide = createAccessGuide({
  pickerMode: () => !!preferences.privateApp || preferences.scope === 'picker',
  $,
  api,
  fail: setReply,
  open: () => {
    if (preferences.setupStep === 'complete') openSettings('tools');
  },
  finish: () => (wizard() ? goStep('voice') : closeSettings()),
  running(key) {
    if (key === 'screen' && feed.active)
      return !feed.ready ? 'Starting…' : feed.viewOnly ? 'View only' : 'Sharing';
    if (key === 'microphone' && speech.enabled)
      return voicePhase === 'standby' ? 'Listening' : voicePhase === 'loading' ? 'Starting…' : voicePhase;
  },
  start(key, test = false) {
    if (switchingDisplay || job || pendingApproval || live.active || micRecorder) return;
    if (key === 'screen') {
      if (preferences.privateApp || preferences.scope === 'picker') return;
      if (
        preferences.scope === 'all'
          ? !preferences.allReady
          : !preferences.displays?.some((d) => d.id === preferences.displayId)
      )
        return setReply('Display disconnected. Choose a display to resume sharing.');
      if (feed.viewOnly) feed.stop();
      if (!feed.active) void feed.start(activeProvider, true, test);
    } else if (!speech.active) speech.enable(true);
  },
});
wire();
connect();
applyScreenAwareReplyCap();
Promise.all([setupVoice(), refreshState(), api.preferences()])
  .then(async ([, , prefs]) => {
    preferences = prefs;
    wireSettings();
    const ready = await guide.boot();
    if (prefs.setupStep === 'tools' && ready) goStep('voice');
    else if (prefs.setupStep !== 'complete') openSettings(prefs.setupStep, true);
    updateMenu();
  })
  .catch((e) => setReply(e.message));
syncPromptSize();
$('prompt').focus();
