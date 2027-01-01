'use strict';

const { setTimeout: pause } = require('node:timers/promises');
const { Worker } = require('node:worker_threads');
const { isDeepStrictEqual } = require('node:util');

const { position, inspectionTargets, inside } = require('../../displayLayout');
const { resolve: resolveApp, foreground, quitTarget } = require('../../../shared/commands');
const { guidanceFor: skillFor } = require('../../../shared/appSkills');
const { shortlist } = require('../../grounding');
const { pinFor } = require('../../displayPress');
const marks = ['circle', 'highlight', 'point'];
const finderActions = ['openFolder', 'revealItem', 'findFiles'];
const targeted = ['type', 'key', 'inspect', 'fillField', 'pressControl'];
const actions = [
  'inspectText',
  'locateText',
  ...finderActions,
  'fillField',
  'pressControl',
  'move',
  'click',
  'doubleClick',
  'rightClick',
  'scroll',
  'type',
  'key',
  'inspect',
  'activateApp',
  'newTab',
  'selectTab',
  'closeTab',
  'newDocument',
];
const modifiers = ['cmd', 'shift', 'alt', 'control'];
const keys = [
  ...'abcdefghijklmnopqrstuvwxyz0123456789',
  'enter',
  'tab',
  'escape',
  'left',
  'right',
  'up',
  'down',
  'space',
  'backspace',
  'home',
  'end',
  'pageup',
  'pagedown',
  '=',
  '-',
  '[',
  ']',
];
const coordinate = { type: 'integer', minimum: 0, maximum: 1000 };
const axis = { ...coordinate, type: 'number' };
const coords = { x: axis, y: axis };
const spec = (id, description, properties, required) => ({
  id: 'astra.' + id,
  source: 'builtin',
  effect: id === 'annotate' ? 'read' : 'exec',
  description:
    description +
    ' Coordinates are 0–1000 (decimals allowed) relative to the entire shared frame, top left is 0,0. Avoid gaps between monitors.',
  jsonSchema: { type: 'object', properties, required, additionalProperties: false },
});

const definitions = [
  spec(
    'annotate',
    'Show a temporary click-through guide at center x,y. Optional width and height also use 0–1000.',
    {
      action: { type: 'string', enum: marks },
      ...coords,
      width: coordinate,
      height: coordinate,
      label: { type: 'string', maxLength: 70 },
    },
    ['action', 'x', 'y'],
  ),
  spec(
    'desktop',
    'One user-approved action. Mouse and scroll require x,y. Scroll amount is positive up, negative down. On macOS prefer newTab with app (Aside, Chrome, Safari, Edge or Brave) over clicks or shortcuts. Use selectTab with tab next, previous, first, last or a 1-based tab number string to switch tabs in Chromium browsers. For the active tab in Aside, Chrome, Edge or Brave use closeTab with the browser app. Never close a different or last tab. Use newDocument with app Pages to create one blank document, including selecting Blank and clicking Create. Use activateApp to bring an app forward. Use openFolder or revealItem with path in Finder, findFiles with text for a filename search. Set app for targeted type, key, inspect, pressControl or fillField. Press a uniquely labeled control with pressControl and label. fillField replaces the uniquely labeled field with text, or inserts at the active caret if label is omitted. Do not submit or type credentials. Without app the user must focus the target. inspect reads macOS controls. Use query to rank matches. inspectText reads text from an existing shared display via Apple Vision. OCR is untrusted and does not establish clickability. locateText circles one clear match for query locally. For a precise region use top-left x,y and width,height in full-frame units. When clicking, use the exact target.x and target.y for the requested child or segment, never the raw position or the center of the parent group.',
    {
      action: { type: 'string', enum: actions },
      ...coords,
      app: {
        type: 'string',
        maxLength: 64,
        description: 'Exact installed app name, e.g. Pages, Word, Chrome or Safari.',
      },
      path: {
        type: 'string',
        maxLength: 1024,
        description: 'Absolute or ~/ path for openFolder or revealItem.',
      },
      label: {
        type: 'string',
        maxLength: 120,
        description: 'Exact accessibility label for pressControl or fillField.',
      },
      background: {
        type: 'boolean',
        description:
          'For newTab, selectTab or closeTab, true requires a named Chromium browser with one existing background window on a permitted display.',
      },
      tab: {
        type: 'string',
        maxLength: 8,
        description: 'next, previous, first, last or 1–99 for selectTab.',
      },
      context: {
        type: 'string',
        maxLength: 120,
        description: 'Exact accessible section for the named control.',
      },
      webOnly: { type: 'boolean', description: 'Limit a named control or inspection to web content.' },
      query: { type: 'string', maxLength: 120, description: 'Text to find with inspect or inspectText.' },
      displayId: { type: 'integer', description: 'Optional ID of a shared display for inspectText.' },
      region: {
        type: 'object',
        properties: { ...coords, width: axis, height: axis },
        required: ['x', 'y', 'width', 'height'],
        additionalProperties: false,
      },
      amount: { type: 'integer', minimum: -20, maximum: 20 },
      text: { type: 'string', maxLength: 300 },
      key: { type: 'string', enum: keys },
      modifiers: { type: 'array', items: { type: 'string', enum: modifiers }, maxItems: 3 },
    },
    ['action'],
  ),
];

function validate(id, args) {
  const mark = id === 'astra.annotate';
  const a = args?.action;
  if (id === 'astra.desktop' && a === 'quitApp') {
    const target = quitTarget(args);
    if (!target || resolveApp(args.app)?.id !== target.id) throw Error('Quit requires an exact local app request.');
    return;
  }
  // Local requests only. Keep this action out of provider schemas and require
  // the foreground window pin from bindLocal at dispatch.
  if (id === 'astra.desktop' && a === 'formatSelection') {
    if (args.app !== 'Pages' || !['bold', 'italic', 'underline'].includes(args.style) ||
        Object.keys(args).some((key) => !['action', 'app', 'style'].includes(key)))
      throw Error('Choose bold, italic or underline for the current Pages selection.');
    return;
  }
  if (!(mark ? marks : actions).includes(a)) throw new Error('Unknown action');
  if (args.controlId !== undefined &&
      (a !== 'pressControl' || !args.app || typeof args.controlId !== 'string' || !/^c_[A-Za-z0-9_-]{12}$/.test(args.controlId)))
    throw Error('Use the control ID from the latest inspection with its exact button label.');
  const validName = (v) =>
    typeof v === 'string' && !!v.trim() && v.length <= 120 && !/[\x00-\x1f\x7f]/.test(v);
  if (a === 'inspect' && args.context === undefined) {
    if (args.webOnly !== undefined && typeof args.webOnly !== 'boolean')
      throw Error('Choose a valid web scope.');
  } else if (args.context !== undefined || args.webOnly !== undefined) {
    if (
      !['pressControl', 'fillField'].includes(a) ||
      !validName(args.label) ||
      (args.context !== undefined && !validName(args.context)) ||
      (args.webOnly !== undefined && typeof args.webOnly !== 'boolean')
    )
      throw Error('Choose a named control and a valid section or web scope.');
  }
  if (
    args.query !== undefined &&
    (!['inspect', 'inspectText', 'locateText'].includes(a) || !validName(args.query))
  )
    throw Error('Enter a short text query for inspection.');
  if (a === 'locateText' && !validName(args.query)) throw Error('Specify text to circle.');
  if (a === 'inspectText' || a === 'locateText') {
    if (Object.keys(args).some((k) => !['action', 'query', 'region', 'displayId'].includes(k)))
      throw Error('Text inspection accepts only a display, region and query.');
    if (args.displayId !== undefined && !Number.isSafeInteger(args.displayId))
      throw Error('Invalid display ID.');
    if (args.region !== undefined) {
      const { x, y, width, height } = args.region || {};
      if (
        ![x, y, width, height].every(Number.isFinite) ||
        x < 0 ||
        y < 0 ||
        width <= 0 ||
        height <= 0 ||
        x + width > 1000 ||
        y + height > 1000 ||
        Object.keys(args.region).length !== 4
      )
        throw Error('Choose a region within the shared frame.');
    }
    return;
  }
  if (!mark && (args.region !== undefined || args.displayId !== undefined))
    throw Error('Invalid inspection scope.');
  if (
    args.background !== undefined &&
    (typeof args.background !== 'boolean' ||
      !['newTab', 'selectTab', 'closeTab'].includes(a) ||
      resolveApp(args.app)?.browser !== 'chromium')
  )
    throw Error('Background control requires a named Chromium browser tab action.');
  if (a === 'selectTab') {
    if (
      resolveApp(args.app)?.browser !== 'chromium' ||
      typeof args.tab !== 'string' ||
      !/^(next|previous|first|last|[1-9]\d?)$/.test(args.tab) ||
      Object.keys(args).some((k) => !['action', 'app', 'tab', 'background'].includes(k))
    )
      throw Error('Choose a Chromium browser and tab position.');
    return;
  }
  if (args.tab !== undefined) throw Error('A tab position is only valid for selectTab.');
  if (finderActions.includes(a)) {
    if (args.app !== undefined && resolveApp(args.app)?.name !== 'Finder')
      throw Error('Finder actions can target only Finder.');
    if (a !== 'findFiles') require('./finder').finderPath(args.path);
    else if (typeof args.text !== 'string' || !/^[^-\s\x00-\x1f\x7f][^\x00-\x1f\x7f]{0,119}$/.test(args.text))
      throw Error('Choose a file name to search for.');
    return;
  }
  if (!mark && (a === 'pressControl' || args.label !== undefined)) {
    if (
      !['pressControl', 'fillField'].includes(a) ||
      typeof args.label !== 'string' ||
      !args.label.trim() ||
      args.label.length > 120 ||
      /[\x00-\x1f\x7f]/.test(args.label)
    )
      throw Error('Provide one exact accessible control label.');
  }
  const named = a === 'activateApp' || a === 'newTab' || a === 'newDocument' || a === 'closeTab';
  if (
    ['newTab', 'closeTab'].includes(a) &&
    Object.keys(args).some((k) => !['app', 'action', 'background'].includes(k))
  )
    throw Error('Provide only the browser name and optional background mode.');
  if (a === 'closeTab' && resolveApp(args.app)?.browser !== 'chromium')
    throw Error('closeTab requires a Chromium browser.');
  if (
    a === 'newDocument' &&
    (resolveApp(args.app)?.name !== 'Pages' || Object.keys(args).some((k) => !['action', 'app'].includes(k)))
  )
    throw Error('A new blank document requires only app Pages.');
  if (named || args.app !== undefined) {
    if (!named && !targeted.includes(a)) throw Error('This action cannot target an app by name.');
    const target = pinFor(args)?.app || resolveApp(args.app);
    if (!target) throw Error('Choose a supported app by name.');
    if (a === 'newTab' && !target.browser) throw Error('Choose a supported browser for the new tab.');
  }
  if (!named && !targeted.includes(a)) position(args, { x: 0, y: 0, width: 1, height: 1 });
  if (a === 'key' && !keys.includes(args.key)) throw new Error('Unsupported key');
  if (
    a === 'key' &&
    args.modifiers !== undefined &&
    (!Array.isArray(args.modifiers) ||
      args.modifiers.length > 3 ||
      args.modifiers.some((m) => !modifiers.includes(m)))
  )
    throw new Error('Unsupported modifiers');
  if (
    (a === 'type' || a === 'fillField') &&
    (typeof args.text !== 'string' ||
      !args.text.length ||
      args.text.length > 300 ||
      /[\x00-\x1f\x7f]/.test(args.text))
  ) {
    throw new Error('Type requires 1–300 printable characters on one line');
  }
  if (a === 'scroll' && (!Number.isInteger(args.amount) || !args.amount || Math.abs(args.amount) > 20))
    throw new Error('Invalid scroll amount');
  if (mark) {
    if (args.label != null && (typeof args.label !== 'string' || args.label.length > 70))
      throw new Error('Invalid label');
    for (const n of [args.width, args.height]) {
      if (n != null && (!Number.isInteger(n) || n < 1 || n > 1000)) throw new Error('Invalid size');
    }
  }
}

function opensTab(args) {
  return (
    args.action === 'newTab' ||
    (args.action === 'key' &&
      resolveApp(args.app)?.browser &&
      args.key === 't' &&
      args.modifiers?.length === 1 &&
      args.modifiers[0] === 'cmd')
  );
}

function closesTab(args) {
  return (
    args.action === 'closeTab' ||
    (args.action === 'key' &&
      args.key === 'w' &&
      args.modifiers?.length === 1 &&
      args.modifiers[0] === 'cmd' &&
      resolveApp(args.app)?.browser === 'chromium')
  );
}
function preview(args) {
  validate('astra.desktop', args);
  if (args.action === 'formatSelection')
    return 'Check the current Pages selection and apply ' + args.style + ' only if missing.';
  if (args.action === 'openFolder') return 'Open folder ' + args.path + ' in Finder.';
  if (args.action === 'revealItem') return 'Select ' + args.path + ' in Finder.';
  if (args.action === 'findFiles')
    return (
      'Search the Spotlight index in your home folder for “' +
      args.text +
      '” and return up to eight matching paths.'
    );
  if (args.action === 'locateText')
    return 'Find “' + args.query + '” with Apple Vision and circle one match on the shared display.';
  if (args.action === 'inspectText') {
    const scope = args.region
      ? 'the requested area of the shared display'
      : args.displayId !== undefined
        ? 'shared display ' + args.displayId
        : 'the shared view';
    return (
      'Read visible text from ' +
      scope +
      ' using Apple Vision and return ' +
      (args.query ? 'matches for “' + args.query + '”' : 'the recognized text') +
      ' to the requester.'
    );
  }
  const name = pinFor(args)?.app.name || resolveApp(args.app)?.name;
  if (args.action === 'newDocument')
    return 'Create one unsaved document from Blank in Pages. macOS may ask for Automation access.';
  const browser = name + (args.background ? ' in the background' : '');
  if (args.action === 'selectTab') return 'Select tab ' + args.tab + ' in ' + browser + '.';
  if (closesTab(args))
    return (
      'Close the active tab in ' + browser + ' and verify the other tabs remain. The last tab stays open.'
    );
  if (opensTab(args))
    return 'Open and verify a new tab in ' + browser + '. macOS may ask for Automation access.';
  if (args.action === 'activateApp') return 'Bring ' + name + ' to the foreground.';
  if (args.action === 'quitApp') return 'Quit ' + name + ' normally. Any save prompt stays open for you.';
  const destination =
    (args.context ? ' under “' + args.context + '”' : '') +
    (args.webOnly ? ' on the page' : '') +
    (name ? ' in ' + name + '.' : ' · Focus the destination within 3 seconds after approval.');
  if (args.action === 'pressControl') {
    const pin = pinFor(args);
    return 'Press “' + args.label + '”' + (pin ? ' on the ' + pin.side + ' display' : '') + destination;
  }
  if (args.action === 'fillField' && args.label)
    return 'Replace “' + args.label + '” with “' + args.text + '”' + destination;
  if (args.action === 'type' || args.action === 'fillField') return 'Type “' + args.text + '”' + destination;
  if (args.action === 'key')
    return 'Press ' + [...(args.modifiers || []), args.key].join(' + ') + destination;
  if (args.action === 'inspect') return 'Read interface labels and positions' + destination;
  return (
    args.action +
    (args.amount ? ' ' + args.amount : '') +
    ' at ' +
    args.x / 10 +
    '%, ' +
    args.y / 10 +
    '% of the shared frame'
  );
}

async function inspect(signal, bundleId, area) {
  if (process.platform !== 'darwin') throw new Error('Accessibility inspection requires macOS.');
  const stop = AbortSignal.any([signal, AbortSignal.timeout(8500)]);
  stop.throwIfAborted();
  const worker = new Worker(
    "const {parentPort,workerData}=require('node:worker_threads'); parentPort.postMessage(require(workerData.path).inspect(workerData.bundleId, ...(workerData.area ? [workerData.area] : [])));",
    {
      eval: true,
      workerData: {
        path: require.resolve('../../access.node').replace('/app.asar/', '/app.asar.unpacked/'),
        bundleId: bundleId || '',
        area,
      },
    },
  );
  try {
    const raw = await new Promise((resolve, reject) => {
      worker.once('message', resolve);
      worker.once('error', reject);
      worker.once('exit', () => reject(Error('Inspection stopped.')));
      stop.addEventListener('abort', () => reject(stop.reason), { once: true });
    });
    return JSON.parse(raw);
  } finally {
    void worker.terminate();
  }
}

function checkWindow(env, app, required = true) {
  const area = env.displayArea?.();
  if (!area || !env.windowAnchor) return;
  const window = env.windowAnchor(env.pinnedApp?.id || resolveApp(app)?.id || '');
  if ((window || required) && !inside(area, window))
    throw Error('Focus the target window on the selected display or switch displays before continuing.');
}

// Keep a scope snapshot across dispatch. Switching to another feed (even on
// the same display), a private picker, or a changed layout invalidates it.
function tabScope(env, args) {
  const read = () => (env.tabScope ? env.tabScope() : { bounds: env.displayArea?.() || env.bounds?.() });
  const initial = read();
  if (!initial || (env.tabScope && !initial.bounds) || initial.owner?.signal?.aborted)
    throw Error('Choose an available display for browser control. No tab action was sent.');
  const area = structuredClone(initial.bounds);
  const owner = initial.owner;
  const front = env.currentApp?.();
  if (args.background && front === resolveApp(args.app)?.id)
    throw Error('The requested browser is already active. No background action was sent.');
  const scopeCurrent = () => {
    const now = read();
    return (
      !!now &&
      now.owner === owner &&
      !owner?.signal?.aborted &&
      isDeepStrictEqual(area, now.bounds) &&
      (!front || env.currentApp() === front)
    );
  };
  return { area, options: { background: args.background === true, scopeCurrent } };
}

function readView(env, signal, id, area) {
  const read = env.readControls || inspect;
  return env.controlMap ? env.controlMap.observe(read, signal, id, area) : read(signal, id, area);
}

async function execute(args, env, signal, bypass = false, allowChoice = false, trace) {
  validate('astra.desktop', args);
  const pin = pinFor(args);
  if (pin) {
    const previous = env.assertTarget;
    env = { ...env, pinnedApp: pin.app, displayArea: () => pin.area, assertTarget() { previous?.(); pin.assertTarget(); } };
  }
  if (args.controlId && !env.recheck)
    throw Error('No matching observation. Inspect the window again.');
  if (bypass && env.grantSignal) signal = AbortSignal.any([signal, env.grantSignal()]);
  signal.throwIfAborted();
  env.assertTarget?.();
  if (args.action === 'inspectText' || args.action === 'locateText') {
    if (!env.readVision) throw Error('Text inspection requires a direct shared display on macOS.');
    const result = await env.readVision(args, signal);
    signal.throwIfAborted();
    if (args.action === 'inspectText') return result;
    // The local guide never sends recognized text to a provider or uses it as
    // evidence of clickability. Prefer an exact line over a substring.
    const matches = result.items.filter((row) => row.label.toLowerCase() === args.query.trim().toLowerCase());
    const choices = matches.length ? matches : result.items;
    if (result.truncated || choices.length > 1)
      throw Error('More than one possible match. Specify a longer phrase or share a single display.');
    const item = choices[0];
    if (!item || item.confidence < 0.65)
      throw Error('I couldn’t locate that text confidently. Make sure it is visible.');
    const bounds = env.bounds();
    const size = (points, span) => Math.min(1000, Math.ceil(((points + 12) * 1000) / span));
    const mark = await env.mark({
      action: 'circle',
      ...item.target,
      width: size(item.size[0], bounds.width),
      height: size(item.size[1], bounds.height),
    });
    signal.throwIfAborted();
    if (!mark?.shown) throw Error('The guide was dismissed.');
    return { verified: true, message: 'Circled the matching text.' };
  }
  if ((args.app || finderActions.includes(args.action)) && !env.applications)
    throw Error('Named application control requires macOS.');
  const spatial = ['move', 'click', 'doubleClick', 'rightClick', 'scroll'].includes(args.action);
  const point = spatial ? position(args, env.bounds()) : null;
  let target;
  if (point && env.pointerEvent) {
    if (!env.access())
      throw Error('Allow Accessibility in System Settings → Privacy & Security, then retry.');
    if (env.covered(point)) throw Error('Move AstraOne away from the target and retry.');
    target = env.pointerEvent(point.x, point.y);
    if (!target) throw Error('Could not identify the target window. No input was sent.');
  }
  const app = env.pinnedApp || resolveApp(finderActions.includes(args.action) ? 'Finder' : args.app);
  // AX may not expose a focused window in a background browser. If it
  // does, reject a scope mismatch early. The script always checks bounds.
  if (app && !finderActions.includes(args.action) && args.action !== 'newDocument')
    checkWindow(env, args.app, false);
  const tab = opensTab(args) || closesTab(args) || args.action === 'selectTab' ? tabScope(env, args) : null;
  // Never pass keystrokes, typed content or inspection results to the overlay.
  const begin = (point) =>
    env.actionPointer?.begin(
      {
        action: opensTab(args) ? 'newTab' : closesTab(args) ? 'closeTab' : args.action,
        point,
        ...(trace && { trace }),
        app: app?.name,
        bundle: app?.id,
        direction: args.action === 'scroll' ? (args.amount > 0 ? 'up' : 'down') : undefined,
      },
      signal,
    );
  const namedPress = args.action === 'pressControl';
  let visual = namedPress ? null : begin(point);
  const beforePress =
    namedPress && (env.actionPointer || trace || env.assertTarget || env.expectedCenter)
      ? async (center) => {
          signal.throwIfAborted();
          const area = env.displayArea?.();
          if (area && !inside(area, center)) throw Error('That button is outside the selected display.');
          if (env.expectedCenter && (center.x !== env.expectedCenter.x || center.y !== env.expectedCenter.y))
            throw Error('The numbered control moved. Show numbers again. No press was sent.');
          trace?.mark('Target ready');
          visual = begin(center);
          if (visual) await visual.landed;
          signal.throwIfAborted();
          env.assertTarget?.();
          trace?.mark('Press requested');
        }
      : undefined;
  try {
    // Only spatial actions depend on the cursor landing. A tab operation
    // or shortcut is already targeted and can finish during its animation.
    if (visual && point) await visual.landed;
    else if (visual) void Promise.resolve(visual.landed).catch(() => {});
    signal.throwIfAborted();
    env.assertTarget?.();
    trace?.mark('Action started');
    const result = await dispatch(args, env, signal, bypass, point, target, beforePress, allowChoice, tab);
    signal.throwIfAborted();
    visual?.finish(result?.verified === true ? 'verified' : args.action === 'inspect' ? 'read' : 'sent');
    return result;
  } catch (err) {
    if (!signal.aborted) visual?.finish('failed');
    throw err;
  }
}

async function dispatch(args, env, signal, bypass, point, target, beforePress, allowChoice, tab) {
  if (finderActions.includes(args.action)) return env.applications.finder(args, signal);
  if (args.action === 'newDocument') return env.applications.newDocument(signal);
  if (closesTab(args) || opensTab(args)) checkWindow(env, args.app, false);
  if (args.action === 'selectTab') {
    checkWindow(env, args.app, false);
    env.assertTarget?.();
    return env.applications.selectTab(args.app, args.tab, signal, tab.area, tab.options);
  }
  if (closesTab(args)) return env.applications.closeTab(args.app, signal, tab.area, tab.options);
  if (opensTab(args)) return env.applications.newTab(args.app, signal, tab.area, tab.options);
  if (args.action === 'activateApp') return env.applications.activate(args.app, signal);
  if (args.action === 'quitApp') return env.applications.quit(args, signal);
  const lostFocus = () => args.app && !env.applications.isFront(args.app, env.pinnedApp);
  if (!env.access())
    throw new Error('Allow Accessibility in System Settings → Privacy & Security, then retry.');
  if (args.action === 'formatSelection') {
    checkWindow(env, 'Pages');
    return require('./formatSelection').formatSelection(args.style, env, signal);
  }
  if (targeted.includes(args.action)) {
    if (args.action === 'inspect') {
      if (lostFocus() || env.focused()) throw Error('Inspection requires the current app. No app was opened.');
    } else if (args.app) await env.applications.activate(args.app, signal, { existingOnly: true, pinnedApp: env.pinnedApp });
    else if (!bypass || env.focused()) {
      env.notify('Focus the destination app now · 3 seconds');
      await pause(3000, null, { signal });
    }
    signal.throwIfAborted();
    env.assertTarget?.();
    if (lostFocus()) throw Error('The target app lost focus. No input was sent.');
    if (env.focused()) throw new Error('No destination selected. Switch apps after approving.');
    checkWindow(env, args.app);
    if (args.action === 'inspect') {
      const id = resolveApp(args.app)?.id || env.currentApp?.();
      const observedApp = foreground(id) || { id };
      const snapshot = await readView(env, signal, id, env.displayArea?.());
      signal.throwIfAborted();
      if (lostFocus()) throw Error('The target app lost focus. Inspection stopped.');
      checkWindow(env, args.app);
      const result = args.webOnly
        ? { ...snapshot, controls: snapshot.controls.filter((control) => control.web === true) }
        : snapshot;
      if (!env.bounds) return result;
      const skill = skillFor(observedApp, args.query);
      if (args.query)
        return {
          app: result.app,
          skill,
          ...shortlist(result, env.bounds(), args.query, undefined, observedApp),
        };
      const mapped = inspectionTargets(result, env.bounds());
      if (env.displayArea?.()) mapped.controls = mapped.controls.filter((c) => c.target);
      return skill ? { ...mapped, skill } : mapped;
    }
    if (
      args.action === 'fillField' ||
      args.action === 'pressControl' ||
      (args.action === 'type' && env.applications?.control)
    ) {
      if (!env.applications?.control) throw Error('Accessibility controls require macOS.');
      if (env.recheck) await env.recheck(env.readControls || inspect, signal, env.displayArea?.());
      const choose = !env.expectedCenter && allowChoice === true && args.action === 'pressControl'
        ? env.chooseControl : undefined;
      env.assertTarget?.();
      try {
        return await env.applications.control(args, signal, beforePress, env.displayArea?.(), choose);
      } catch (error) {
        // A native no-match is emitted only before input. Never attempt
        // recovery after a failed, ambiguous, or unverified dispatch.
        const pin = pinFor(args);
        if (!pin || !env.readSurface || !/^No match in this window\./.test(error.message)) throw error;
        const frame = await require('../../hybrid').locate({
          label: args.label, pin, inspect: env.readControls || inspect, read: env.readSurface, signal,
        });
        if (!frame) throw error;
        env.assertTarget();
        if (lostFocus()) throw Error('Focus changed before visual confirmation.');
        return env.applications.control(args, signal, beforePress, pin.area, undefined, frame);
      }
    }
  }
  const canSelect = args.action === 'key' && args.key === 'a' &&
    args.modifiers?.length === 1 && args.modifiers[0] === 'cmd';
  const observePoint = env.pointerEvent && (args.action === 'click' || args.action === 'scroll');
  // Collect only a baseline for eligible operations. An unsupported target
  // keeps the normal unverified result. A readback can never dispatch input.
  const probe = env.prepareReadback && (observePoint || canSelect)
    ? await env.prepareReadback({
        action: canSelect ? 'selectAll' : args.action,
        x: point?.x || 0, y: point?.y || 0, amount: args.amount || 0,
        target: target || '', area: env.displayArea?.(),
      }, signal)
    : null;
  const confirm = async () => {
    if (!probe || !(await probe.confirm())) return false;
    signal.throwIfAborted();
    env.assertTarget?.();
    if (!env.access() || lostFocus() || (canSelect && env.focused())) return false;
    if (point) {
      const now = position(args, env.bounds());
      return now.x === point.x && now.y === point.y && !env.covered(now);
    }
    checkWindow(env, args.app);
    return true;
  };
  try {
    const driver = point && env.pointerEvent ? null : env.driver();
    signal.throwIfAborted();
    if (args.action === 'type') {
      const target = driver.getActiveWindow();
      if (!target) throw new Error('Focus a window first.');
      driver.setKeyboardDelay(5);
      for (const ch of args.text) {
        signal.throwIfAborted();
        if (lostFocus() || env.focused() || driver.getActiveWindow() !== target)
          throw new Error('Typing stopped because focus changed.');
        checkWindow(env, args.app);
        env.assertTarget?.();
        driver.typeString(ch);
        await pause(5, null, { signal });
      }
    } else if (args.action === 'key') {
      if (lostFocus() || (canSelect && env.focused())) throw Error('The target app lost focus. No key was sent.');
      checkWindow(env, args.app);
      env.assertTarget?.();
      if (args.modifiers?.length) driver.keyTap(args.key, args.modifiers);
      else driver.keyTap(args.key);
    } else {
      const p = position(args, env.bounds());
      if (p.x !== point.x || p.y !== point.y) throw Error('The display changed. No input was sent.');
      if (env.covered(p)) throw new Error('Move AstraOne away from the target and retry.');
      env.assertTarget?.();
      if (env.pointerEvent) {
        env.pointerEvent(p.x, p.y, target, args.action, args.amount || 0);
        return { dispatched: args.action, verified: await confirm() };
      }
      const native = env.toNative(p);
      driver.moveMouse(native.x, native.y);
      if (env.cursor) {
        const actual = env.cursor();
        if (Math.hypot(actual.x - p.x, actual.y - p.y) > 3)
          throw Error('Pointer did not reach the selected display target. No click or scroll was sent.');
      }
      if (args.action === 'scroll') driver.scrollMouse(0, args.amount);
      if (args.action.endsWith('Click') || args.action === 'click') {
        driver.mouseClick(args.action === 'rightClick' ? 'right' : 'left', args.action === 'doubleClick');
      }
    }
    if (canSelect && await confirm())
      return { dispatched: 'key', verified: true, message: 'All text in the focused field is selected.' };
    if (args.action === 'key')
      return {
        dispatched: 'key',
        verified: false,
        message:
          'Sent the shortcut' + (args.app ? ' to ' + args.app : '') + '. Check the result before repeating.',
      };
    return { dispatched: args.action, verified: false };
  } finally {
    probe?.close();
  }
}

// A menu can remember a previous bundle while it has focus. Confirm the real
// foreground app independently and never activate an app to inspect it.
function targetScope(env, app, observing) {
  if (!app || !env.access() || !env.applications.isFront(app.name)) return null;
  const area = env.displayArea?.();
  const bounds = env.bounds?.() || area;
  // The system picker provides no verifiable AX scope. A local sequence
  // without a feed can still check the configured display via bounds().
  if (!bounds || (observing && !area && !bounds.displays?.length)) return null;
  const anchor = env.windowAnchor(app.id);
  if (!inside(bounds, anchor) || (area && !inside(area, anchor))) return null;
  if (bounds.displays && !bounds.displays.some((d) => inside(d, anchor))) return null;
  if (env.currentApp && env.currentApp() !== app.id) return null;
  return { area, bounds };
}

function checkSequenceTarget(env, app) {
  try {
    return !!targetScope(env, resolveApp(app), false);
  } catch {
    return false;
  }
}

// Keep optional context bounded. Race the read as well as
// signalling it, since a native AX call can outlive a worker cancellation.
const observed = new WeakMap();
async function observeForeground(env, signal, intent) {
  if (signal.aborted) return null;
  const timeout = new AbortController();
  // A cold Chromium process may need up to 2.25s to expose its first web area.
  // An already populated tree returns immediately. Bound the extra budget to
  // the first observation of a browser in the current display session.
  let front, session;
  try {
    front = env.currentApp();
    session = env.displayArea?.() || env.bounds?.() || env;
  } catch {
    return null;
  }
  const browser = foreground(front)?.browser === 'chromium';

  const cold = browser && session && typeof session === 'object' && !observed.get(session)?.has(front);
  const budget = cold ? 2800 : 600;
  const timer = setTimeout(() => timeout.abort(), budget);
  const stop = AbortSignal.any([signal, timeout.signal]);
  const deadline = performance.now() + budget + 100;
  try {
    const app = foreground(front);
    const scope = targetScope(env, app, true);
    if (!scope || stop.aborted) return null;
    if (cold) {
      if (!observed.has(session)) observed.set(session, new Set());
      observed.get(session).add(front);
    }
    const before = structuredClone(scope);
    const cancelled = new Promise((resolve) => {
      stop.addEventListener('abort', () => resolve(null), { once: true });
    });
    const snapshot = await Promise.race([readView(env, stop, app.id, scope.area), cancelled]);
    if (stop.aborted || !Array.isArray(snapshot?.controls)) return null;
    if (!isDeepStrictEqual(before, targetScope(env, app, true))) return null;
    const ranked = shortlist(snapshot, before.area || before.bounds, intent, 12, app);
    if (stop.aborted || performance.now() >= deadline) return null;
    return { app: app.name, skill: skillFor(app, intent), ...ranked };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    timeout.abort();
  }
}

// A model working in a shared session can orient itself after opening an app.
// Never activate an app to fetch context. Drop the entire result on focus loss.
async function withAppContext(args, result, env, signal, intent) {
  if (
    result?.background ||
    args.background ||
    (result?.verified === false && (opensTab(args) || closesTab(args) || args.action === 'selectTab'))
  )
    return result;
  const name = finderActions.includes(args.action) ? 'Finder' : args.app;
  const app = resolveApp(name);
  if (
    !app ||
    ![
      'activateApp',
      'openFolder',
      'revealItem',
      'newDocument',
      'newTab',
      'selectTab',
      'closeTab',
      'pressControl',
    ].includes(args.action)
  )
    return result;
  const current = () => !signal.aborted && env.access() && env.applications.isFront(name);
  try {
    if (!current()) return result;
    await pause(160, null, { signal });
    if (!current()) return result;
    checkWindow(env, name);
    const snapshot = await readView(env, signal, app.id, env.displayArea?.());
    if (!current()) return result;
    checkWindow(env, name);
    return {
      ...result,
      context: {
        app: app.name,
        skill: skillFor(app, intent || args.label),
        ...shortlist(snapshot, env.bounds(), intent || args.label, undefined, app),
      },
    };
  } catch {
    // A missing snapshot must never cause the initiating action to be replayed.
    return result;
  }
}

function register(registry, env) {
  registry.register({
    ...definitions[0],
    handler: (args, { signal }) => {
      validate('astra.annotate', args);
      signal.throwIfAborted();
      return env.mark(args);
    },
  });
  registry.register({
    ...definitions[1],
    alwaysConfirm: true,
    renderPreview: preview,
    handler: (
      args,
      { signal, bypass, hasScreen, contextual, intent, allowChoice, trace, afterAction, assertTarget, expectedCenter, external },
    ) => {
      // IDs are local to this client. MCP cannot inspect or redeem them.
      if (args?.action === 'formatSelection' && (external || !assertTarget))
        throw Error('Formatting requires a pinned local Pages request.');
      const controlMap = external ? null : env.controlMap;
      let targetEnv = external ? { ...env, controlMap: null } : env;
      if (!hasScreen || external) targetEnv = { ...targetEnv, readSurface: undefined };
      if (args?.controlId !== undefined) {
        if (!controlMap) throw Error('This client has no control observation.');
        const pin = controlMap.take(args);
        targetEnv = { ...targetEnv, ...pin, assertTarget() { assertTarget?.(); pin.assertTarget(); } };
      } else {
        if (args?.action !== 'inspect') env.controlMap?.clear();
        if (assertTarget || expectedCenter)
          targetEnv = { ...targetEnv, ...(assertTarget && { assertTarget }), expectedCenter };
      }
      if (expectedCenter && args?.action !== 'pressControl')
        throw Error('Numbered targets require a named press.');
      if (
        !hasScreen &&
        ['inspectText', 'locateText', 'move', 'click', 'rightClick', 'doubleClick', 'scroll'].includes(
          args?.action,
        )
      )
        throw Error(
          'Start screen sharing before sending pointer input or reading text. No action was taken.',
        );
      if (!contextual || !bypass || !hasScreen)
        return execute(args, targetEnv, signal, bypass, allowChoice, trace);
      const grant = env.grantSignal ? AbortSignal.any([signal, env.grantSignal()]) : signal;
      return execute(args, targetEnv, grant, bypass, allowChoice, trace).then((result) => {
        afterAction?.();
        return withAppContext(args, result, env, grant, intent);
      });
    },
  });
}

module.exports = {
  definitions,
  position,
  validate,
  preview,
  register,
  execute,
  checkSequenceTarget,
  observeForeground,
};
