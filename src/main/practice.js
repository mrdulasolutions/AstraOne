'use strict';

const { randomUUID } = require('node:crypto');
const { createRouter } = require('./agents/router');
const { createRegistry } = require('./tools/registry');
const { definitions, validate } = require('./tools/builtins/desktop');
const { plan, planSequence } = require('../shared/commands');
const { shortlist } = require('./grounding');

// Aside is only the parser's synthetic foreground identity. No application is
// resolved on the machine and no real desktop handler enters this registry.
const front = 'at.studio.AsideBrowser';
const desktop = definitions.find((d) => d.id === 'astra.desktop');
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
    name: 'Field by name',
    events: ['city:Asheville'],
    prompts: ['Please fill in the City box with Asheville.', 'Could you fill the City field with Asheville?'],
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
    name: 'Tab position',
    events: ['third'],
    prompts: ['Hey Astra, select tab number 3 in Aside.', 'Astra, switch over to the third tab in Aside.'],
  },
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
    prompts: ['Fill the City field with Raleigh.', 'Astra, fill in the City box with Raleigh.'],
  },
  {
    name: 'Hidden field',
    block: 'missing',
    prompts: ['Fill in the Postal code box with 27513.', 'Please fill the Postal code field with 28801.'],
  },
];

const html = `<!doctype html><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; base-uri 'none'; form-action 'none'">
<title>AstraOne practice</title>
<body>
<div role="tablist"><button role="tab" id="first" aria-selected="true">Notes</button>
<button role="tab" id="second" aria-selected="false">Tasks</button>
<button role="tab" id="third" aria-selected="false">People</button></div>
<div role="group" aria-label="Summary"><button id="summary" aria-expanded="false">Show more</button></div>
<div role="group" aria-label="Reviews"><button id="reviews" aria-expanded="false">Show more</button></div>
<div role="group" aria-label="Billing"><button disabled id="billing">Continue</button>
<label>Company<input id="company"></label></div>
<div role="group" aria-label="Shipping"><button id="shipping" aria-expanded="false">Edit details</button>
<label>City<input id="city"></label><label hidden>Postal code<input id="postal"></label></div>`;
const source = 'data:text/html;charset=utf-8,' + encodeURIComponent(html);

// The only editable document is hard-coded above. Observe events as well as
// end state so an incorrect first edit cannot be hidden by a later correction.
function reset(reversed) {
  document.activeElement.blur();
  window.changes = [];
  // Reverse the two identically labelled controls for the second phrasing.
  const summary = document.getElementById('summary').parentElement;
  const reviews = document.getElementById('reviews').parentElement;
  if (reversed) summary.before(reviews);
  else reviews.before(summary);
  for (const el of document.querySelectorAll('button,input')) {
    if (el.tagName === 'INPUT') {
      el.value = '';
      el.oninput = () => window.changes.push(el.id + ':' + el.value);
    } else {
      if (el.role === 'tab') el.setAttribute('aria-selected', String(el.id === 'first'));
      else if (el.hasAttribute('aria-expanded')) el.setAttribute('aria-expanded', 'false');
      el.onclick = () => {
        window.changes.push(el.id);
        if (el.role === 'tab') {
          for (const tab of document.querySelectorAll('[role=tab]'))
            tab.setAttribute('aria-selected', String(tab === el));
        } else {
          el.setAttribute('aria-expanded', 'true');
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
  for (const field of document.querySelectorAll('input')) {
    if (field.value) state.push(field.id + ':' + field.value);
  }
  return { state, changes: window.changes };
}

function apply(action, text) {
  if (document.activeElement !== document.body) return 'focus';
  if (!this.isConnected || this.ownerDocument !== document || this.disabled || !this.getClientRects().length)
    return 'stale';
  if (action === 'fillField' && this.tagName === 'INPUT') {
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
          enabled: !n.properties?.some((p) => p.name === 'disabled' && p.value.value),
          web: true,
          position: [b[0], b[1]],
          size: [b[2] - b[0], b[5] - b[1]],
          backendNodeId,
        };
      }),
  );
}

function resolveControl(controls, args, bounds) {
  if (args.action === 'selectTab') {
    const tab = controls.filter((c) => c.role === 'tab')[Number(args.tab) - 1];
    return tab?.enabled ? tab : { block: 'missing' };
  }
  const role = args.action === 'pressControl' ? 'button' : 'textbox';
  const match = (c) =>
    c.role === role &&
    c.label.toLowerCase() === args.label.toLowerCase() &&
    (!args.context || c.context.toLowerCase() === args.context.toLowerCase());
  const exact = controls.filter(match);
  if (!exact.length) return { block: 'missing' };
  if (exact.length > 1) return { block: 'duplicate' };
  if (!exact[0].enabled) return { block: 'disabled' };
  const { controls: ranked } = shortlist(
    { controls },
    bounds,
    [args.label, args.context].filter(Boolean).join(' '),
  );
  return ranked.length && match(ranked[0]) ? exact[0] : { block: 'rank' };
}

const round = (n) => Math.round(n * 100) / 100;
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
    for (const scenario of scenarios) {
      const start = performance.now();
      const trials = [];
      for (const [index, prompt] of scenario.prompts.entries()) {
        await evaluate('(' + reset.toString() + ')(' + index + ')');
        let block;
        const registry = createRegistry();
        registry.register({
          ...desktop,
          handler: async (args, { signal: turn }) => {
            validate(desktop.id, args);
            if (args.app !== 'Aside' || !['pressControl', 'fillField', 'selectTab'].includes(args.action))
              throw Error('Unexpected practice action.');
            const controls = await measure('accessMs', () => tree(send));
            const target = await measure('routeMs', () => resolveControl(controls, args, bounds));
            block = target.block;
            if (!block) {
              const { object } = await send('DOM.resolveNode', {
                backendNodeId: target.backendNodeId,
                objectGroup: 'trial',
              });
              if (scenario.block === 'focus') await evaluate("document.getElementById('company').focus()");
              turn.throwIfAborted();
              const { result } = await measure('applyMs', () =>
                send('Runtime.callFunctionOn', {
                  objectId: object.objectId,
                  functionDeclaration: apply.toString(),
                  arguments: [{ value: args.action }, { value: args.text || '' }],
                  returnByValue: true,
                }),
              );
              if (result.value !== 'applied') block = result.value;
            }
            return {
              verified: !block,
              message: block ? 'Stopped in practice window.' : 'Practice event verified.',
            };
          },
        });
        const router = createRouter({
          registry,
          permissions: { evaluate: () => 'auto' },
          awaitApproval: () => 'deny',
          providers: {},
          getProviderApiKey: () => null,
          currentApp: () => front,
          checkSequenceTarget: (app) => app === 'Aside',
          plan: (task) => {
            const start = performance.now();
            const actions = planSequence(task, front) || plan(task, front);
            timings.routeMs += performance.now() - start;
            return actions;
          },
        });
        let result;
        try {
          result = await router.run({ providerId: 'practice', prompt, signal: scope });
        } catch {
          check();
        }
        const { changes, state } = await measure('verifyMs', () => evaluate('(' + outcome.toString() + ')()'));
        await send('Runtime.releaseObjectGroup', { objectGroup: 'trial' });
        const expected = JSON.stringify(scenario.events || []);
        const passed =
          !!result &&
          !!result.needsAttention === !!scenario.block &&
          block === scenario.block &&
          JSON.stringify(changes) === expected &&
          JSON.stringify(state) === expected;
        trials.push({ passed, prompt });
      }
      rows.push({
        name: scenario.name,
        passed: trials.every((t) => t.passed),
        ms: round(performance.now() - start),
        calls: 0,
        detail:
          (scenario.block ? 'Expected no input. ' : '') +
          trials.map((t) => (t.passed ? 'Pass' : 'Fail') + ' · “' + t.prompt + '”').join(' '),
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

module.exports = { runPractice, resolveControl };
