'use strict';

// These are provider-facing views of astra.desktop. They are deliberately
// absent from the registry, MCP and permission settings. Resolve to the
// canonical action before preview, policy, deduplication and audit.
const commands = require('../shared/commands');
const desktop = require('./tools/builtins/desktop');
const base = desktop.definitions.find((t) => t.id === 'astra.desktop').jsonSchema;
const named = ['app', 'label', 'context', 'webOnly'];
function alias(name, action, description, fields, required) {
  const properties = Object.fromEntries(fields.map((k) => [k, base.properties[k]]));
  if (action === 'pressControl')
    properties.controlId = {
      type: 'string',
      description: 'Copy controlId from the latest inspection if provided. Never reuse or invent one.',
    };
  const parametersJsonSchema = { type: 'object', properties, required, additionalProperties: false };
  return { action, declaration: { name: 'astra_' + name, description, parametersJsonSchema } };
}
const aliases = [
  alias(
    'press_button',
    'pressControl',
    'Press an exact button, disclosure or link by label. Include the section as context for duplicate labels. Omit app for the current app.',
    named,
    ['label'],
  ),
  alias(
    'fill_field',
    'fillField',
    'Replace a named editable field with text in one step. No focus click or submit. Never type secrets.',
    [...named, 'text'],
    ['label', 'text'],
  ),
  alias(
    'inspect_app',
    'inspect',
    'Read the foreground window only. Use query to rank likely matches. Omit app. Never open a browser to look for a control.',
    ['app', 'query', 'webOnly'],
    [],
  ),
  alias(
    'select_tab',
    'selectTab',
    'Switch to a tab by position in Aside, Chrome, Brave or Edge. The browser verifies the active tab.',
    ['app', 'tab', 'background'],
    ['tab'],
  ),
];
const declarations = aliases.map((a) => a.declaration);
const byName = new Map(aliases.map((a) => [a.declaration.name, a]));
const isAlias = (name) => byName.has(name);
const instructions =
  'Use one change per turn. Include the newest controlId when present. Never reuse one. Prefer astra_press_button with the exact label and section, astra_fill_field with label and text (skip the focus click), and astra_select_tab for tab positions. Use astra_inspect_app only when needed. Do not guess coordinates for a named control. A tool error is never success.';

const pixelActions = ['inspectText', 'locateText', 'move', 'scroll', 'rightClick', 'click', 'doubleClick'];
const needsPixels = (action) => pixelActions.includes(action);

function toolsFor(tools, anthropic, shared) {
  const nameOf = (t) => (anthropic ? t.name : t.function.name);
  const desktopSpec = tools.find((t) => nameOf(t) === 'astra_desktop');
  if (!desktopSpec) return tools;
  const format = (name, description, schema) =>
    anthropic
      ? { name, description, input_schema: schema }
      : { type: 'function', function: { name, description, parameters: schema } };
  const names = new Set(tools.map(nameOf));
  const specialized = declarations
    .filter((d) => !names.has(d.name))
    .map((d) => format(d.name, d.description, d.parametersJsonSchema));
  const schema = anthropic ? desktopSpec.input_schema : desktopSpec.function.parameters;
  if (!schema?.properties?.action?.enum) return tools;
  const hidden = new Set(['pressControl', 'fillField', 'inspect', 'selectTab']);
  if (!shared) for (const k of pixelActions) hidden.add(k);
  const properties = {
    ...schema.properties,
    action: {
      ...schema.properties.action,
      enum: schema.properties.action.enum.filter((a) => !hidden.has(a)),
    },
  };
  for (const k of ['context', 'webOnly', 'tab', 'label']) delete properties[k];
  if (!shared) for (const k of ['x', 'y', 'amount', 'displayId', 'region', 'query']) delete properties[k];
  const description =
    'One desktop action. Use the specialized tools for named controls, fields and tab selection. Set app for type, key, activateApp, newTab, closeTab and newDocument. Use type only at a focused caret. Never enter credentials. newDocument creates one blank Pages document. openFolder and revealItem take path. findFiles takes text.' +
    (shared
      ? ' For unlabeled targets only, x,y are 0–1000 across the whole frame. Do not pass app or label with coordinates. Scroll amount is positive up, negative down. inspectText and locateText use query and optional region or displayId from the shared frame.'
      : ' No screen is shared.');
  return [
    ...specialized,
    ...tools.map((t) =>
      t === desktopSpec ? format('astra_desktop', description, { ...schema, properties }) : t,
    ),
  ];
}

function resolveCall(name, raw, frontId, intent) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw Error('Provide a single action object.');
  const alias = byName.get(name);
  const args = Object.fromEntries(Object.entries(raw).filter(([, value]) => value !== null));
  if (alias) {
    const schema = alias.declaration.parametersJsonSchema;
    if (
      Object.keys(args).some((k) => !Object.hasOwn(schema.properties, k)) ||
      schema.required.some((k) => !Object.hasOwn(args, k))
    )
      throw Error(
        'Use only the declared arguments for ' +
          name +
          '. Required fields are ' +
          schema.required.join(', ') +
          '.',
      );
    args.action = alias.action;
  }
  if (args.background === true && !args.app) throw Error('Name the browser for background tab control.');
  // Live providers may mistake an app name for a Finder request. Only use
  // the user's exact, single-app intent, before policy, preview and audit.
  const launch = commands.launchRequest(intent);
  if (launch?.explicit && name === 'astra_desktop' &&
      ['activateApp', 'findFiles', 'openFolder', 'revealItem'].includes(args.action)) {
    if (!launch.target) throw Error('No unique app matches the request. Do not search Finder.');
    if (commands.plan(intent, frontId)?.action === 'activateApp')
      return { action: 'activateApp', app: launch.target.name };
  }
  const front = commands.foreground(frontId);
  if (
    args.action === 'inspect' &&
    args.app &&
    !/^google(?: search)?$/i.test(args.app) &&
    frontId &&
    commands.resolve(args.app)?.id !== frontId
  )
    throw Error('Inspect the foreground app only. Omit app. Never launch a browser to inspect a control.');
  const website = /^google(?: search)?$/i.test(args.app);
  const closeShortcut =
    args.action === 'key' && args.key === 'w' && args.modifiers?.length === 1 && args.modifiers[0] === 'cmd';
  if (args.action === 'click' && args.label) {
    args.action = 'pressControl';
    delete args.x;
    delete args.y;
  }
  const labeled = args.action === 'pressControl' || (args.action === 'fillField' && args.label !== undefined);
  if (
    labeled ||
    args.action === 'inspect' ||
    args.action === 'selectTab' ||
    args.action === 'closeTab' ||
    closeShortcut
  ) {
    if (website && (!front?.browser || (!labeled && args.action !== 'inspect')))
      throw Error('Specify the browser app instead of the website.');
    const target = website || args.app === undefined ? front : commands.resolve(args.app);
    if (website) args.webOnly = true;
    if (target && (!closeShortcut || target.browser)) {
      // A display name shared by another bundle is not an identity.
      if (commands.resolve(target.name)?.id !== target.id)
        throw Error('The foreground application is ambiguous.');
      args.app = target.name;
    }
    if (!target && (alias || labeled)) throw Error('Specify the actual application showing this control.');
  }
  // A browser mentioned in a tool description or in page content isn't
  // evidence that the user wants to switch browsers.
  const destination = commands.resolve(args.app);
  if (typeof intent === 'string' && destination?.browser && destination.id !== frontId) {
    const names = {
      'Google Chrome': /\bchrome\b/i,
      Aside: /\ba ?side\b/i,
      'Brave Browser': /\bbrave\b/i,
      'Microsoft Edge': /\bedge\b/i,
      Safari: /\bsafari\b/i,
    };
    if (!names[destination.name]?.test(intent))
      throw Error('Use the current app. The user did not request a different browser.');
  }
  return args;
}
module.exports = { declarations, isAlias, instructions, resolveCall, toolsFor, needsPixels };
