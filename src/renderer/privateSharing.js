'use strict';

const privateSharing = (() => {
  const host = $('privateSharing');
  host.innerHTML = `
    <h3>Private app sharing</h3>
    <div class="group">
      <div class="setting">
        <span>App filter<em id="privateStatus" role="status">Off</em></span>
        <select id="privateMode" aria-label="App filter"></select>
      </div>
      <div class="setting" id="privatePicker" hidden>
        <select id="privateApp" aria-label="Choose an app"></select>
        <button id="privateAdd">Exclude</button>
      </div>
      <div id="privateList" hidden></div>
      <div class="setting">
        <span><em id="privateNote"></em></span>
        <button id="privateApply" class="primary">Apply</button>
      </div>
    </div>`;
  const modePicker = $('privateMode');
  const appPicker = $('privateApp');
  const submit = $('privateApply');
  const status = $('privateStatus');
  let apps = new Map(),
    excluded = new Set(),
    epoch = 0,
    busy = false;
  function render() {
    const mode = modePicker.value;
    const one = mode === 'one';
    const except = mode === 'except';
    const permitted = !!appPicker.value && apps.has(appPicker.value) && !excluded.has(appPicker.value);
    $('privatePicker').hidden = !(one || except);
    $('privateAdd').hidden = !except;
    $('privateAdd').disabled = !permitted || excluded.size >= 64;
    const rows = $('privateList');
    rows.hidden = !except || !excluded.size;
    rows.replaceChildren();
    if (except) {
      for (const id of excluded) {
        const row = document.createElement('div');
        row.className = 'setting';
        const remove = document.createElement('button');
        remove.textContent = 'Remove';
        remove.onclick = () => {
          excluded.delete(id);
          render();
        };
        row.append(apps.get(id) || id, remove);
        rows.append(row);
      }
    }
    submit.disabled = busy || !mode || (one && !permitted) || (except && !excluded.size);
    $('privateNote').textContent =
      mode === 'off'
        ? 'Apply to end sharing and clear recent chat. The next share will use the selected screen or window.'
        : (one
            ? 'Only this app’s windows can appear, including covered windows. '
            : 'Shares regular apps visible at startup except those listed. Covered windows may appear. New apps require a restart of sharing. ') +
          'One display, view only. Start sharing manually after applying. Desktop actions, OCR and tools are off.';
  }
  function populate() {
    const enabled = preferences.privateApp;
    status.textContent = !enabled
      ? 'Off'
      : enabled === '*'
        ? 'On · App exclusions'
        : 'Only ' + (apps.get(enabled) || enabled);
    excluded = new Set(preferences.privateExcluded || []);
    setChoices(
      modePicker,
      [
        choice('off', 'Off', 'Use the selected scope', 'monitor'),
        choice('one', 'One app', 'Only the app you pick', 'monitor'),
        choice('except', 'Exclude apps', 'Hide selected apps', 'monitor'),
      ],
      !enabled ? 'off' : enabled === '*' ? 'except' : 'one',
    );
    setChoices(
      appPicker,
      [
        choice('', 'Choose an app', 'Installed on this Mac', 'monitor'),
        ...Array.from(apps, ([id, name]) => choice(id, name, id, 'monitor')),
      ],
      apps.has(enabled) ? enabled : '',
    );
    render();
  }
  async function refresh() {
    const ticket = ++epoch;
    populate();
    try {
      const installed = await api.privateApps();
      if (ticket !== epoch) return;
      apps = new Map(
        installed
          .filter((a) => a.id && a.name)
          .sort((a, b) => a.name.localeCompare(b.name))
          .map((a) => [a.id, a.name]),
      );
      populate();
    } catch {
      status.textContent = 'Unable to load apps. Reopen Privacy to retry.';
    }
  }
  modePicker.onchange = appPicker.onchange = render;
  $('privateAdd').onclick = () => {
    if (apps.has(appPicker.value)) excluded.add(appPicker.value);
    appPicker.value = '';
    render();
  };
  submit.onclick = async () => {
    if (busy || submit.disabled) return;
    const mode = modePicker.value;
    const app = mode === 'off' ? '' : mode === 'except' ? '*' : appPicker.value;
    busy = true;
    render();
    try {
      await changeOptions({ privateSharing: { app, excluded: mode === 'except' ? [...excluded] : [] } });
      feed.stop();
      historyTurns = [];
      previousDisplayTurn = undefined;
      resumeOffer = null;
      clearAnswer();
      renderMode(false);
      populate();
      status.textContent += ' · Saved';
    } catch {
      status.textContent = 'Finish any task or Live session and try again.';
    } finally {
      busy = false;
      render();
    }
  };
  return { refresh };
})();
