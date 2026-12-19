'use strict';

// Auto-start only at launch, on a new grant or when explicitly enabled.
// Redrawing or rechecking the same grant must never undo a user's Stop.
function createAccessGuide({ $, api, open, finish, start, running, fail, pickerMode = () => false }) {
  const keys = ['screen', 'microphone', 'accessibility'];
  const rows = Array.from(document.querySelectorAll('[data-access]'));
  let state,
    selected,
    busy = false,
    stopped = false,
    polling,
    revision = 0;
  const skipped = new Set();
  const allowed = (key) => state[key] === 'granted' || (key === 'screen' && running(key) === 'Sharing');
  const next = () => keys.find((k) => !allowed(k) && !skipped.has(k) && !(k === 'screen' && pickerMode()));
  const visible = () => !$('settingsPanel').classList.contains('is-hidden') && !$('tools').hidden;
  function draw() {
    if (!state) return;
    $('macPermissions').hidden = false;
    $('accessTitle').textContent = keys.every(allowed) ? 'All allowed' : 'Connect your Mac';
    for (const el of document.querySelectorAll('[data-art]'))
      el.classList.toggle('ok', allowed(el.dataset.art));
    $('accessCount').textContent = keys.filter(allowed).length + ' of 3 allowed';
    $('autoAccess').checked = state.autoStart;
    $('accessBuild').textContent = 'v' + state.version + ' · ' + state.appPath;
    for (const row of rows) {
      const key = row.dataset.access;
      row.classList.toggle('granted', allowed(key));
      row.setAttribute('aria-current', selected === key ? 'step' : 'false');
      row.querySelector('strong').textContent =
        running(key) ||
        (allowed(key)
          ? 'Allowed ✓'
          : state[key] === 'restricted'
            ? 'Restricted'
            : skipped.has(key)
              ? 'Skipped'
              : key === 'screen' && pickerMode()
                ? 'Use picker'
                : 'Set up');
    }
    const name = state.name;
    const granted = selected && allowed(selected);
    const ready = !selected;
    const retry =
      granted && selected !== 'accessibility' && (!running(selected) || running(selected) === 'View only');
    const restricted = state[selected] === 'restricted';
    const ask = selected === 'microphone' && state.microphone === 'not-determined';
    const requestKey = selected === 'accessibility' && state.ax ? 'post' : selected;
    const requested = state.requested?.[requestKey];
    const canAsk = !granted && !requested && (selected === 'screen' || selected === 'accessibility');
    $('testScreen').hidden =
      selected !== 'screen' || granted || restricted || pickerMode() || !!running('screen');
    $('testScreen').disabled = busy;
    const steps = {
      screen: requested
        ? 'Open Settings and turn on ' +
          name +
          ' in Screen & System Audio Recording. If already on, try sharing. Choose Quit & Reopen if asked.'
        : 'Choose Allow screen access, then Allow in the Mac prompt. If already enabled, try sharing. AstraOne captures video only.',
      microphone: ask
        ? 'Click Allow in the microphone prompt. Parakeet listens on this Mac for your wake phrase. Choose Download if prompted.'
        : 'For voice commands, open Privacy & Security → Microphone and turn on ' + name + '.',
      accessibility:
        state.ax && !state.post
          ? 'Accessibility is on. Allow input for clicks and keystrokes, then reopen AstraOne if asked.'
          : 'For clicks, scrolling, typing and reading controls, enable ' +
            name +
            ' in Privacy & Security → Accessibility. Unlock with Touch ID or your password if asked.',
    };
    const text = ready
      ? keys.some((k) => !allowed(k))
        ? 'You can finish now. Select any skipped permission to set it up later.'
        : 'All three permissions are allowed. Close setup to use voice commands.'
      : restricted
        ? 'Your Mac restricts this permission. Contact your administrator or skip this step.'
        : retry
          ? selected === 'screen'
            ? 'Screen Recording is allowed. Start the selected display stream, or restart AstraOne if access just changed.'
            : 'Microphone access is allowed. Start on-device listening and choose Download if prompted.'
          : granted
            ? 'This permission is allowed. You can manage it under Privacy & Security.'
            : steps[selected];
    if ($('accessText').textContent !== text) $('accessText').textContent = text;
    $('accessSkip').hidden = ready;
    $('accessSkip').textContent = granted ? 'Back' : 'Skip for now';
    $('accessNext').disabled = busy || restricted;
    $('accessNext').textContent = ready
      ? 'Continue'
      : retry
        ? selected === 'screen'
          ? 'Start sharing'
          : 'Start listening'
        : ask
          ? 'Allow microphone'
          : canAsk
            ? selected === 'screen'
              ? 'Allow screen access'
              : state.ax
                ? 'Allow input'
                : 'Allow accessibility'
            : 'Open Settings ↗';
    $('accessNext').onclick = () => {
      if (ready) return done();
      if (retry) {
        start(selected);
        selected = next();
        draw();
        return;
      }
      void check(ask || canAsk ? selected : 'settings:' + selected);
    };
  }
  async function check(action) {
    if (busy || (!action && !visible())) return;
    const id = ++revision;
    busy = !!action && action !== 'return';
    if (busy) $('accessNext').disabled = $('autoAccess').disabled = true;
    try {
      const current = await api.permissions(action);
      if (!current || revision !== id) return;
      const prev = state;
      state = current;
      if (action === 'enableAuto') stopped = false;
      const fresh = (key) => allowed(key) && prev?.[key] !== 'granted';
      if (
        !selected ||
        (allowed(selected) && prev?.[selected] !== 'granted') ||
        (prev?.[selected] === 'granted' && !allowed(selected))
      )
        selected = next();
      if (action === 'boot' && !state.dismissed && next() && !stopped) open();
      if (state.autoStart && !stopped && (action === 'boot' || action === 'return' || visible())) {
        for (const key of ['screen', 'microphone']) {
          if (
            state[key] === 'granted' &&
            (action === 'enableAuto' || action === 'boot' || (prev && fresh(key)))
          )
            start(key);
        }
      }
      return !next();
    } catch (e) {
      fail(e.message);
    } finally {
      if (revision === id) {
        busy = false;
        $('autoAccess').disabled = false;
        draw();
      }
    }
  }
  function watch() {
    clearInterval(polling);
    if (!visible()) return;
    if (selected === 'screen' && pickerMode()) selected = next();
    void check();
    polling = setInterval(() => check(), 1200);
  }
  function done() {
    if (state && !state.dismissed) api.permissions('dismiss').catch((e) => fail(e.message));
    finish();
  }
  for (const row of rows)
    row.onclick = () => {
      selected = row.dataset.access;
      skipped.delete(selected);
      draw();
    };
  for (const button of document.querySelectorAll('[data-pane]')) {
    button.onclick = () => {
      selected = button.dataset.pane;
      skipped.delete(selected);
      draw();
      api.permissions('settings:' + selected).catch((e) => fail(e.message));
    };
  }
  $('testScreen').onclick = () => start('screen', true);
  $('accessSkip').onclick = () => {
    if (!allowed(selected)) skipped.add(selected);
    selected = next();
    draw();
  };
  $('accessCheck').onclick = () => check('check');
  $('accessReveal').onclick = () => check('reveal');
  $('accessRestart').onclick = () => check('restart');
  $('autoAccess').onchange = (e) => check(e.target.checked ? 'enableAuto' : 'disableAuto');
  window.addEventListener('focus', () => {
    if (state) void check('return');
  });
  return {
    boot: () => check('boot'),
    watch,
    done,
    stop() {
      stopped = true;
      revision++;
      busy = false;
      $('autoAccess').disabled = false;
      clearInterval(polling);
    },
  };
}
