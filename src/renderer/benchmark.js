'use strict';

function createBenchmarkPage(api) {
  const provider = $('benchmarkProvider');
  const model = $('benchmarkModel');
  const browse = $('benchmarkBrowse');
  const suggestions = createModelSuggestions(model, $('benchmarkSuggestions'), browse);
  suggestions.wire();
  const run = $('runBenchmark');
  const suite = $('runSuite');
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
    provider.disabled = model.disabled = browse.disabled = practice.disabled = suite.disabled = busy;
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

  function practiceSummary(report, timing, ordered) {
    const { groups, trials, verified, requests, p95Ms } = report.summary;
    const t = report.timings;
    const stages = [
      ['Ready', t.readinessMs],
      ['Planning', t.routeMs],
      ['Accessibility', t.accessMs],
      ['Actions', t.applyMs],
      ['Verification', t.verifyMs],
    ];
    const counts = choiceText(
      'practiceCounts',
      verified +
        ' of ' +
        trials +
        ' variants passed · ' +
        requests +
        ' requests · ' +
        time(p95Ms) +
        ' per variant at the 95th percentile',
    );
    const times = choiceText(
      'practiceStages',
      stages.map(([label, value]) => label + ' ' + time(value)).join(' · '),
    );
    const scope = choiceText(
      'practiceStages',
      'Row times combine both variants. Total includes setup and resets. Routing checks stop before app control.',
    );
    const bar = choiceText('practiceFilters', '');
    bar.setAttribute('role', 'group');
    bar.setAttribute('aria-label', 'Filter practice results');
    const filters = [
      ['All', () => true],
      ...groups.map((group) => [
        group.name + ' ' + group.passed + '/' + group.total,
        (row) => row.group === group.name,
      ]),
    ];
    if (report.passed < report.total)
      filters.push(['Failed ' + (report.total - report.passed), (row) => !row.passed]);
    for (const [label, accept] of filters) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = label;
      button.setAttribute('aria-pressed', String(!bar.childElementCount));
      button.setAttribute('aria-controls', 'benchmarkRows');
      button.onclick = () => {
        for (const option of bar.children) option.setAttribute('aria-pressed', String(option === button));
        for (const [index, tr] of Array.from($('benchmarkRows').rows).entries())
          tr.hidden = !accept(ordered[index]);
      };
      bar.append(button);
    }
    timing.append(counts, times, scope, bar);
  }

  function practiceDetail(detail, row) {
    for (const [index, trial] of row.trials.entries()) {
      const section = choiceText('practiceTrial', '');
      const result = trial.passed ? 'Passed' : 'Failed';
      section.append(
        choiceText(
          trial.passed ? 'passed' : 'failed',
          'Variant ' + (index + 1) + ' · ' + result + ' · ' + time(trial.ms),
        ),
      );
      for (const turn of trial.turns) {
        const line = choiceText('practicePrompt', '');
        line.append(choiceText('', turn.prompt), choiceText('turnTime', time(turn.ms)));
        section.append(line);
      }
      if (trial.advice) section.append(choiceText('practiceAdvice', trial.advice));
      detail.append(section);
    }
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
    timing.replaceChildren();
    const ordered = windowTest ? rows.toSorted((a, b) => Number(a.passed) - Number(b.passed)) : rows;
    if (windowTest) practiceSummary(report, timing, ordered);
    $('benchmarkRows').closest('table').tHead.rows[0].cells[3].textContent = windowTest
      ? 'Variants'
      : 'Calls';
    $('benchmarkPassed').textContent = passed + ' / ' + total;
    $('benchmarkPassed').classList.toggle('perfect', passed === total);
    $('benchmarkMedian').textContent = untested === total ? '—' : time(medianMs);
    $('benchmarkTotal').textContent = time(elapsedMs);
    $('benchmarkCalls').textContent = String(calls);
    $('benchmarkRows').replaceChildren(
      ...ordered.map((row) => {
        const tr = document.createElement('tr');
        const scenario = document.createElement('th');
        scenario.scope = 'row';
        if (row.detail) {
          const detail = document.createElement('details');
          detail.open = !row.passed;
          const title = document.createElement('summary');
          title.textContent = row.name;
          detail.append(title, choiceText('benchmarkDetail', row.detail));
          if (windowTest) practiceDetail(detail, row);
          scenario.append(detail);
        } else scenario.textContent = row.name;
        tr.append(scenario);
        const status = skipped(row)
          ? choiceText('skipped', 'Skipped')
          : choiceText(row.passed ? 'passed' : 'failed', row.passed ? 'Pass' : 'Fail');
        tr.insertCell().append(status);
        tr.insertCell().textContent = skipped(row) ? '—' : time(row.ms);
        tr.insertCell().textContent = windowTest
          ? row.trials.filter((trial) => trial.passed).length + ' / ' + row.trials.length
          : String(row.calls);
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
        (untested ? ' ' + untested + ' skipped.' : '') +
        (windowTest && passed < total ? ' See the failed scenarios first for suggested checks.' : ''),
    );
  }

  async function start(windowTest, checks = false) {
    if (active || !available || (!windowTest && run.disabled)) return;
    const id = checks ? 'suite' : windowTest ? 'practice' : provider.value;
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
    if (checks) $('suiteScope').textContent = 'Checking simulated inputs…';
    message(
      checks
        ? 'Running offline checks…'
        : windowTest
          ? 'Testing controls inside the hidden practice window…'
          : 'Testing ' + spec.name + '…' + (offline ? '' : ' This may take up to 80 seconds.'),
    );
    try {
      const result = await api.runBenchmark({ id, model: modelId });
      if (task.cancelled || !available) return;
      if (checks) {
        const r = result?.report;
        $('suiteScope').textContent = result?.ok
          ? r.total +
            ' passed · ' +
            r.commands +
            ' phrases · ' +
            r.targets +
            ' display targets · ' +
            r.controls +
            ' control checks. Simulated inputs only.'
          : result?.error || 'Could not finish checks.';
        return message(result?.ok ? 'Offline checks complete.' : $('suiteScope').textContent, !result?.ok);
      }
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
      if (checks && $('suiteScope').textContent.startsWith('Checking'))
        $('suiteScope').textContent = task.cancelled ? 'Checks cancelled.' : 'Checks stopped.';
      if (available && focused) (checks ? suite : windowTest ? practice : run).focus();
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
  suite.onclick = () => start(true, true);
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
      $('benchmarkTiming').replaceChildren();
      model.value = '';
    },
  };
}
