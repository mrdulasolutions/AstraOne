'use strict';

(() => {
  const host = document.getElementById('updates');
  const bridge = window.glass;
  if (!host || !bridge.updates) return;
  host.className = 'group';
  host.innerHTML = `
    <div class="setting">
      <span>Software updates<em id="updateStatus" role="status"></em></span>
      <button id="updateAction">Check now</button>
    </div>
    <div class="setting">
      <label for="updateMode">GitHub releases</label>
      <select id="updateMode"></select>
      <button id="viewRelease">View release ↗</button>
    </div>`;
  const status = document.getElementById('updateStatus');
  const action = document.getElementById('updateAction');
  const mode = document.getElementById('updateMode');
  const release = document.getElementById('viewRelease');
  let current;

  function render(state) {
    if (!current) {
      const choices = [choice('manual', 'Manual', 'Only when asked', 'hand')];
      if (state.automatic) choices.push(choice('check', 'Check automatically', 'Every 6 hours', 'orbit'));
      if (state.canInstall)
        choices.push(choice('download', 'Download automatically', 'Apply on quit', 'cloud'));
      setChoices(mode, choices, state.mode);
    }
    current = state;
    const { phase, latest, checkedAt, canDownload } = state;
    const checked = checkedAt
      ? new Date(checkedAt).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' })
      : '';
    const messages = {
      idle: state.automatic
        ? 'Choose when to check for stable releases.'
        : 'Background updates are off in development.',
      checking: 'Checking stable releases on GitHub…',
      current: 'Up to date · Latest release ' + latest + ' · ' + checked,
      available:
        'Version ' +
        latest +
        ' available.' +
        (canDownload ? ' Download to install on quit.' : ' See GitHub for downloads.'),
      downloading: 'Downloading and verifying ' + latest + '…',
      ready: 'Version ' + latest + ' will install when you quit.',
      restarting: 'Restarting AstraOne…',
      error: 'Could not check GitHub. Try again later.',
      'download-error': 'Download or signature check failed. Check for updates again.',
    };
    const needsNative = state.needsNative && !['downloading', 'ready', 'restarting'].includes(phase);
    status.textContent = needsNative && ['idle', 'current'].includes(phase)
      ? 'Running the Intel build through Rosetta. Get the Apple silicon DMG and replace AstraOne in Applications.'
      : messages[phase];
    mode.value = state.mode;
    mode.disabled = !state.automatic || ['checking', 'downloading', 'restarting'].includes(phase);
    release.hidden = !latest && !needsNative;
    release.textContent = needsNative ? 'Get native build ↗' : 'View release ↗';
    action.disabled = ['checking', 'downloading', 'restarting'].includes(phase);
    action.textContent =
      phase === 'ready' || phase === 'restarting'
        ? 'Restart now'
        : phase === 'available' && canDownload
          ? 'Download'
          : 'Check now';
    action.classList.toggle('primary', phase === 'ready' || (phase === 'available' && canDownload));
    const available = ['available', 'downloading', 'ready', 'download-error'].includes(phase);
    for (const button of document.querySelectorAll('#btnSettings, [data-page="about"]')) {
      button.classList.toggle('updateNotice', available);
    }
  }

  async function invoke(command, value) {
    try {
      render(await bridge.updates(command, value));
    } catch {
      if (current) render(current);
      status.textContent = 'Could not reach the updater. Try again.';
    }
  }
  mode.onchange = () => {
    if (
      mode.value === 'download' &&
      !window.confirm(
        'Check GitHub at startup and every six hours, download new releases automatically and install them on quit?',
      )
    ) {
      mode.value = current.mode;
      return;
    }
    void invoke('mode', mode.value);
  };
  release.onclick = () => invoke('releases');
  action.onclick = () => {
    if (current?.phase === 'ready') {
      if (window.confirm('Stop the current session and restart AstraOne to install the update?'))
        void invoke('restart');
    } else if (current?.phase === 'available' && current.canDownload) {
      if (window.confirm('Download AstraOne ' + current.latest + ' from GitHub and install it when you quit?'))
        void invoke('download');
    } else void invoke('check');
  };
  bridge.onUpdates(render);
  void invoke('state');
})();
