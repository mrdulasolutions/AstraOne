'use strict';
let authorizing = false,
  preferences = {},
  speechModels = {},
  historyExpanded = false;
const wizard = () => $('settingsPanel').classList.contains('wizard');
const steps = ['models', 'tools', 'voice'];
function describeModel(spec, id) {
  $('artLogo').src = providerLogo(id);
  $('artLogo').dataset.logo = id;
  $('artName').textContent = spec.name;
  $('modelIntro').textContent = spec.local
    ? 'Requests and shared frames go to your local ' + spec.name + ' server.'
    : 'When you ask, ' +
      spec.name +
      ' receives your request, recent messages, tool results and a frame from any shared display. Idle frames stay on this Mac.';
}
function displayOptions() {
  for (const key of ['pointer', 'follow', 'annotations', 'showMarks', 'continuity']) $(key).checked = preferences[key];
  $('follow').disabled = !preferences.pointer;
  $('showMarks').disabled = !preferences.annotations;
  for (const b of document.querySelectorAll('[data-speed]')) {
    b.disabled = !preferences.pointer;
    b.setAttribute('aria-pressed', String(b.dataset.speed === preferences.speed));
  }
  for (const b of document.querySelectorAll('[data-scope]')) {
    b.hidden = b.dataset.scope === 'picker' && !preferences.picker;
    b.disabled = !!preferences.privateApp;
    if (b.dataset.scope === 'primary') b.textContent = preferences.privateApp ? 'Filtered apps' : 'Entire screen';
    b.setAttribute(
      'aria-pressed',
      String(b.dataset.scope === (preferences.scope === 'all' ? 'primary' : preferences.scope)),
    );
  }
  const picker = preferences.scope === 'picker';
  renderDisplays();
  $('scopeNote').textContent = picker
    ? 'Start sharing manually and choose a single window in the Mac picker. Desktop actions are off for picker sessions.'
    : 'Shares your whole selected display, including notifications. Change this anytime in Privacy.';
  if (preferences.scope === 'all')
    $('scopeNote').textContent = preferences.allReady
      ? 'All ' +
        preferences.displays.length +
        ' displays share one live view, including notifications. Connecting another display stops sharing.'
      : 'Displays changed. Select All displays again to confirm the connected screens.';
  $('autoNote').textContent = picker
    ? 'The microphone listens locally. You choose a window each time you share.'
    : 'Once allowed, the display streams locally and Parakeet listens for your wake phrase. Your model receives frames with requests.';
  if (preferences.privateApp) {
    $('scopeNote').textContent = 'Private app filter on. Only permitted app windows appear. Desktop control is off.';
    $('autoNote').textContent = 'Start private app sharing manually. Voice can still listen on launch.';
  }
  $('version').textContent = 'Version ' + preferences.version;
}
async function changeOptions(changes) {
  const stop = changes.scope && changes.scope !== preferences.scope;
  preferences = await api.preferences(changes);
  if (stop) {
    previousDisplayTurn = historyTurns.at(-1);
    feed.stop();
  }
  displayOptions();
  if (Object.hasOwn(changes, 'continuity')) void workspacePage.refresh();
}
function engines() {
  for (const b of document.querySelectorAll('[data-engine]')) {
    const id = b.dataset.engine;
    const selected = id === dictation;
    b.setAttribute('aria-pressed', String(selected));
    const state =
      id === 'cloud'
        ? $('elevenlabsKey').placeholder.includes('saved')
          ? 'Connected'
          : 'Key needed'
        : speechModels[id]
          ? 'Installed'
          : id === 'unified'
            ? '666 MB'
            : '674 MB';
    b.querySelector('strong').textContent = state + (selected ? '  ✓' : '');
  }
  $('voiceNote').textContent =
    dictation === 'cloud'
      ? 'Cloud dictation requires a key in Voice settings. Wake detection stays local.'
      : speechModels[dictation]
        ? 'Your dictation model is installed on this Mac.'
        : 'AstraOne asks before downloading a missing model on first use.';
}
function setupPage(page) {
  if (page === 'benchmark') benchmarkPage.open(catalog);
  else benchmarkPage.close();
  $('scope' + (wizard() ? 'Setup' : 'Home')).append($('scopePanel'));
  displayOptions();
  if (page === 'voice') {
    if (!wizard()) void loadSystemVoices();
    engines();
    api.speechOptions().then((s) => {
      speechModels = s;
      engines();
    });
  }
  if (!wizard()) return;
  const index = steps.indexOf(page);
  for (const el of document.querySelectorAll('[data-step]')) {
    el.setAttribute('aria-current', el.dataset.step === page ? 'step' : 'false');
    const i = steps.indexOf(el.dataset.step);
    el.textContent = (i < index ? '✓' : i + 1) + '  ' + ['Agent', 'Permissions', 'Voice'][i];
  }
  $('backStep').hidden = index === 0;
  $('skipStep').hidden = index === 2;
  $('nextStep').textContent = index === 2 ? 'Finish setup' : index === 0 ? 'Use model & continue' : 'Continue';
}
function goStep(step) {
  if (!steps.includes(step)) return;
  openSettings(step, true);
  void changeOptions({ setupStep: step });
}
async function completeSetup() {
  await changeOptions({ setupStep: 'complete' });
  await api.permissions('dismiss');
  closeSettings();
  setReply('');
}
let switchingDisplay = false;
function displayName() {
  if (preferences.scope === 'all') return 'All displays';
  if (preferences.scope === 'picker') return 'Selected window';
  return preferences.displays?.find((d) => d.id === preferences.displayId)?.label || 'Selected display';
}
function updateDisplayLocks() {
  const disabled = !!(switchingDisplay || job || pendingApproval || (live.active && !live.canSwitchDisplay));
  $('menuDisplay').disabled = $('settingsDisplay').disabled = disabled;
}
async function switchDisplay(value) {
  const all = value === 'all';
  if (!value || switchingDisplay || job || pendingApproval || (live.active && !live.canSwitchDisplay)) {
    renderDisplays();
    return;
  }
  if (
    all
      ? preferences.scope === 'all' && preferences.allReady
      : preferences.scope === 'primary' && preferences.displayId === Number(value)
  )
    return;
  const selection = all
    ? { scope: 'all', allDisplayIds: preferences.displays.map((d) => d.id) }
    : { displayId: Number(value) };
  const resumeLive = live.canSwitchDisplay;
  const resumeFeed = feed.active && !feed.viewOnly;
  const control = mode !== 'guide';
  const ticket = epoch;
  switchingDisplay = true;
  updateDisplayLocks();
  try {
    // Close the old media and conversation before changing the coordinate space.
    // A new Live session prevents previous monitor frames influencing new actions.
    if (live.active) live.stop();
    feed.stop();
    previousDisplayTurn = historyTurns.at(-1);
    await changeOptions(selection);
    if (epoch !== ticket) return;
    if (resumeLive) await live.start(true, control);
    else if (resumeFeed) await feed.start(activeProvider, true);
  } catch (e) {
    setReply(e.message);
    renderDisplays();
  } finally {
    switchingDisplay = false;
    updateMenu();
  }
}
function renderDisplays() {
  if (!preferences.displays) return;
  const all = preferences.scope === 'all';
  const missing = all
    ? !preferences.allReady
    : !preferences.displays.some((d) => d.id === preferences.displayId);
  const picker = preferences.scope === 'picker';
  $('displayRow').hidden = picker || (!missing && preferences.displays.length < 2);
  $('settingsDisplayRow').hidden = picker;
  for (const selector of [$('menuDisplay'), $('settingsDisplay')]) {
    const screens = preferences.displays.map((d, i) => {
      const duplicate = preferences.displays.some((other) => d.id !== other.id && other.label === d.label);
      return choice(
        d.id,
        d.label + (duplicate ? ' · ' + (i + 1) : ''),
        'Display ' + (i + 1) + (d.primary ? ' · Main · ' : ' · ') + d.resolution,
        'monitor',
      );
    });
    if (screens.length > 1 && !preferences.privateApp)
      screens.push(choice('all', 'All displays', screens.length + ' screens', 'panels-top-left'));
    if (missing) screens.push(new Option('Disconnected · Choose display', ''));
    setChoices(selector, screens, missing ? '' : all ? 'all' : String(preferences.displayId));
    selector.onchange = () => switchDisplay(selector.value);
  }
}
function wireSettings() {
  api.onDisplays(({ displays, interrupted, allReady }) => {
    preferences.displays = displays;
    preferences.allReady = allReady;
    displayOptions();
    if (interrupted) resumeOffer = null;
    updateMenu();
    if (interrupted) {
      previousDisplayTurn = historyTurns.at(-1);
      setReply('Display changed. Select your display and start sharing again.');
    }
  });

  displayOptions();
  for (const key of ['pointer', 'follow', 'annotations', 'showMarks', 'continuity'])
    $(key).onchange = () => changeOptions({ [key]: $(key).checked });
  for (const b of document.querySelectorAll('[data-speed]'))
    b.onclick = () => changeOptions({ speed: b.dataset.speed });
  for (const b of document.querySelectorAll('[data-scope]'))
    b.onclick = () => {
      if (b.getAttribute('aria-pressed') !== 'true') void changeOptions({ scope: b.dataset.scope });
    };
  for (const b of document.querySelectorAll('[data-engine]'))
    b.onclick = () => {
      $('dictationEngine').value = b.dataset.engine;
      $('dictationEngine').dispatchEvent(new Event('change'));
      engines();
    };
  for (const b of document.querySelectorAll('[data-step]')) b.onclick = () => goStep(b.dataset.step);
  $('nextStep').onclick = () => {
    if (!$('models').hidden) return $('saveProvider').click();
    if (!$('tools').hidden) return goStep('voice');
    void completeSetup();
  };
  $('skipStep').onclick = () => {
    if (!$('models').hidden) configureProvider(activeProvider);
    goStep(!$('models').hidden ? 'tools' : 'voice');
  };
  $('backStep').onclick = () => goStep(!$('voice').hidden ? 'tools' : 'models');
  $('exitSetup').onclick = () => {
    closeSettings();
    compactView(true);
  };
  $('runSetup').onclick = () => goStep('models');
  $('reviewAccess').onclick = () => selectPage('tools');
  $('settingsMessage').onclick = () => {
    $('settingsMessage').hidden = true;
  };
  $('menuQuit').onclick = () => api.quit();
  $('openHistory').onclick = $('allRecent').onclick = () => {
    if (!historyTurns.length) return setReply('Your recent requests appear here during this session.');
    historyExpanded = !historyExpanded;
    renderHistory();
    $('recents').scrollIntoView({ block: 'nearest' });
  };
}
function renderHistory() {
  const prompts = historyTurns.filter((t) => t.role === 'user').reverse();
  $('recents').hidden = !prompts.length;
  $('allRecent').hidden = prompts.length <= 2;
  $('allRecent').textContent = historyExpanded ? 'Show less' : 'See all';
  $('recentList').replaceChildren(
    ...prompts.slice(0, historyExpanded ? 4 : 2).map((t) => {
      const button = document.createElement('button');
      const span = document.createElement('span');
      span.textContent = t.content;
      button.append(span);
      button.title = 'Edit this request';
      button.onclick = () => {
        $('prompt').value = t.content;
        $('prompt').focus();
        syncPromptSize();
      };
      return button;
    }),
  );
}
function menuAction(action) {
  if (action === 'blur' || action === 'dismiss') {
    if (authorizing) return;
    if (pendingApproval || $('disclosure').open || micRecorder) return;
    if (action === 'blur' && (job || live.active || !$('settingsPanel').classList.contains('is-hidden')))
      return;
    $('collapse').click();
  } else if (action === 'ask') {
    compactView(false);
    if (!pendingApproval && !$('settingsPanel').classList.contains('is-hidden')) closeSettings();
    if (!pendingApproval) $('prompt').focus();
  } else if (action === 'settings') openSettings('general');
  else if (action === 'permissions') openSettings('tools');
  else if (action === 'setup') goStep('models');
  else if (action === 'pointer') void changeOptions({ pointer: !preferences.pointer });
  else if (action === 'wake') $('wakeButton').click();
  else if (action === 'screen') $('screen').click();
  else if (action === 'startLive') {
    if (live.active || $('disclosure').open || pendingApproval || job || wizard()) return;
    compactView(false);
    closeSettings();
    $('btnLive').click();
  } else if (action === 'endLive') endLiveManually();
  else if (action === 'talk') talkNow();
}
function discloseLive() {
  const dialog = $('disclosure');
  $('disclosureTitle').textContent = 'Before Gemini Live starts';
  $('disclosureText').textContent =
    'Google receives continuous microphone audio, even during pauses. Sharing also sends a frame every second. Live replaces your current screen and voice session.';
  $('disclosureDetail').textContent = catalog.gemini?.hasKey
    ? 'Voice only turns off the screen and desktop actions. End Live stops both streams.'
    : 'Connect a Gemini key in Models to continue. Nothing is sent until you start Live.';
  if (bypassEnabled && catalog.gemini?.hasKey)
    $('disclosureDetail').textContent =
      'Full Bypass continues with display sharing. Voice only or a window ends Bypass.';
  $('privateChoice').hidden = !!preferences.privateApp || !preferences.picker || preferences.scope === 'picker';
  $('agree').textContent =
    preferences.scope === 'picker'
      ? 'Voice + window'
      : preferences.scope === 'all'
        ? 'Voice + all displays'
        : 'Voice + display';
  if (preferences.privateApp) {
    $('agree').textContent = 'Voice + filtered apps';
    if (catalog.gemini?.hasKey)
      $('disclosureDetail').textContent = 'The private app filter applies to video. Desktop tools are off. Voice only skips video.';
  }
  dialog.returnValue = 'cancel';
  dialog.showModal();
  updateMenu();
  return new Promise((resolve) =>
    dialog.addEventListener(
      'close',
      () => {
        updateMenu();
        resolve(dialog.returnValue);
      },
      { once: true },
    ),
  );
}
async function pickWindow() {
  await api.setBypass(false);
  await changeOptions({ scope: 'picker' });
  closeSettings();
  if (!feed.active) toggleScreen();
}
