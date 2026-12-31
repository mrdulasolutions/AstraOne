'use strict';

(() => {
  const root = document.getElementById('vocabulary');
  if (!root || !window.glass.speechVocabulary) return;
  root.innerHTML = `
    <details id="speechTerms">
      <summary>Personal vocabulary</summary>
      <p>Correct words in local dictation or teach Astra an app name for “Open…” commands. Saved on this Mac. Leave out passwords and keys.</p>
      <div id="termList" class="group" hidden></div>
      <form id="termForm" hidden>
        <label>Use for<select id="termKind"></select></label>
        <div class="pair">
          <label>When I say<input id="termHeard" placeholder="Legacy line" required maxlength="64"></label>
          <label id="termText">Write<input id="termReplacement" placeholder="Legacy Lane" required maxlength="64"></label>
          <label id="termChoice" hidden>Open<select id="termApp"></select></label>
        </div>
        <div class="row">
          <button type="submit" id="termSave">Add word</button>
          <span role="status" id="termStatus"></span>
        </div>
      </form>
      <p id="termError" role="status" hidden></p>
    </details>`;
  const field = (id) => document.getElementById(id);
  const list = field('termList');
  const form = field('termForm');
  const status = field('termStatus');
  const error = field('termError');
  const kind = field('termKind');
  const input = field('termHeard');
  const replacement = field('termReplacement');
  const app = field('termApp');
  setChoices(
    kind,
    [
      choice('dictation', 'Dictation', 'Local text only', 'audio-lines'),
      choice('app', 'App name', 'Open an app or a new tab', 'audio-lines'),
    ],
    'dictation',
  );
  const apps = desktopCommands.shortcutApps();
  setChoices(
    app,
    apps.map((name) => choice(name, name, 'App', 'audio-lines')),
    apps[0],
  );
  kind.onchange = () => {
    const useApp = kind.value === 'app';
    field('termChoice').hidden = !useApp;
    field('termText').hidden = useApp;
    replacement.disabled = useApp;
    input.placeholder = useApp ? 'A sight' : 'Legacy line';
    field('termSave').textContent = useApp ? 'Add app name' : 'Add word';
    status.textContent = '';
  };
  let entries = [],
    pending = false;
  function render() {
    list.replaceChildren();
    list.hidden = !entries.length;
    entries.forEach(({ kind, heard, replacement }, i) => {
      const row = document.createElement('div');
      row.className = 'setting';
      const label = document.createElement('span');
      label.textContent = heard + ' → ' + replacement;
      const detail = document.createElement('em');
      detail.textContent = kind === 'app' ? 'App name' : 'Dictation';
      label.append(detail);
      const remove = document.createElement('button');
      remove.textContent = 'Remove';
      remove.setAttribute('aria-label', 'Remove ' + heard);
      remove.onclick = () => update(entries.filter((_, index) => index !== i));
      row.append(label, remove);
      list.append(row);
    });
  }
  async function update(next) {
    if (pending) return;
    pending = true;
    error.hidden = true;
    status.textContent = '';
    try {
      const result = await window.glass.speechVocabulary(next);
      if (!result?.ok) throw Error();
      entries = result.entries;
      render();
      form.hidden = false;
      if (next) {
        input.value = '';
        replacement.value = '';
        status.textContent = entries.length + ' of 64 saved';
      }
    } catch {
      error.hidden = false;
      error.textContent = next
        ? 'Use a unique word or phrase. App names cannot replace known apps or command words. Limit 64 entries.'
        : 'Could not load vocabulary. Reopen this section to retry.';
    } finally {
      pending = false;
    }
  }
  form.onsubmit = (event) => {
    event.preventDefault();
    const heard = input.value.trim().replace(/ +/g, ' ');
    const entry = {
      kind: kind.value,
      heard,
      replacement: kind.value === 'app' ? app.value : replacement.value.trim(),
    };
    if (
      entries.some((item) => item.kind === entry.kind && item.heard.toLowerCase() === heard.toLowerCase())
    ) {
      status.textContent = 'Remove the existing entry first.';
      return;
    }
    void update([...entries, entry]);
  };
  field('speechTerms').ontoggle = (event) => {
    if (event.target.open) void update();
  };
})();
