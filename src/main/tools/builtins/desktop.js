'use strict';

const { setTimeout: pause } = require('node:timers/promises');
const { Worker } = require('node:worker_threads');

const { position, inspectionTargets, inside } = require('../../displayLayout');
const { resolve: resolveApp } = require('../../../shared/commands');
const marks = ['circle', 'highlight', 'point'];
const finderActions = ['openFolder', 'revealItem', 'findFiles'];
const targeted = ['type', 'key', 'inspect', 'fillField', 'pressControl'];
const actions = [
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
    'One user-approved action. Mouse and scroll require x,y. Scroll amount is positive up, negative down. On macOS prefer newTab with app (Aside, Chrome, Safari, Edge or Brave) over clicks or shortcuts. For the active tab in Aside, Chrome, Edge or Brave use closeTab with the browser app. Never close a different or last tab. Use newDocument with app Pages to create one blank document, including selecting Blank and clicking Create. Use activateApp to bring an app forward. Use openFolder or revealItem with path in Finder, findFiles with text for a filename search. Set app for targeted type, key, inspect, pressControl or fillField. Press a uniquely labeled control with pressControl and label. fillField replaces the uniquely labeled field with text, or inserts at the active caret if label is omitted. Do not submit or type credentials. Without app the user must focus the target. Inspect reads visible macOS Accessibility controls. When clicking, use the exact target.x and target.y for the requested child or segment, never the raw position or the center of the parent group.',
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
  if (!(mark ? marks : actions).includes(a)) throw new Error('Unknown action');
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
    a === 'closeTab' &&
    (resolveApp(args.app)?.browser !== 'chromium' ||
      Object.keys(args).some((k) => !['app', 'action'].includes(k)))
  )
    throw Error('closeTab takes only the browser app and closes its active tab.');
  if (
    a === 'newDocument' &&
    (resolveApp(args.app)?.name !== 'Pages' || Object.keys(args).some((k) => !['action', 'app'].includes(k)))
  )
    throw Error('A new blank document requires only app Pages.');
  if (named || args.app !== undefined) {
    if (!named && !targeted.includes(a)) throw Error('This action cannot target an app by name.');
    const target = resolveApp(args.app);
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
  if (args.action === 'openFolder') return 'Open folder ' + args.path + ' in Finder.';
  if (args.action === 'revealItem') return 'Select ' + args.path + ' in Finder.';
  if (args.action === 'findFiles')
    return (
      'Search the Spotlight index in your home folder for “' +
      args.text +
      '” and return up to eight matching paths.'
    );
  const name = resolveApp(args.app)?.name;
  if (args.action === 'newDocument')
    return 'Create one unsaved document from Blank in Pages. macOS may ask for Automation access.';
  if (closesTab(args))
    return 'Close the active tab in ' + name + ' and verify the other tabs remain. The last tab stays open.';
  if (opensTab(args)) return 'Open and verify a new tab in ' + name + '. macOS may ask for Automation access.';
  if (args.action === 'activateApp') return 'Bring ' + name + ' to the foreground.';
  const destination = name ? ' in ' + name + '.' : ' · Focus the destination within 3 seconds after approval.';
  if (args.action === 'pressControl') return 'Press “' + args.label + '”' + destination;
  if (args.action === 'fillField' && args.label)
    return 'Replace “' + args.label + '” with “' + args.text + '”' + destination;
  if (args.action === 'type' || args.action === 'fillField') return 'Type “' + args.text + '”' + destination;
  if (args.action === 'key') return 'Press ' + [...(args.modifiers || []), args.key].join(' + ') + destination;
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

async function inspect(signal, bundleId) {
  if (process.platform !== 'darwin') throw new Error('Accessibility inspection requires macOS.');
  const stop = AbortSignal.any([signal, AbortSignal.timeout(8500)]);
  stop.throwIfAborted();
  const worker = new Worker(
    "const {parentPort,workerData}=require('node:worker_threads'); parentPort.postMessage(require(workerData.path).inspect(workerData.bundleId));",
    {
      eval: true,
      workerData: {
        path: require.resolve('../../access.node').replace('/app.asar/', '/app.asar.unpacked/'),
        bundleId: bundleId || '',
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
  const window = env.windowAnchor(resolveApp(app)?.id || '');
  if ((window || required) && !inside(area, window))
    throw Error('Focus the target window on the selected display or switch displays before continuing.');
}

async function execute(args, env, signal, bypass = false) {
  validate('astra.desktop', args);
  if (bypass && env.grantSignal) signal = AbortSignal.any([signal, env.grantSignal()]);
  signal.throwIfAborted();
  if ((args.app || finderActions.includes(args.action)) && !env.applications)
    throw Error('Named application control requires macOS.');
  const spatial = ['move', 'click', 'doubleClick', 'rightClick', 'scroll'].includes(args.action);
  const point = spatial ? position(args, env.bounds()) : null;
  let target;
  if (point && env.pointerEvent) {
    if (!env.access()) throw Error('Allow Accessibility in System Settings → Privacy & Security, then retry.');
    if (env.covered(point)) throw Error('Move AstraOne away from the target and retry.');
    target = env.pointerEvent(point.x, point.y);
    if (!target) throw Error('Could not identify the target window. No input was sent.');
  }
  const app = resolveApp(finderActions.includes(args.action) ? 'Finder' : args.app);
  if (app && !finderActions.includes(args.action) && args.action !== 'newDocument')
    checkWindow(env, args.app, closesTab(args));
  // Never pass keystrokes, typed content or inspection results to the overlay.
  const begin = (point) =>
    env.actionPointer?.begin(
      {
        action: opensTab(args) ? 'newTab' : closesTab(args) ? 'closeTab' : args.action,
        point,
        app: app?.name,
        bundle: app?.id,
        direction: args.action === 'scroll' ? (args.amount > 0 ? 'up' : 'down') : undefined,
      },
      signal,
    );
  const namedPress = args.action === 'pressControl';
  let visual = namedPress ? null : begin(point);
  const beforePress =
    namedPress && env.actionPointer
      ? async (center) => {
          signal.throwIfAborted();
          const area = env.displayArea?.();
          if (area && !inside(area, center)) throw Error('That button is outside the selected display.');
          visual = begin(center);
          if (visual) await visual.landed;
          signal.throwIfAborted();
        }
      : undefined;
  try {
    if (visual) await visual.landed;
    signal.throwIfAborted();
    const result = await dispatch(args, env, signal, bypass, point, target, beforePress);
    signal.throwIfAborted();
    visual?.finish(result?.verified === true ? 'verified' : args.action === 'inspect' ? 'read' : 'sent');
    return result;
  } catch (err) {
    if (!signal.aborted) visual?.finish('failed');
    throw err;
  }
}

async function dispatch(args, env, signal, bypass, point, target, beforePress) {
  if (finderActions.includes(args.action)) return env.applications.finder(args, signal);
  if (args.action === 'newDocument') return env.applications.newDocument(signal);
  if (closesTab(args) || opensTab(args)) checkWindow(env, args.app, closesTab(args));
  if (closesTab(args)) return env.applications.closeTab(args.app, signal);
  if (opensTab(args)) return env.applications.newTab(args.app, signal);
  if (args.action === 'activateApp') return env.applications.activate(args.app, signal);
  const lostFocus = () => args.app && !env.applications.isFront(args.app);
  if (!env.access())
    throw new Error('Allow Accessibility in System Settings → Privacy & Security, then retry.');
  if (targeted.includes(args.action)) {
    if (args.app) await env.applications.activate(args.app, signal);
    else if (!bypass || env.focused()) {
      env.notify('Focus the destination app now · 3 seconds');
      await pause(3000, null, { signal });
    }
    signal.throwIfAborted();
    if (lostFocus()) throw Error('The target app lost focus. No input was sent.');
    if (env.focused()) throw new Error('No destination selected. Switch apps after approving.');
    checkWindow(env, args.app);
    if (args.action === 'inspect') {
      const result = await inspect(signal, resolveApp(args.app)?.id);
      if (!env.bounds) return result;
      const mapped = inspectionTargets(result, env.bounds());
      if (env.displayArea?.()) mapped.controls = mapped.controls.filter((c) => c.target);
      return mapped;
    }
    if (
      args.action === 'fillField' ||
      args.action === 'pressControl' ||
      (args.action === 'type' && env.applications?.control)
    ) {
      if (!env.applications?.control) throw Error('Accessibility controls require macOS.');
      return env.applications.control(args, signal, beforePress, env.displayArea?.());
    }
  }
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
      driver.typeString(ch);
      await pause(5, null, { signal });
    }
  } else if (args.action === 'key') {
    if (lostFocus()) throw Error('The target app lost focus. No key was sent.');
    checkWindow(env, args.app);
    if (args.modifiers?.length) driver.keyTap(args.key, args.modifiers);
    else driver.keyTap(args.key);
  } else {
    const p = position(args, env.bounds());
    if (p.x !== point.x || p.y !== point.y) throw Error('The display changed. No input was sent.');
    if (env.covered(p)) throw new Error('Move AstraOne away from the target and retry.');
    if (env.pointerEvent) {
      env.pointerEvent(p.x, p.y, target, args.action, args.amount || 0);
      return { dispatched: args.action, verified: false };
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
  return { dispatched: args.action, verified: false };
}

// A model working in a shared session can orient itself after opening an app.
// Never activate an app to fetch context. Drop the entire result on focus loss.
async function withAppContext(args, result, env, signal) {
  const name = finderActions.includes(args.action) ? 'Finder' : args.app;
  const app = resolveApp(name);
  if (
    !app ||
    !['activateApp', 'openFolder', 'revealItem', 'newDocument', 'newTab', 'closeTab', 'pressControl'].includes(
      args.action,
    )
  )
    return result;
  const current = () => !signal.aborted && env.access() && env.applications.isFront(name);
  try {
    if (!current()) return result;
    await pause(160, null, { signal });
    if (!current()) return result;
    checkWindow(env, name);
    const read = env.readControls || inspect;
    const snapshot = await read(signal, app.id);
    if (!current()) return result;
    const visible = inspectionTargets(snapshot, env.bounds()).controls.filter(
      (c) => c.target && c.label && c.size[0] > 1 && c.size[1] > 1,
    );
    const controls = visible.slice(0, 48).map(({ role, label, target, enabled, expanded, selected }) => ({
      role,
      label,
      target,
      enabled,
      expanded,
      selected,
    }));
    return {
      ...result,
      context: { app: app.name, partial: !!snapshot.partial || visible.length > controls.length, controls },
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
    handler: (args, { signal, bypass, hasScreen, contextual }) => {
      if (!hasScreen && ['move', 'click', 'rightClick', 'doubleClick', 'scroll'].includes(args?.action))
        throw Error('Start screen sharing before sending pointer input. No action was taken.');
      if (!contextual || !bypass || !hasScreen) return execute(args, env, signal, bypass);
      const grant = env.grantSignal ? AbortSignal.any([signal, env.grantSignal()]) : signal;
      return execute(args, env, grant, bypass).then((result) => withAppContext(args, result, env, grant));
    },
  });
}

module.exports = { definitions, position, validate, preview, register, execute };
