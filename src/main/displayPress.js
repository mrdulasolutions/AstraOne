'use strict';
const { isDeepStrictEqual } = require('node:util');
const commands = require('../shared/commands');
const pins = new WeakMap();

function chooseDisplay(side, screens, scope, anchor) {
  if (!scope?.bounds || scope.owner?.signal?.aborted)
    throw Error('Select a connected display with desktop control first.');
  if (!anchor && (screens.length < 2 || !['left', 'right'].includes(side)))
    throw Error('I need two distinct displays to tell left from right.');
  const ordered = [...screens].sort((a, b) => a.bounds.x - b.bounds.x);
  if (side === 'right') ordered.reverse();
  const target = anchor
    ? screens.find((s) => require('./displayLayout').inside(s.bounds, anchor))
    : ordered[0];
  if (!target) throw Error('Focus the intended app on a connected display.');
  const { id, bounds } = target;
  if (!anchor && ordered[1].bounds.x === bounds.x)
    throw Error('The displays are stacked. Select the intended screen in Privacy.');
  const shared = scope.bounds.displays?.find((d) => d.id === id) || (!scope.bounds.displays && scope.bounds);
  if (!shared || !['x', 'y', 'width', 'height'].every((k) => shared[k] === bounds[k]))
    throw Error(
      'The ' + side + ' display is outside the selected scope. Select it or All displays in Privacy.',
    );
  return { id, area: { ...bounds } };
}

// A display pin exists only for this exact, locally compiled command. Never
// accept a monitor or window ID supplied by a model or IPC payload.
function planDisplayPress(request, { screens, getScope, native, currentApp, awareness }) {
  if (request.invalid) throw Error('Name one button, for example “Click Continue on the left screen”.');
  const { label } = request;
  const initial = getScope();
  const owner = initial?.owner;
  // A single selected screen wins over keyboard focus on a different screen.
  // Across displays, prefer one fresh match. Without a hint use the focused window.
  const single = !request.side && initial?.bounds && !initial.bounds.displays;
  const hint = !request.side && !single && awareness?.find(label, initial, native);
  const side = request.side || (single ? 'selected' : hint ? 'matching' : 'current');
  const frontId = single || hint ? undefined : request.frontId;
  if (!request.side && !single && !frontId && !hint) throw Error('Focus a window or name a display first.');
  const anchor = frontId && native.windowAnchor(frontId, true);
  if (frontId && !anchor?.identity) throw Error('Focus the intended window first.');
  function resolveDisplay(scope) {
    const connected = screens();
    if (hint) {
      const d = connected.find((s) => s.id === hint.id);
      if (!d || !scope?.bounds?.displays?.some((s) => isDeepStrictEqual(s, { id: d.id, ...d.bounds })))
        throw Error('Shared displays changed. No press was sent.');
      return { id: d.id, area: { ...d.bounds } };
    }
    if (!single) return chooseDisplay(side, connected, scope, anchor);
    const selected = connected.filter((d) => isDeepStrictEqual(scope?.bounds, d.bounds));
    if (scope?.owner?.signal?.aborted || selected.length !== 1)
      throw Error('Select one connected display before pressing a button.');
    return { id: selected[0].id, area: { ...selected[0].bounds } };
  }
  const display = resolveDisplay(initial);
  const window = native?.displayWindow?.(display.area);
  if (hint && hint.identity !== window?.identity)
    throw Error('The matching window changed. No press was sent.');
  if (frontId && (frontId !== window?.bundle || anchor.identity !== window?.identity))
    throw Error('The focused window changed. No press was sent.');
  if (!window?.identity || !/^[A-Za-z0-9][A-Za-z0-9._-]{1,254}$/.test(window.bundle || ''))
    throw Error(
      'Focus the intended app on the ' + side + ' display and check Accessibility. No press was sent.',
    );
  const app = commands.foreground(window.bundle) || { id: window.bundle, name: window.bundle };
  const args = Object.freeze({ action: 'pressControl', app: app.name, label });
  function assertTarget() {
    const scope = getScope();
    if (
      !scope ||
      scope.owner !== owner ||
      owner?.signal?.aborted ||
      !isDeepStrictEqual(display, resolveDisplay(scope))
    )
      throw Error('Display selection changed. No press was sent.');
    const now = native.displayWindow(display.area);
    if (now?.bundle !== window.bundle || now.identity !== window.identity)
      throw Error('The window on the ' + side + ' display changed. No press was sent.');
    if (
      currentApp() === window.bundle &&
      native.windowAnchor(window.bundle, true)?.identity !== window.identity
    )
      throw Error(
        'Focus the intended ' + app.name + ' window on the ' + side + ' display first. No press was sent.',
      );
  }
  pins.set(args, { side, app, displayId: display.id, area: display.area, assertTarget });
  return args;
}
function pinFor(args) {
  return pins.get(args);
}
module.exports = { chooseDisplay, planDisplayPress, pinFor };
