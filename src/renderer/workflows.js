'use strict';

(() => {
  const root = document.getElementById('workflows');
  if (!root || !window.glass.workflows) return;
  root.innerHTML = `
    <div class="setting">
      <span>Browser workflows<em>Open up to five sections in order, then fill a field. Supply the value each time. Astra verifies each step and leaves submission to you.</em></span>
      <button type="button" id="workflowNew" disabled>New workflow</button>
    </div>
    <div class="group" id="workflowList" hidden></div>
    <form id="workflowEditor" hidden>
      <div class="pair">
        <label>Workflow name<input id="workflowName" maxlength="36" required placeholder="Brief"></label>
        <label>Browser<select id="workflowApp"></select></label>
      </div>
      <div id="workflowSteps"></div>
      <button type="button" id="workflowAdd">Add step</button>
      <label>Final field label<input id="workflowField" maxlength="48" required placeholder="Project name"></label>
      <p id="workflowPreview"></p>
      <div class="row">
        <button type="submit" class="primary">Save workflow</button>
        <button type="button" id="workflowCancel">Cancel</button>
      </div>
    </form>
    <p role="status" id="workflowStatus" hidden></p>`;
  const get = (id) => document.getElementById(id);
  const list = get('workflowList'),
    form = get('workflowEditor'),
    steps = get('workflowSteps');
  const name = get('workflowName'),
    app = get('workflowApp'),
    field = get('workflowField');
  const add = get('workflowAdd'),
    create = get('workflowNew'),
    status = get('workflowStatus');
  const actions = [
    'Show more',
    'Show details',
    'More options',
    'Edit',
    'Edit details',
    'Customize',
    'Expand',
  ];
  let editing,
    pending = false,
    browsers = [];
  function message(text = '') {
    status.textContent = text;
    status.hidden = !text;
  }
  function example(value) {
    return 'Run workflow ' + (value.name || 'Brief') + ' with Blue Ridge';
  }
  function preview() {
    const value = read();
    const sequence = value.steps.map((step) => step.button + ' under ' + (step.section || '…'));
    sequence.push('Fill ' + (value.field || '…'));
    get('workflowPreview').textContent =
      sequence.join(' → ') + '. Say “' + example(value) + '” with ' + app.value + ' in front.';
  }
  function read() {
    return {
      name: name.value.trim(),
      app: app.value,
      field: field.value.trim(),
      steps: Array.from(steps.children, (row) => ({
        button: row.querySelector('select').value,
        section: row.querySelector('input').value.trim(),
      })),
    };
  }
  function renderSteps(items) {
    steps.replaceChildren();
    items.forEach((item, i) => {
      const row = document.createElement('div');
      row.className = 'row';
      row.innerHTML =
        '<label>Action ' +
        (i + 1) +
        '<select></select></label><label class="growField">Under heading<input required maxlength="48" placeholder="Summary"></label><button type="button">Remove</button>';
      const select = row.querySelector('select');
      setChoices(
        select,
        actions.map((label) => choice(label, label, 'Page button', 'hand')),
        item.button || actions[0],
      );
      row.querySelector('input').value = item.section || '';
      const remove = row.querySelector('button');
      remove.disabled = items.length === 1;
      remove.setAttribute('aria-label', 'Remove step ' + (i + 1));
      remove.onclick = () => renderSteps(read().steps.filter((_, index) => i !== index));
      steps.append(row);
    });
    add.disabled = items.length >= 5;
    preview();
  }
  function edit(item) {
    editing = item?.name;
    name.value = item?.name || '';
    field.value = item?.field || '';
    setChoices(
      app,
      browsers.map((b) => choice(b, b, 'Browser', 'hand')),
      item?.app || browsers[0],
    );
    form.hidden = false;
    renderSteps(item?.steps || [{}]);
    message();
    name.focus();
  }
  function render(items) {
    list.replaceChildren();
    list.hidden = !items.length;
    for (const item of items) {
      const row = document.createElement('div');
      row.className = 'setting';
      const label = document.createElement('span');
      label.textContent = item.name + ' · ' + item.app + ' · ' + (item.steps.length + 1) + ' steps';
      const detail = document.createElement('em');
      detail.textContent = '“' + example(item) + '”';
      label.append(detail);
      const editButton = document.createElement('button');
      editButton.textContent = 'Edit';
      editButton.onclick = () => edit(item);
      const remove = document.createElement('button');
      remove.textContent = 'Remove';
      remove.onclick = () => {
        if (window.confirm('Remove the workflow “' + item.name + '”?'))
          void refresh({ action: 'remove', name: item.name });
      };
      row.append(label, editButton, remove);
      list.append(row);
    }
  }
  async function refresh(change) {
    if (pending) return;
    pending = true;
    try {
      const response = await window.glass.workflows(change);
      if (!response || response.error) return message(response?.error || 'Reopen Shortcuts and try again.');
      browsers = response.browsers;
      create.disabled = !browsers.length;
      render(response.items);
      if (change) form.hidden = true;
      message(change?.action === 'save' ? 'Saved on this Mac. Try “' + example(change.value) + '”.' : '');
    } catch {
      message('Could not load workflows. Reopen Shortcuts.');
    } finally {
      pending = false;
    }
  }
  create.onclick = () => edit();
  form.oninput = preview;
  add.onclick = () => renderSteps([...read().steps, {}]);
  get('workflowCancel').onclick = () => {
    form.hidden = true;
    message();
  };
  form.onsubmit = (event) => {
    event.preventDefault();
    void refresh({ action: 'save', name: editing, value: read() });
  };
  const page = get('layout');
  new MutationObserver(() => {
    if (!page.hidden) void refresh();
  }).observe(page, { attributes: true, attributeFilter: ['hidden'] });
  if (!page.hidden) void refresh();
})();
