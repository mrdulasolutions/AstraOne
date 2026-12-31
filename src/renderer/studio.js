'use strict';
(() => {
  $('studio').innerHTML = `
    <details class="projectPanel" id="agentStudio"><summary>Agent workspace <span>Parallel tasks</span></summary>
    <p>Ask two agents for a draft and an independent review. The lead combines their responses. You can close Settings while they work.</p>
    <div class="pair"><label>Lead<select id="leadAgent"></select></label><label>Reviewer<select id="reviewAgent"></select></label></div>
    <label id="sourceLabel">Optional MCP source<select id="jobSource"></select></label>
    <label>Task<textarea rows="3" maxlength="4000" id="jobText" placeholder="Draft a launch checklist and flag missing steps"></textarea></label>
    <details><summary>Project brief <span>Optional memory</span></summary>
      <textarea id="jobBrief" rows="3" maxlength="1500" aria-label="Project brief" placeholder="Add relevant context or preferences"></textarea>
      <div class="wsActions"><button id="eraseBrief">Forget</button><button id="saveBrief">Remember on this Mac</button></div>
    </details>
    <p id="jobDisclosure"></p>
    <div class="wsActions"><button id="clearJob">Clear</button><button id="cancelJob" hidden>Stop</button><button class="primary" id="startJob">Run agents</button></div>
    <p id="jobStatus" role="status"></p><div id="jobResults"></div>
    </details>`;
  let info,
    loaded = false;
  const render = (state) => {
    const busy = state.phase === 'working';
    $('jobStatus').textContent = {
      idle: '',
      working: 'Working in the background…',
      partial: 'One agent replied. No combined answer.',
      failed: 'Task incomplete. Check the selected connections.',
      stopped: 'Stopped',
      done: 'Combined answer ready',
    }[state.phase];
    $('cancelJob').hidden = !busy;
    $('startJob').disabled = busy || !info?.models.length;
    $('clearJob').disabled = busy;
    for (const id of [
      'leadAgent',
      'reviewAgent',
      'jobSource',
      'jobBrief',
      'jobText',
      'eraseBrief',
      'saveBrief',
    ])
      $(id).disabled = busy;
    const group = $('jobResults');
    group.replaceChildren();
    if (state.answer) {
      const p = document.createElement('p');
      p.textContent = state.answer;
      group.append(p);
    }
    for (const job of state.jobs) {
      const details = document.createElement('details'),
        title = document.createElement('summary');
      title.textContent = job.role + ' · ' + job.name + ' · ' + job.status;
      details.append(title);
      if (job.text) {
        const p = document.createElement('p');
        p.textContent = job.text;
        details.append(p);
      }
      group.append(details);
    }
  };
  const model = (el) => info.models.find((m) => m.id === $(el).value);
  function disclosure() {
    const lead = model('leadAgent'),
      review = model('reviewAgent');
    $('jobDisclosure').textContent = lead
      ? 'Sends your task, brief and any selected MCP tool output to ' +
        lead.name +
        ' and ' +
        (review?.name || info.peer) +
        '. The lead receives both replies. Up to three requests may incur charges. No screen or chat history.'
      : 'Connect an API or local model in Models to start.';
  }
  function fill(sel, rows, value) {
    setChoices(
      $(sel),
      rows.map((r) => choice(r.id, r.name, r.model || '', 'orbit')),
      value,
    );
  }
  async function fetchInfo() {
    const next = await api.studio({}).catch(() => null);
    if (!next) {
      $('jobStatus').textContent = 'Reopen Workspace to check connections.';
      return;
    }
    info = next;
    if (!loaded) {
      $('jobBrief').value = info.memory;
      loaded = true;
    }
    const all = info.peer
      ? [...info.models, { id: 'a2a', name: 'A2A agent', model: info.peer }]
      : info.models;
    const first = info.models[0]?.id;
    fill('leadAgent', info.models, model('leadAgent')?.id || first);
    fill('reviewAgent', all, all.find((m) => m.id === $('reviewAgent').value)?.id || all[1]?.id || first);
    fill(
      'jobSource',
      [{ id: '', name: 'No tool' }, ...info.sources.map((id) => ({ id, name: id, model: 'Read' }))],
      '',
    );
    $('sourceLabel').hidden = !info.sources.length;
    disclosure();
    render(info.state);
  }
  $('leadAgent').onchange = $('reviewAgent').onchange = disclosure;
  $('agentStudio').ontoggle = () => {
    if ($('agentStudio').open) void fetchInfo();
  };
  api.onStudio(render);
  async function send(change) {
    const reply = await api.studio(change).catch(() => null);
    if (!reply) {
      $('jobStatus').textContent =
        'Check model settings, private sharing and task length. Reopen this panel to refresh.';
      return;
    }
    if (change.action === 'remember')
      $('jobStatus').textContent = change.text ? 'Brief saved locally.' : 'Brief forgotten.';
    else render(reply.state);
  }
  $('saveBrief').onclick = () => send({ action: 'remember', text: $('jobBrief').value });
  $('eraseBrief').onclick = () => {
    $('jobBrief').value = '';
    return send({ action: 'remember', text: '' });
  };
  $('cancelJob').onclick = () => send({ action: 'stop' });
  $('clearJob').onclick = () => {
    $('jobText').value = '';
    return send({ action: 'clear' });
  };
  $('startJob').onclick = () => {
    const task = $('jobText').value.trim();
    if (!task) {
      $('jobText').focus();
      return;
    }
    const source = $('jobSource').value;

    void send({
      action: 'start',
      task,
      source,
      memory: $('jobBrief').value,
      lead: $('leadAgent').value,
      review: $('reviewAgent').value,
      peer: info.peer,
      modelIds: [model('leadAgent')?.model, model('reviewAgent')?.model],
    });
  };
  $('browserPairing').innerHTML = `<details id="pairPanel" class="projectPanel">
    <summary>Pair a browser tab <span>Aside &amp; Chromium</span></summary>
    <p>In your browser’s Extensions page, enable developer mode and load the unpacked astra-browser folder. Open the extension on the tab you want Astra to control.</p>
    <div class="wsActions"><button id="revealBridge">Show extension in Finder</button></div>
    <label>Browser<select id="pairApp"></select></label>
    <div class="wsActions"><button id="stopPairing">Disconnect</button><button id="refreshPairing">Refresh</button><button class="primary" id="startPairing">Get code</button></div>
    <input id="bridgeCode" readonly aria-label="One-time pairing code" hidden />
    <p role="status" id="pairStatus"></p>
    <p>Try “Inspect the paired page” or “Click Show more on the paired page.” Use standard voice or text. Disconnect when done.</p>
  </details>`;
  const browsers = ['Aside', 'Google Chrome', 'Brave Browser', 'Microsoft Edge'];
  fill(
    'pairApp',
    browsers.map((name) => ({ id: name, name })),
    'Aside',
  );
  async function pair(action) {
    const el = $('bridgeCode');
    if (action !== 'status') {
      el.hidden = true;
      el.value = '';
    }
    const result = await api.browserBridge(action, $('pairApp').value).catch(() => null);
    if (!result) {
      $('pairStatus').textContent = 'Finish other tasks and turn off private sharing before pairing.';
      return;
    }
    if (result.code && $('pairPanel').open && !$('mcp').hidden) {
      el.value = result.code;
      el.hidden = false;
      el.select();
    }
    if (result.connected || !result.enabled) {
      el.hidden = true;
      el.value = '';
    }
    $('pairStatus').textContent = result.connected
      ? 'Paired with ' + result.app + '.'
      : result.enabled
        ? 'Paste the code into the extension. Then refresh here.'
        : 'No paired tab.';
    $('stopPairing').disabled = !result.enabled;
    $('pairApp').disabled = result.enabled;
    $('startPairing').disabled = !!result.connected;
  }
  const clearCode = () => {
    $('bridgeCode').hidden = true;
    $('bridgeCode').value = '';
  };
  $('pairPanel').ontoggle = () => {
    if ($('pairPanel').open) void pair('status');
    else clearCode();
  };
  for (const item of ['settingsPanel', 'mcp'])
    new MutationObserver(() => {
      if ($('mcp').hidden || $('settingsPanel').classList.contains('is-hidden')) {
        clearCode();
        $('pairPanel').open = false;
      }
    }).observe($(item), { attributes: true, attributeFilter: ['hidden', 'class'] });
  for (const [id, action] of Object.entries({
    startPairing: 'start',
    stopPairing: 'stop',
    refreshPairing: 'status',
    revealBridge: 'reveal',
  }))
    $(id).onclick = () => pair(action);
})();
