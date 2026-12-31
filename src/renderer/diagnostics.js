'use strict';
const shortcutPage = (() => {
  let editing;
  function element(tag, text) {
    const el = document.createElement(tag);
    el.textContent = text;
    return el;
  }
  function button(text, run) {
    const el = element('button', text);
    el.type = 'button';
    el.onclick = run;
    return el;
  }
  function row(title, detail) {
    const item = element('div', '');
    item.className = 'setting';
    const label = element('span', title);
    label.append(element('em', detail));
    item.append(label);
    return item;
  }
  function edit(item) {
    editing = item;
    $('shortcutForm').hidden = false;
    $('shortcutName').value = item?.phrase || '';
    $('shortcutCommand').value = item?.command || '';
    setChoices(
      $('shortcutApp'),
      desktopCommands.shortcutApps().map((app) => choice(app, app, 'App', 'orbit')),
      item?.app || 'Pages',
    );
    $('shortcutName').focus();
  }
  async function refresh(change) {
    const result = await api.shortcuts(change).catch(() => null);
    const msg = $('shortcutStatus');
    if (!result || result.error) {
      msg.textContent = result?.error || 'Reopen Shortcuts and try again.';
      return;
    }
    const group = $('voiceShortcuts');
    group.replaceChildren();
    group.hidden = !result.list.length;
    $('shortcutForm').hidden = true;
    editing = undefined;
    msg.textContent = change?.item
      ? 'Say “Run shortcut ' + change.item.phrase + '” in ' + change.item.app + '.'
      : '';
    for (const item of result.list) {
      const card = row(item.phrase, item.app + ' · ' + item.command);
      card.append(
        button('Edit', () => edit(item)),
        button('Remove', () => {
          if (window.confirm('Remove “' + item.phrase + '”?')) void refresh({ prior: item, remove: true });
        }),
      );
      group.append(card);
    }
  }
  $('newShortcut').onclick = () => edit();
  $('cancelShortcut').onclick = () => {
    $('shortcutForm').hidden = true;
    editing = undefined;
  };
  $('shortcutForm').onsubmit = (e) => {
    e.preventDefault();
    void refresh({
      prior: editing,
      item: {
        app: $('shortcutApp').value,
        phrase: $('shortcutName').value.trim(),
        command: $('shortcutCommand').value.trim(),
      },
    });
  };
  $('runDoctor').onclick = async () => {
    const btn = $('runDoctor'),
      group = $('doctorResults'),
      note = $('doctorNote');
    btn.disabled = true;
    group.hidden = true;
    const rows = await api.readiness().catch(() => null);
    btn.disabled = false;
    if (!rows) {
      note.textContent = 'Could not check this Mac. Reopen Permissions and retry.';
      return;
    }
    const count = rows.filter((r) => r.ok === false).length;
    note.textContent = count
      ? count + ' settings to review. Select a row to open its controls.'
      : 'Local checks complete. Test your connection separately in Models.';
    group.replaceChildren();
    for (const check of rows) {
      const card = row(check.label, check.detail);
      const go = button(check.ok === false ? 'Review →' : check.ok ? 'Ready' : 'Details →', () => {
        if (check.page === 'tools') document.getElementById('accessStep').scrollIntoView({ block: 'center' });
        else selectPage(check.page);
      });
      go.dataset.health = check.ok === false ? 'warn' : check.ok ? 'ok' : 'info';
      card.append(go);
      group.append(card);
    }
    group.hidden = false;
  };
  $('refreshActivity').onclick = () => loadAuditLog();
  return { refresh };
})();
