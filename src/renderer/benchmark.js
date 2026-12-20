'use strict';

function createBenchmarkPage(api) {
  const provider = $('benchmarkProvider');
  const model = $('benchmarkModel');
  const browse = $('benchmarkBrowse');
  const suggestions = createModelSuggestions(model, $('benchmarkSuggestions'), browse);
  suggestions.wire();
  const run = $('runBenchmark');
  const practice = $('runPractice');
  const cancel = $('cancelBenchmark');
  const status = $('benchmarkStatus');
  const results = $('benchmarkResults');
  const local = { name: 'Local controls' };
  let available, active;

  function message(text = '', error = false) {
    status.classList.toggle('error', error);
    status.textContent = text;
  }

  function lock() {
    const busy = !!active;
    provider.disabled = model.disabled = browse.disabled = practice.disabled = busy;
    $('benchmarkExample').hidden = busy || !results.hidden;
    run.hidden = busy;
    run.disabled = busy || (provider.value !== 'local' && !model.value.trim());
    cancel.hidden = $('benchmarkProgress').hidden = !busy;
    cancel.disabled = !!active?.cancelled;
    results.setAttribute('aria-busy', String(busy));
  }

  function choose() {
    const id = provider.value,
      spec = available[id];
    const offline = id === 'local';
    $('benchmarkModelField').hidden = offline;
    model.value = offline ? '' : spec.model || '';
    suggestions.set(spec.modelIds || []);
    $('benchmarkScope').textContent = offline
      ? 'A fixed set of scenarios runs on this Mac, offline. No model calls.'
      : spec.local
        ? 'Only generated requests and control labels go to your local ' + spec.name + ' server.'
        : 'Generated requests and control labels go to ' + spec.name + '. Up to 8 paid API calls per run.';
    message();
    lock();
  }

  function open(catalog) {
    if (available) return;
    const providers = Object.entries(catalog).filter(([, s]) => !s.cli && !s.live && (s.local || s.hasKey));
    available = { local, ...Object.fromEntries(providers) };
    setChoices(
      provider,
      [
        choice('local', local.name, 'Offline', 'cpu'),
        ...providers.map(([id, s]) => choice(id, s.name, s.local ? 'Local server' : 'API')),
      ],
      'local',
    );
    choose();
    if (active) message('Cancelling the previous test…');
  }

  function time(ms) {
    if (ms < 1) return '<1 ms';
    return ms >= 1000 ? (ms / 1000).toFixed(2) + ' s' : Math.round(ms) + ' ms';
  }

  function render(report, name) {
    const { model, passed, total, medianMs, elapsedMs, calls, rows } = report;
    const windowTest = report.id === 'practice';
    const simulated = report.id === 'local';
    const skipped = (row) => !windowTest && !simulated && !row.calls;
    const untested = rows.filter(skipped).length;
    $('benchmarkName').textContent = 'Last run · ' + name + (simulated ? '' : ' · ' + model);
    const timing = $('benchmarkTiming');
    timing.hidden = !windowTest;
    if (windowTest) {
      const t = report.timings;
      const stages = [
        ['Window ready', t.readinessMs],
        ['Routing', t.routeMs],
        ['Accessibility', t.accessMs],
        ['Page actions', t.applyMs],
        ['Verification', t.verifyMs],
      ];
      timing.textContent =
        stages.map(([label, value]) => label + ' ' + time(value)).join(' · ') +
        '. Each row covers two phrasings. Total time includes setup and resets.';
    }
    $('benchmarkPassed').textContent = passed + ' / ' + total;
    $('benchmarkPassed').classList.toggle('perfect', passed === total);
    $('benchmarkMedian').textContent = untested === total ? '—' : time(medianMs);
    $('benchmarkTotal').textContent = time(elapsedMs);
    $('benchmarkCalls').textContent = String(calls);
    $('benchmarkRows').replaceChildren(
      ...rows.map((row) => {
        const tr = document.createElement('tr');
        const scenario = document.createElement('th');
        scenario.scope = 'row';
        if (row.detail) {
          const detail = document.createElement('details');
          detail.open = !row.passed;
          const title = document.createElement('summary');
          title.textContent = row.name;
          detail.append(title, choiceText('benchmarkDetail', row.detail));
          scenario.append(detail);
        } else scenario.textContent = row.name;
        tr.append(scenario);
        const status = skipped(row)
          ? choiceText('skipped', 'Skipped')
          : choiceText(row.passed ? 'passed' : 'failed', row.passed ? 'Pass' : 'Fail');
        tr.insertCell().append(status);
        tr.insertCell().textContent = skipped(row) ? '—' : time(row.ms);
        tr.insertCell().textContent = String(row.calls);
        return tr;
      }),
    );
    results.hidden = false;
    message(
      'Test complete. ' +
        passed +
        ' of ' +
        total +
        ' scenarios passed.' +
        (untested ? ' ' + untested + ' skipped.' : ''),
    );
  }

  async function start(windowTest) {
    if (active || !available || (!windowTest && run.disabled)) return;
    const id = windowTest ? 'practice' : provider.value;
    const spec = windowTest ? { name: 'Practice window' } : available[id];
    const offline = windowTest || id === 'local';
    const modelId = offline ? '' : model.value.trim();
    if (!spec || (!offline && !modelId)) return;
    const task = (active = { cancelled: false });
    const started = performance.now();
    const tick = () => {
      $('benchmarkElapsed').textContent = Math.floor((performance.now() - started) / 1000) + ' s';
    };
    tick();
    const timer = setInterval(tick, 1000);
    results.hidden = true;
    lock();
    cancel.focus();
    message(
      windowTest
        ? 'Testing controls inside the hidden practice window…'
        : 'Testing ' + spec.name + '…' + (offline ? '' : ' This may take up to 80 seconds.'),
    );
    try {
      const result = await api.runBenchmark({ id, model: modelId });
      if (task.cancelled || !available) return;
      if (!result?.ok) return message(result?.error || 'The benchmark could not finish. Try again.', true);
      render(result.report, spec.name);
    } catch {
      if (available && !task.cancelled) message('The benchmark stopped unexpectedly. Try again.', true);
    } finally {
      const focused = document.activeElement === cancel;
      clearInterval(timer);
      active = null;
      lock();
      if (available && task.cancelled) message('Test cancelled.');
      if (available && focused) (windowTest ? practice : run).focus();
    }
  }

  async function stop() {
    const task = active;
    if (!task || task.cancelled) return;
    task.cancelled = true;
    cancel.disabled = true;
    message('Cancelling test…');
    try {
      await api.cancelBenchmark();
    } catch {
      if (task !== active) return;
      task.cancelled = false;
      cancel.disabled = false;
      message('Could not cancel the test. Try again.', true);
    }
  }

  provider.onchange = choose;
  model.addEventListener('input', lock);
  model.onchange = lock;
  run.onclick = () => start(false);
  practice.onclick = () => start(true);
  cancel.onclick = stop;
  $('benchmarkModels').onclick = () => selectPage('models');
  return {
    open,
    timing(t) {
      $('lastTiming').hidden = !t;
      $('lastTimingTitle').textContent = t
        ? 'Last request · ' + t.route + ' · ' + t.outcome + ' · ' + time(t.stages.Reply)
        : '';
      $('lastTimingBody').textContent = t
        ? Object.entries(t.stages)
            .map(([name, ms]) => name + ' ' + time(ms))
            .join(' · ') +
          '. Times from ' +
          (Object.hasOwn(t.stages, 'Recognized') ? 'speech endpoint' : 'request receipt') +
          '. Approval time excluded (' +
          time(t.approvalMs) +
          '). Stored in memory only.'
        : '';
    },
    close() {
      if (!available) return;
      void stop();
      available = null;
      results.hidden = true;
      $('benchmarkRows').replaceChildren();
      model.value = '';
    },
  };
}
