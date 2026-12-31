'use strict';

function createWorkspacePage(api) {
  api.onAppsChanged?.((apps) => desktopCommands.setInstalledApps(apps));
  let data,
    editing,
    expires,
    generation = 0;
  const status = (text, failed = false) => {
    if (!$('workspace').hidden && failed) $('workspaceStatus').textContent = text;
    $('routineStatus').textContent = text;
    $('routineStatus').classList.toggle('error', failed);
  };
  const example = (name) => 'Say “Run routine ' + (name || 'Project') + ' with Blue Ridge”.';
  function showProfile() {
    const item = data?.profiles.find((p) => p.name === $('profileApp').value);
    if (!item) return;
    $('profileSummary').textContent = item.summary;
    $('profileExamples').replaceChildren(
      ...item.examples.map((line) => choiceText('wsExample', '“' + line + '”')),
    );
    $('profileVerification').textContent = item.verification;
  }
  function showRoutines() {
    const list = $('savedRoutines');
    list.replaceChildren();
    list.hidden = !data.routines.length;
    for (const item of data.routines) {
      const row = document.createElement('div');
      row.className = 'setting';
      const text = document.createElement('span');
      text.textContent = item.name + ' · ' + item.app;
      const summary = document.createElement('em');
      summary.textContent = item.button + ' under ' + item.section + ' → ' + item.field;
      const hint = document.createElement('em');
      hint.textContent = example(item.name);
      text.append(summary, hint);
      const edit = document.createElement('button');
      edit.textContent = 'Edit';
      edit.setAttribute('aria-label', 'Edit ' + item.name);
      edit.onclick = () => openEditor(item);
      const remove = document.createElement('button');
      remove.textContent = 'Remove';
      remove.setAttribute('aria-label', 'Remove ' + item.name);
      remove.onclick = async () => {
        if (!window.confirm('Remove the saved routine “' + item.name + '” from this Mac?')) return;
        if (await refresh({ action: 'remove', name: item.name })) {
          closeEditor();
          status('Removed ' + item.name + '.');
        }
      };
      row.append(text, edit, remove);
      list.append(row);
    }
    $('suggestRoutine').hidden = !data.suggestion;
    const s = data.suggestion;
    $('suggestionText').textContent = s ? [s.app, s.button, s.section, s.field].join(' · ') : '';
  }
  function openEditor(item = {}) {
    if (!data) return;
    editing = item.name;
    status('');
    $('routineEditor').hidden = false;
    $('routineName').value = item.name || '';
    $('sectionLabel').value = item.section || '';
    $('fieldLabel').value = item.field || '';
    setChoices(
      $('routineApp'),
      data.browsers.map((b) => choice(b, b, 'Browser', 'orbit')),
      item.app || (data.browsers.includes(data.current) ? data.current : 'Aside'),
    );
    setChoices(
      $('routineButton'),
      data.buttons.map((b) => choice(b, b, 'Control', 'check')),
      item.button || data.buttons[0],
    );
    $('routinePreview').textContent = example(item.name);
    $('routineName').focus();
    $('routineEditor').scrollIntoView({ block: 'nearest' });
  }
  function closeEditor() {
    editing = undefined;
    $('routineEditor').hidden = true;
    $('routineEditor').reset();
  }
  async function refresh(request) {
    clearTimeout(expires);
    const ticket = ++generation;
    const value = await api.workspace(request).catch(() => null);
    if (ticket !== generation) return false;
    if (!value || value.error) {
      status(value?.error || 'Finish the current task and reopen Shortcuts.', true);
      return false;
    }
    const previousChoice = data && $('profileApp').value;
    data = value;
    const deadlines = [data.seconds * 1000, data.suggestionMs].filter((ms) => ms > 0);
    if (deadlines.length) {
      expires = setTimeout(() => {
        if (ticket === generation) void refresh();
      }, Math.min(...deadlines) + 50);
    }
    const selected = previousChoice || data.current || data.profiles[0]?.name;
    setChoices(
      $('profileApp'),
      data.profiles.map((p) => choice(p.name, p.name, p.category, 'orbit')),
      selected,
    );
    $('indexStatus').textContent = data.index
      ? data.index.count + ' app names · updates automatically' + (data.index.lastScan ? ' · scanned ' + new Date(data.index.lastScan).toLocaleTimeString() : '')
      : 'Installed and running apps · refreshed daily';
    $('workspaceStatus').textContent =
      (data.current || 'No active app guide') +
      ' · ' +
      (data.seconds ? 'Recent navigation' : 'No recent navigation');
    $('forgetWorkspace').disabled = !data.seconds && !data.suggestion;
    showProfile();
    showRoutines();
    return true;
  }
  $('profileApp').onchange = showProfile;
  $('forgetWorkspace').onclick = () => refresh({ action: 'forget' });
  $('refreshApps').onclick = async () => {
    $('refreshApps').disabled = true;
    try { await refresh({ action: 'refreshApps' }); }
    finally { $('refreshApps').disabled = false; }
  };
  $('newRoutine').onclick = () => openEditor();
  $('useSuggestion').onclick = () => openEditor(data.suggestion);
  $('cancelRoutine').onclick = () => {
    closeEditor();
    status('');
  };
  $('routineName').oninput = () => {
    $('routinePreview').textContent = example($('routineName').value.trim());
  };
  $('routineEditor').onsubmit = async (event) => {
    event.preventDefault();
    const value = {
      name: $('routineName').value.trim(),
      app: $('routineApp').value,
      button: $('routineButton').value,
      section: $('sectionLabel').value.trim(),
      field: $('fieldLabel').value.trim(),
    };
    if (await refresh({ action: 'save', name: editing, value })) {
      closeEditor();
      status('Saved on this Mac. ' + example(value.name));
    }
  };
  return {
    refresh,
    close() {
      generation++;
      clearTimeout(expires);
      closeEditor();
      status('');
      data = undefined;
      $('savedRoutines').replaceChildren();
      $('suggestionText').textContent = '';
      $('suggestRoutine').hidden = true;
    },
  };
}
