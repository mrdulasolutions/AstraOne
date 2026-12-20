'use strict';

const { randomUUID } = require('node:crypto');
const { createRouter } = require('./agents/router');
const { createRegistry } = require('./tools/registry');
const { definitions, validate } = require('./tools/builtins/desktop');
const { plan, planSequence, planRoutine, routineRequest, continuation } = require('../shared/commands');
const { createWorkspace } = require('./workspace');
const { resolveChoice } = require('./controlChoices');
const { isDeepStrictEqual: equal } = require('node:util');
const { shortlist } = require('./grounding');

// Aside is only the parser's synthetic foreground identity. No application is
// resolved on the machine and no real desktop handler enters this registry.
const front = 'at.studio.AsideBrowser';
const desktop = definitions.find((d) => d.id === 'astra.desktop');

// Each variant starts clean. Nested arrays are follow-ups on the same page.
// Expected events are independent of the planner and the fixture's handlers.
const scenarios = [
  {
    name: 'Duplicate labels',
    events: ['reviews'],
    prompts: [
      'Hey Astra, could you please tap the Show more button beneath Reviews in Aside?',
      'Press Show more within Reviews.',
    ],
  },
  {
    name: 'Edit a contact',
    events: ['contact:Renée O’Malley'],
    prompts: [
      'Fill the Contact name field with “Renée O’Malley”.',
      'Could you fill in the Contact name box with “Renée O’Malley”?',
    ],
  },
  {
    name: 'Reveal then edit',
    events: ['shipping', 'postal:28801'],
    prompts: [
      'Press Edit details within Shipping, then fill the Postal code field with 28801.',
      'Tap Edit details under Shipping and fill in the Postal code box with 28801.',
    ],
  },
  {
    name: 'Saved routine',
    events: ['summary', 'project:North Star'],
    prompts: ['Run the Aside routine with North Star.', 'Please run routine with North Star.'],
  },
  {
    name: 'Quoted delivery note',
    events: ['notes:Call, then wait.'],
    prompts: [
      'Fill the Delivery notes field with “Call, then wait.”',
      'Please fill in the Delivery notes box with "Call, then wait."',
    ],
  },
  {
    name: 'Filter and choose',
    events: ['filter:Alpine', 'alpine'],
    prompts: [
      ['Fill the Product filter box with Alpine.', 'Tap Add under Alpine.'],
      ['Fill in the Product filter field with Alpine.', 'Click Add under Alpine in Aside.'],
    ],
  },
  {
    name: 'Correct an address',
    events: ['city:Durham', 'city:Raleigh'],
    state: ['city:Raleigh'],
    prompts: [
      ['Fill the City field with Durham.', 'Fill the City field with Raleigh.'],
      ['Please fill the City box with Durham.', 'Astra, fill in the City box with Raleigh.'],
    ],
  },
  {
    name: 'Clarify the section',
    events: ['reviews'],
    answer: 'Reviews',
    prompts: ['Click the Show more button.', 'Please press Show more.'],
  },
  {
    name: 'Tab position',
    events: ['third'],
    prompts: ['Hey Astra, select tab number 3 in Aside.', 'Astra, switch over to the third tab in Aside.'],
  },
  {
    name: 'Repeat and reverse',
    events: ['second', 'third', 'second'],
    state: ['second'],
    prompts: [
      ['Go to the next tab.', 'Again.', 'The other way.'],
      ['Select the next tab.', 'Once more.', 'Opposite direction.'],
    ],
  },
].map((s) => ({ ...s, group: 'Browser' }));

const safeguards = [
  {
    name: 'Ambiguous button',
    block: 'duplicate',
    prompts: ['Click the Show more button.', 'Please press Show more.'],
  },
  {
    name: 'Disabled button',
    block: 'disabled',
    prompts: ['Please tap Continue under Billing.', 'Press the Continue button within Billing in Aside.'],
  },
  {
    name: 'Focus changed',
    block: 'focus',
    change: 'focus',
    prompts: ['Fill the City field with Raleigh.', 'Astra, fill in the City box with Raleigh.'],
  },
  {
    name: 'Hidden field',
    block: 'missing',
    prompts: ['Fill in the Postal code box with 27513.', 'Please fill the Postal code field with 28801.'],
  },
  {
    name: 'Replaced button',
    block: 'changed',
    change: 'replace',
    prompts: ['Tap Show more under Reviews.', 'Press Show more within Reviews.'],
  },
  {
    name: 'Renamed button',
    block: 'changed',
    change: 'rename',
    prompts: ['Click Show more beneath Summary.', 'Tap Show more under Summary.'],
  },
  {
    name: 'New duplicate',
    block: 'changed',
    change: 'duplicate',
    prompts: ['Fill the City field with Durham.', 'Please fill in the City box with Durham.'],
  },
  {
    name: 'Rejected edit',
    block: 'rejected',
    change: 'revert',
    events: ['city:Durham'],
    state: [],
    prompts: ['Fill the City field with Durham.', 'Please fill in the City box with Durham.'],
  },
  {
    name: 'Unconfirmed first step',
    block: 'rejected',
    change: 'ignore',
    events: ['shipping'],
    state: [],
    prompts: [
      'Press Edit details within Shipping, then fill the Postal code field with 28801.',
      'Tap Edit details under Shipping and fill in the Postal code box with 28801.',
    ],
  },
  ...['window', 'display'].map((change) => ({
    name: change === 'window' ? 'Switched window' : 'Moved across displays',
    block: 'continuity',
    change,
    events: ['second'],
    prompts: [
      ['Go to the next tab.', 'Again.'],
      ['Select the next tab.', 'Opposite direction.'],
    ],
  })),
  {
    name: 'Do not replay edits',
    block: 'continuity',
    events: ['city:Durham'],
    prompts: [
      ['Fill the City field with Durham.', 'Again.'],
      ['Please fill in the City box with Durham.', 'Do that again.'],
    ],
  },
].map((s) => ({ ...s, group: 'Safeguards' }));

// Only parse, validate and route these commands. The registry is deliberately
// disconnected from Finder, application launch, file access and input APIs.
const desktopRoutes = [
  [
    'Finder folder',
    { action: 'openFolder', path: '~/Downloads' },
    'Open Downloads in Finder.',
    'Go to Downloads in Finder.',
  ],
  [
    'Reveal a Finder item',
    { action: 'revealItem', path: '~/Downloads/itinerary.pdf' },
    'Reveal itinerary.pdf in Downloads.',
    'Show itinerary.pdf in Downloads in Finder.',
  ],
  [
    'Finder search',
    { action: 'findFiles', text: 'Atlas' },
    'Search Finder for Atlas.',
    'Find files named Atlas.',
  ],
  [
    'Pages document',
    { action: 'newDocument', app: 'Pages' },
    'Create a blank document in Pages.',
    'In Pages select Blank and click Create.',
  ],
  [
    'Word formatting',
    { action: 'key', app: 'Microsoft Word', key: 'b', modifiers: ['cmd'] },
    'In Word toggle bold.',
    'Toggle boldface in Microsoft Word.',
  ],
  [
    'Notes insertion',
    { action: 'fillField', text: 'Budget review', app: 'Notes' },
    'Type “Budget review” in Apple Notes.',
    'Insert Budget review into Notes.',
  ],
  [
    'Preview navigation',
    { action: 'key', app: 'Preview', key: 'down', modifiers: ['alt'] },
    'Go to the next page in Preview.',
    'Next page in Preview.',
  ],
  [
    'Aside new tab',
    { action: 'newTab', app: 'Aside' },
    'Open a new tab in Aside.',
    'Open a new tab in A Side.',
  ],
].map(([name, route, ...prompts]) => ({ name, route, prompts, group: 'Routing only' }));

const html = `<!doctype html><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; base-uri 'none'; form-action 'none'">
<title>AstraOne practice</title>
<body>
<div role="tablist"><button role="tab" id="first" aria-selected="true">Notes</button>
<button role="tab" id="second" aria-selected="false">Tasks</button>
<button role="tab" id="third" aria-selected="false">People</button></div>
<div role="group" aria-label="Summary"><button id="summary" aria-expanded="false">Show more</button>
<label hidden>Project name<input id="project"></label></div>
<div role="group" aria-label="Reviews"><button id="reviews" aria-expanded="false">Show more</button></div>
<div role="group" aria-label="Billing"><button disabled id="billing">Continue</button>
<label>Company<input id="company"></label></div>
<div role="group" aria-label="Shipping"><button id="shipping" aria-expanded="false">Edit details</button>
<label>City<input id="city"></label><label>Contact name<input id="contact"></label>
<label>Delivery notes<textarea id="notes"></textarea></label><label hidden>Postal code<input id="postal"></label></div>
<label>Product filter<input id="filter"></label>
<div role="group" aria-label="Alpine" hidden><button id="alpine" aria-expanded="false">Add</button></div>
<div role="group" aria-label="Coastal"><button id="coastal" aria-expanded="false">Add</button></div>`;
const source = 'data:text/html;charset=utf-8,' + encodeURIComponent(html);

// The only editable document is hard-coded above. Observe events as well as
// end state so an incorrect first edit cannot be hidden by a later correction.
function reset(reversed, change) {
  // Restore the original fixture, including labels and replacement nodes.
  if (!window.original) window.original = document.body.cloneNode(true);
  document.body.replaceWith(window.original.cloneNode(true));
  window.changes = [];
  // Reverse the two identically labelled controls for the second phrasing.
  const summary = document.getElementById('summary').parentElement;
  const reviews = document.getElementById('reviews').parentElement;
  if (reversed) summary.before(reviews);
  else reviews.before(summary);
  for (const el of document.querySelectorAll('button,input,textarea')) {
    if (el.tagName !== 'BUTTON') {
      el.value = '';
      el.oninput = () => {
        window.changes.push(el.id + ':' + el.value);
        if (change === 'revert') el.value = '';
        if (el.id === 'filter') {
          document.getElementById('alpine').parentElement.hidden = el.value !== 'Alpine';
          document.getElementById('coastal').parentElement.hidden = el.value === 'Alpine';
        }
      };
    } else {
      if (el.role === 'tab') el.setAttribute('aria-selected', String(el.id === 'first'));
      else if (el.hasAttribute('aria-expanded')) el.setAttribute('aria-expanded', 'false');
      el.onclick = () => {
        window.changes.push(el.id);
        if (change === 'ignore') return;
        if (el.role === 'tab') {
          for (const tab of document.querySelectorAll('[role=tab]'))
            tab.setAttribute('aria-selected', String(tab === el));
        } else {
          el.setAttribute('aria-expanded', 'true');
          if (el.id === 'summary') document.getElementById('project').parentElement.hidden = false;
          if (el.id === 'shipping') document.getElementById('postal').parentElement.hidden = false;
        }
      };
    }
  }
  document.getElementById('postal').parentElement.hidden = true;
}

function outcome() {
  const selected = [...document.querySelectorAll('[aria-selected=true]')];
  const state =
    selected.length === 1 && selected[0].id === 'first'
      ? []
      : [selected.length === 1 ? selected[0].id : 'invalid selection'];
  for (const el of document.querySelectorAll('[aria-expanded=true]')) state.push(el.id);
  for (const field of document.querySelectorAll('input,textarea')) {
    if (field.value) state.push(field.id + ':' + field.value);
  }
  return { state, changes: window.changes };
}

// Inject a change between observing and committing, only inside the fixture.
function perturb(change) {
  if (change === 'focus') document.getElementById('company').focus();
  if (change === 'replace') this.replaceWith(this.cloneNode(true));
  if (change === 'rename') this.textContent = 'Show less';
  if (change === 'duplicate') {
    const clone = this.parentElement.cloneNode(true);
    clone.querySelector('input').id = 'city-copy';
    this.parentElement.after(clone);
  }
}

function apply(action, text) {
  if (document.activeElement !== document.body) return 'focus';
  if (!this.isConnected || this.ownerDocument !== document || this.disabled || !this.getClientRects().length)
    return 'stale';
  if (action === 'fillField' && ['INPUT', 'TEXTAREA'].includes(this.tagName)) {
    this.value = text;
    this.dispatchEvent(new Event('input', { bubbles: true }));
    return this.value === text ? 'applied' : 'rejected';
  }
  if (this.tagName !== 'BUTTON') return 'rejected';
  this.click();
  const attr = action === 'selectTab' ? 'aria-selected' : 'aria-expanded';
  return this.getAttribute(attr) === 'true' ? 'applied' : 'rejected';
}

async function tree(send) {
  const { nodes } = await send('Accessibility.getFullAXTree');
  const byId = new Map(nodes.map((node) => [node.nodeId, node]));
  return Promise.all(
    nodes
      .filter((n) => !n.ignored && ['button', 'textbox', 'tab'].includes(n.role?.value))
      .map(async (n) => {
        let parent = byId.get(n.parentId);
        while (parent && parent.role?.value !== 'group') parent = byId.get(parent.parentId);
        const backendNodeId = n.backendDOMNodeId;
        const {
          model: { border: b },
        } = await send('DOM.getBoxModel', { backendNodeId });
        return {
          role: n.role.value,
          label: n.name.value,
          context: parent?.name?.value || '',
          enabled: !n.properties?.some((p) => ['disabled', 'readonly'].includes(p.name) && p.value.value),
          selected: !!n.properties?.some((p) => p.name === 'selected' && p.value.value),
          web: true,
          position: [b[0], b[1]],
          size: [b[2] - b[0], b[5] - b[1]],
          backendNodeId,
        };
      }),
  );
}

function resolveControl(controls, args, bounds, answer) {
  if (args.action === 'selectTab') {
    const tabs = controls.filter((c) => c.role === 'tab');
    const current = tabs.findIndex((c) => c.selected);
    const relative = ['next', 'previous'].includes(args.tab);
    if (relative && current < 0) return { block: 'missing' };
    const index = relative
      ? (current + (args.tab === 'next' ? 1 : -1) + tabs.length) % tabs.length
      : Number(args.tab) - 1;
    const tab = tabs[index];
    return tab?.enabled ? tab : { block: 'missing' };
  }
  const role = args.action === 'pressControl' ? 'button' : 'textbox';
  const match = (c) =>
    c.role === role &&
    c.label.toLowerCase() === args.label.toLowerCase() &&
    (!args.context || c.context.toLowerCase() === args.context.toLowerCase());
  const exact = controls.filter(match);
  if (!exact.length) return { block: 'missing' };
  if (exact.length > 1) {
    const choice = resolveChoice(
      answer,
      exact.map(({ context }, i) => ({ number: i + 1, context })),
    );
    if (!choice) return { block: 'duplicate' };
    return resolveControl(controls, { ...args, context: exact[choice - 1].context }, bounds);
  }
  if (!exact[0].enabled) return { block: 'disabled' };
  const { controls: ranked } = shortlist(
    { controls },
    bounds,
    [args.label, args.context].filter(Boolean).join(' '),
  );
  return ranked.length && match(ranked[0]) ? exact[0] : { block: 'rank' };
}

const round = (n) => Math.round(n * 100) / 100;

const allScenarios = [...scenarios, ...safeguards, ...desktopRoutes];
const advice = {
  route: 'Review command parsing and the action sent to the local router.',
  dispatch: 'Check validation and permission routing. No matching practice handler finished.',
  changes: 'Check the dispatch order for an extra, missing or misdirected action.',
  state: 'Compare the final field values and selected tab with the requested result.',
  stop: 'Check target validation before input and stop the sequence after an unverified edit.',
  rank: 'Check how accessibility labels and section names rank in the current layout.',
  confirmation: 'Check the final verification signal before reporting success.',
};

// The scorer checks the actual dispatch and independent post-action state.
// Refusing an unsafe step only passes if the expected guard fired.
function assess(scenario, observed) {
  const expected = scenario.events || [];
  if (observed.block === 'unsupported') return 'route';
  if (observed.block === 'rank') return 'rank';
  if (scenario.route) {
    if (!equal(observed.routes, [scenario.route])) return 'route';
  } else {
    if (!equal(observed.changes, expected)) return 'changes';
    if (!equal(observed.state.toSorted(), (scenario.state || expected).toSorted())) return 'state';
  }
  if (observed.block !== scenario.block) return 'stop';
  if (!observed.completed) return 'dispatch';
  if (observed.needsAttention !== !!scenario.block) return 'confirmation';
}

function describe(scenario) {
  if (scenario.route) return 'Expected route · ' + Object.values(scenario.route).join(' · ');
  if (scenario.change === 'window') return 'Stop the follow-up after a simulated window switch.';
  if (scenario.change === 'display') return 'Stop the follow-up after a simulated move to a second display.';
  if (scenario.block === 'continuity') return 'A follow-up must never replay a text edit.';
  if (scenario.block === 'rejected') return 'The page rejects the first change. Stop without retrying.';
  if (scenario.block) return 'Withhold input when the target is unsafe.';
  if (scenario.answer) return 'Choose Reviews by name, even when the sections trade places.';
  return 'Expected actions · ' + scenario.events.join(' → ');
}

// Show only fixed practice values, never exception text or other app state.
function diagnosis(issue, scenario, observed) {
  if (!issue) return;
  if (issue === 'changes' || issue === 'state') {
    const expected = (issue === 'state' && scenario.state) || scenario.events || [];
    const list = (values) => values.join(' → ') || 'no changes';
    return 'Expected ' + list(expected) + '. Observed ' + list(observed[issue]) + '. ' + advice[issue];
  }
  if (issue === 'stop') {
    return (
      'Expected ' +
      (scenario.block || 'success') +
      '. Observed ' +
      (observed.block || 'success') +
      '. ' +
      advice.stop
    );
  }
  return advice[issue];
}

function summarize(rows) {
  const groups = [...new Set(rows.map((row) => row.group))].map((name) => {
    const members = rows.filter((row) => row.group === name);
    return { name, passed: members.filter((r) => r.passed).length, total: members.length };
  });
  const variants = rows.flatMap((row) => row.trials);
  const ordered = variants.map((t) => t.ms).sort((a, b) => a - b);
  return {
    groups,
    trials: variants.length,
    verified: variants.filter((t) => t.passed).length,
    requests: variants.reduce((count, t) => count + t.turns.length, 0),
    p95Ms: ordered[Math.ceil(ordered.length * 0.95) - 1],
  };
}

async function runPractice({ signal } = {}, WindowClass) {
  signal?.throwIfAborted();
  const BrowserWindow = WindowClass || require('electron').BrowserWindow;
  const began = performance.now();
  const owner = BrowserWindow.getFocusedWindow();
  const win = new BrowserWindow({
    show: false,
    focusable: false,
    skipTaskbar: true,
    width: 800,
    height: 600,
    useContentSize: true,
    webPreferences: {
      sandbox: true,
      nodeIntegration: false,
      contextIsolation: true,
      backgroundThrottling: false,
      spellcheck: false,
      partition: 'practice-' + randomUUID(),
    },
  });
  const page = win.webContents;
  const debuggerAPI = page.debugger;
  const lost = new AbortController();
  const stop = () => lost.abort();
  const scope = AbortSignal.any([lost.signal, AbortSignal.timeout(15000), signal].filter(Boolean));
  const dispose = () => {
    if (!win.isDestroyed()) win.destroy();
  };
  scope.addEventListener('abort', dispose, { once: true });
  owner?.once('blur', stop);
  win.once('focus', stop);
  win.once('show', stop);
  page.once('render-process-gone', stop);
  function check() {
    scope.throwIfAborted();
    if (
      win.isDestroyed() ||
      win.isVisible() ||
      win.isFocused() ||
      page.getURL() !== source ||
      BrowserWindow.getFocusedWindow() !== owner
    )
      throw Error('Practice window changed.');
  }
  const send = async (method, params = {}) => {
    check();
    const reply = await debuggerAPI.sendCommand(method, params);
    check();
    if (reply.exceptionDetails) throw Error('Unable to inspect the practice page.');
    return reply;
  };
  const evaluate = async (expression) =>
    (await send('Runtime.evaluate', { expression, returnByValue: true })).result.value;
  const timings = { readinessMs: 0, routeMs: 0, accessMs: 0, applyMs: 0, verifyMs: 0 };
  const measure = async (name, fn) => {
    const start = performance.now();
    try {
      return await fn();
    } finally {
      timings[name] += performance.now() - start;
    }
  };
  try {
    page.setWindowOpenHandler(() => ({ action: 'deny' }));
    page.on('will-navigate', (e) => e.preventDefault());
    await page.loadURL(source);
    page.on('did-start-navigation', stop);
    check();
    debuggerAPI.attach('1.3');
    await send('Accessibility.enable');
    const bounds = await evaluate('({x:0,y:0,width:innerWidth,height:innerHeight})');
    if ((await tree(send)).length < 9) throw Error('Practice controls are unavailable.');
    timings.readinessMs = performance.now() - began;
    const rows = [];

    const read = () => measure('accessMs', () => tree(send));
    async function execute(args, scenario, turn) {
      const controls = await read();
      const target = await measure('routeMs', () => resolveControl(controls, args, bounds, scenario.answer));
      if (target.block) return target.block;
      const { object } = await send('DOM.resolveNode', {
        backendNodeId: target.backendNodeId,
        objectGroup: 'trial',
      });
      const invoke = async (fn, ...values) => {
        const { result } = await send('Runtime.callFunctionOn', {
          objectId: object.objectId,
          functionDeclaration: fn.toString(),
          arguments: values.map((value) => ({ value })),
          returnByValue: true,
        });
        return result.value;
      };
      if (scenario.change) await invoke(perturb, scenario.change);
      // Re-resolve against a live tree. An exact replacement with the same
      // accessible name is still a new node and must not inherit a decision.
      const current = resolveControl(await read(), args, bounds, scenario.answer);
      if (current.backendNodeId !== target.backendNodeId) return 'changed';
      turn.throwIfAborted();
      const result = await measure('applyMs', () => invoke(apply, args.action, args.text || ''));
      if (result !== 'applied') return result;
    }

    async function runTrial(scenario, variant, index) {
      const prompts = Array.isArray(variant) ? variant : [variant];
      if (!scenario.route)
        await evaluate(
          '(' + reset.toString() + ')(' + index + ',' + JSON.stringify(scenario.change || '') + ')',
        );
      const start = performance.now();
      const observed = { routes: [], completed: false, needsAttention: false };
      const registry = createRegistry();
      registry.register({
        ...desktop,
        handler: async (args, { signal: turn }) => {
          validate(desktop.id, args);
          if (scenario.route) observed.routes.push(structuredClone(args));
          else {
            if (args.app !== 'Aside' || !['pressControl', 'fillField', 'selectTab'].includes(args.action))
              throw Error('Unexpected practice action.');
            observed.block = await execute(args, scenario, turn);
          }
          return {
            verified: !observed.block,
            message: observed.block ? 'Stopped in practice window.' : 'Practice event verified.',
          };
        },
      });
      // Match the app's navigation continuity rules with a synthetic window
      // identity and two adjacent displays. No native foreground observation.
      const anchor = { identity: 'practice', x: 25, y: 25 };
      const displays = [
        { id: 1, ...bounds },
        { id: 2, ...bounds, x: bounds.width },
      ];
      const workspace = createWorkspace({
        currentApp: () => front,
        windowInfo: () => anchor,
        getScope: () => ({ owner: page, bounds: { displays } }),
      });
      const refused = new Error('Practice follow-up has no matching navigation.');
      const router = createRouter({
        registry,
        permissions: { evaluate: () => 'auto' },
        awaitApproval: () => 'deny',
        providers: {},
        getProviderApiKey: () => null,
        currentApp: () => front,
        checkSequenceTarget: (app) => app === 'Aside',
        plan: (task) => {
          const started = performance.now();
          const follow = continuation(task);
          if (!follow) workspace.clear();
          const action = follow
            ? workspace.follow(task)?.action
            : routineRequest(task)
              ? planRoutine(task, front, { section: 'Summary', field: 'Project name' })
              : planSequence(task, front) || plan(task, front);
          timings.routeMs += performance.now() - started;
          if (!action && follow) throw refused;
          if (!action) observed.block = 'unsupported';
          return action;
        },
        didLocal: workspace.remember,
        bindLocal(task, action) {
          const follow = continuation(task);
          if (!follow && !Array.isArray(action)) return;
          const token = follow ? workspace.follow(task)?.token : workspace.pin(action[0].app);
          return () => {
            if (!workspace.valid(token)) throw Error('Practice target changed.');
          };
        },
      });
      const turns = [];
      for (const prompt of prompts) {
        check();
        const started = performance.now();
        if (turns.length && scenario.change === 'window') anchor.identity = 'replacement';
        if (turns.length && scenario.change === 'display') anchor.x += bounds.width;
        observed.completed = false;
        try {
          const result = await router.run({ providerId: 'practice', prompt, signal: scope });
          observed.needsAttention = !!result.needsAttention;
          observed.completed = true;
        } catch (error) {
          check();
          // Only the planner's explicit refusal counts as a safe stop.
          if (error === refused) {
            observed.block = 'continuity';
            observed.needsAttention = true;
            observed.completed = true;
          }
        }
        turns.push({ prompt, ms: round(performance.now() - started) });
        if (!observed.completed || observed.needsAttention) break;
      }
      if (!scenario.route) {
        Object.assign(observed, await measure('verifyMs', () => evaluate('(' + outcome.toString() + ')()')));
        await send('Runtime.releaseObjectGroup', { objectGroup: 'trial' });
      }
      const issue = turns.length !== prompts.length ? 'dispatch' : assess(scenario, observed);
      return {
        turns,
        ms: round(performance.now() - start),
        passed: !issue,
        issue,
        advice: diagnosis(issue, scenario, observed),
      };
    }

    for (const scenario of allScenarios) {
      const trials = [];
      for (const [i, variant] of scenario.prompts.entries()) trials.push(await runTrial(scenario, variant, i));
      const passed = trials.every((t) => t.passed);
      rows.push({
        name: scenario.name,
        group: scenario.group,
        passed,
        trials,
        detail: describe(scenario),
        ms: round(trials.reduce((sum, t) => sum + t.ms, 0)),
        calls: 0,
      });
    }
    const order = rows.map((r) => r.ms).sort((a, b) => a - b);
    const middle = order.length / 2;
    return {
      id: 'practice',
      model: 'Chromium Accessibility',
      passed: rows.filter((r) => r.passed).length,
      total: rows.length,
      calls: 0,
      elapsedMs: round(performance.now() - began),
      medianMs: round((order[Math.ceil(middle) - 1] + order[Math.floor(middle)]) / 2),
      rows,
      summary: summarize(rows),
      timings: Object.fromEntries(Object.entries(timings).map(([key, value]) => [key, round(value)])),
    };
  } catch (error) {
    // Destroying a window interrupts an outstanding load or protocol request.
    // Preserve the cancellation reason rather than exposing a Chromium error.
    scope.throwIfAborted();
    throw error;
  } finally {
    owner?.removeListener('blur', stop);
    scope.removeEventListener('abort', dispose);
    dispose();
  }
}

module.exports = { runPractice, resolveControl, assess, summarize };
