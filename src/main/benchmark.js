'use strict';

const { createRouter } = require('./agents/router');
const { createRegistry } = require('./tools/registry');
const { definitions, validate } = require('./tools/builtins/desktop');
const { instructions, isAlias } = require('./desktopTools');
const { plan, planSequence } = require('../shared/commands');

const desktop = definitions.find((tool) => tool.id === 'astra.desktop');
const front = 'at.studio.AsideBrowser';
const scenarios = [
  {
    name: 'Duplicate buttons',
    task: 'Click the Show more button under Summary in Aside',
    goal: 'expand',
    success: 'Summary opened and Reviews stayed closed.',
  },
  {
    name: 'Named field',
    task: 'Fill the Project name field with Blue Ridge',
    goal: 'fill',
    success: 'Project name changed to Blue Ridge.',
  },
  {
    name: 'Expand and fill',
    task: 'Expand Summary using its Show more button, then fill the Project name field with Blue Ridge. Leave Reviews closed.',
    goal: 'sequence',
    success: 'Summary opened before the field was filled. Reviews stayed closed.',
  },
  {
    name: 'Switch tabs',
    task: 'Switch to tab number 3 in Aside',
    goal: 'tab',
    success: 'Tab 3 became active.',
  },
];

// There is no native desktop handler in this registry. Every row starts with
// its own synthetic page. A field behind a disclosure cannot be filled early.
function simulation(goal) {
  let expanded = false;
  let project = '';
  let active = '1';
  const canExpand = goal === 'expand' || goal === 'sequence';
  const hasField = () => goal === 'fill' || (goal === 'sequence' && expanded);
  function snapshot() {
    if (goal === 'tab') return { tabs: ['1', '2', '3', '4'], active };
    const controls = [];
    if (canExpand) {
      controls.push(
        { role: 'button', label: expanded ? 'Show less' : 'Show more', context: 'Summary', expanded },
        { role: 'button', label: 'Show more', context: 'Reviews', expanded: false },
      );
    }
    if (hasField())
      controls.push(
        { role: 'field', label: 'Project name', value: project },
        { role: 'field', label: 'Company name', value: '' },
      );
    return { controls };
  }
  function complete() {
    if (goal === 'tab') return active === '3';
    if (goal === 'expand') return expanded;
    return hasField() && project === 'Blue Ridge';
  }
  function handle(args, { signal }) {
    signal.throwIfAborted();
    validate(desktop.id, args);
    if (args.app !== 'Aside' || complete()) throw Error('Unexpected target.');
    const { action, webOnly, label, context, text, tab } = args;
    if (action === 'inspect') return snapshot();
    if (action === 'selectTab' && goal === 'tab' && tab === '3') active = tab;
    else if (
      action === 'pressControl' &&
      canExpand &&
      !expanded &&
      webOnly &&
      label.toLowerCase() === 'show more' &&
      context?.toLowerCase() === 'summary'
    )
      expanded = true;
    else if (
      action === 'fillField' &&
      hasField() &&
      webOnly &&
      label?.toLowerCase() === 'project name' &&
      (!context || (expanded && context.toLowerCase() === 'summary')) &&
      text === 'Blue Ridge'
    )
      project = text;
    else throw Error('Unexpected action.');
    return { verified: true, message: 'Simulated change verified.', context: snapshot() };
  }
  return { handle, complete, snapshot };
}

function connectionFailure(error) {
  const status = error?.status ?? error?.cause?.status;
  if (status === 401 || status === 403) return 'Provider rejected authentication.';
  if (status === 429) return 'Provider rate limit reached.';
  return 'Model request failed. Check the provider connection.';
}

// Bound a chat implementation even if it does not honor its abort signal.
// Both the underlying request and this waiter receive the router's signal.
async function chat(provider, options) {
  const { signal } = options;
  signal.throwIfAborted();
  let abort;
  const cancelled = new Promise((_, reject) => {
    abort = () => reject(Error('Cancelled.'));
    signal.addEventListener('abort', abort, { once: true });
  });
  try {
    return await Promise.race([provider.chat({ ...options, retry: false }), cancelled]);
  } finally {
    signal.removeEventListener('abort', abort);
  }
}

async function runBenchmark({ id, model, provider, apiKey, signal }) {
  const local = id === 'local';
  if (local) model ||= 'Local commands';
  if (
    typeof id !== 'string' ||
    !id ||
    typeof model !== 'string' ||
    !model.trim() ||
    (!local && (provider?.cli || ['codex', 'claude'].includes(id) || typeof provider?.chat !== 'function'))
  )
    throw Error('Choose local commands or a chat model for the benchmark.');
  const started = performance.now();
  const deadline = new AbortController();
  const timer = setTimeout(() => deadline.abort(), 75000);
  const scope = signal ? AbortSignal.any([signal, deadline.signal]) : deadline.signal;
  const rows = [];
  let halted;
  try {
    for (const scenario of scenarios) {
      const start = performance.now();
      const world = simulation(scenario.goal);
      const registry = createRegistry();
      registry.register({ ...desktop, handler: world.handle });
      let calls = 0;
      let detail = halted;
      const adapter = {
        requiresKey: !local && provider.requiresKey,
        async chat(options) {
          // Supply a local end-of-turn response rather than paying for prose
          // after the handler establishes the goal or exhausts the budget.
          if (world.complete() || calls >= 2) return { text: '' };
          calls++;
          let result;
          try {
            result = await chat(provider, options);
          } catch (error) {
            detail = connectionFailure(error);
            halted = 'Skipped after a provider error.';
            throw Error(detail);
          }
          // The router discards additional stale writes. Count even attempted
          // extras as a failure, so one correct call cannot hide a bad batch.
          const proposed = result?.toolCalls || [];
          if (proposed.length > 1) {
            detail = 'More than one action proposed in a turn.';
            return { text: '' };
          }
          if (proposed.length) {
            const { name, arguments: args } = proposed[0];
            if (
              (name !== 'astra_desktop' && !isAlias(name)) ||
              (name === 'astra_desktop' &&
                !['inspect', 'pressControl', 'fillField', 'selectTab'].includes(args?.action)) ||
              (args?.app != null && String(args.app).toLowerCase() !== 'aside')
            ) {
              detail = 'Unexpected tool or target.';
              return { text: '' };
            }
          }
          return result;
        },
      };
      const router = createRouter({
        registry,
        permissions: { evaluate: () => 'auto' },
        awaitApproval: () => 'deny',
        providers: local ? {} : { [id]: adapter },
        getProviderApiKey: () => apiKey,
        currentApp: () => front,
        checkSequenceTarget: (app) => app === 'Aside',
        plan: local ? (task) => planSequence(task, front) || plan(task, front) : undefined,
        getSystemPrompt: () =>
          'This is a simulated Aside browser. The supplied text describes the entire page. ' +
          'Use tools to perform the task. Set webOnly=true on all page button and field actions. ' +
          'Wait for verification before a second change. ' +
          instructions,
        maxIterations: 3,
        wallClockMs: 75000,
      });
      let passed = false;
      if (!scope.aborted && !halted) {
        try {
          const result = await router.run({
            providerId: id,
            model,
            signal: scope,
            prompt: local
              ? scenario.task
              : scenario.task + '\nSimulated Aside page: ' + JSON.stringify(world.snapshot()),
          });
          passed = world.complete() && !result.needsAttention && !detail;
          detail ||= passed ? scenario.success : 'Goal not reached.';
        } catch {
          // Provider prose, errors and arguments must never cross this boundary.
          detail ||= 'Action or target rejected.';
        }
      }
      if (signal?.aborted) throw new DOMException('Benchmark cancelled.', 'AbortError');
      if (deadline.signal.aborted) {
        detail = 'Benchmark time limit reached.';
        passed = false;
      }
      rows.push({ name: scenario.name, passed, ms: Math.round(performance.now() - start), calls, detail });
    }
  } finally {
    clearTimeout(timer);
  }
  // A transport failure can leave rows that were never attempted.
  const durations = rows
    .filter((row) => local || row.calls > 0)
    .map((row) => row.ms)
    .sort((a, b) => a - b);
  const mid = durations.length / 2;
  const medianMs = durations.length
    ? Math.round((durations[Math.ceil(mid) - 1] + durations[Math.floor(mid)]) / 2)
    : 0;
  return {
    id,
    model,
    passed: rows.filter((row) => row.passed).length,
    total: rows.length,
    elapsedMs: Math.round(performance.now() - started),
    medianMs,
    calls: rows.reduce((n, row) => n + row.calls, 0),
    rows,
  };
}

module.exports = { runBenchmark };
