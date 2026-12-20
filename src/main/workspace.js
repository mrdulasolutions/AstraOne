'use strict';

const commands = require('../shared/commands');
const { inside } = require('./displayLayout');

const equalRect = (a, b) => a && b && ['x', 'y', 'width', 'height'].every((k) => a[k] === b[k]);

// No fallback from a picker, an incomplete capture or a disconnected monitor.
function tabScope(owner, pending, screens, displayId) {
  if (pending || owner?.viewOnly || owner?.signal?.aborted) return null;
  if (owner?.layout) {
    const { displays } = owner.layout;
    if (
      !displays?.length ||
      displays.length !== screens.length ||
      !screens.every((d) =>
        equalRect(
          displays.find((a) => a.id === d.id),
          d.bounds,
        ),
      )
    )
      return null;
    return { owner, bounds: owner.layout };
  }
  const screen = screens.find((s) => s.id === (owner ? owner.display : displayId));
  if (!screen || (owner && !equalRect(owner.area, screen.bounds))) return null;
  return { owner, bounds: owner?.area || screen.bounds };
}

function navigationOnly(args, result) {
  if (!args?.app || args.background) return;
  const { app, action, key, tab } = args;
  if (action === 'selectTab' && result?.verified === true) return { app, action, tab };
  if (action !== 'key' || result?.dispatched !== 'key') return;
  if (['pageup', 'pagedown', 'up', 'down'].includes(key) && !args.modifiers?.length)
    return { app, action, key, modifiers: [] };
  if (['=', '-'].includes(key) && args.modifiers?.length === 1 && args.modifiers[0] === 'cmd')
    return { app, action, key, modifiers: ['cmd'] };
}

// Keep only a window identity, geometry, session reference and a navigation
// verb. No frame, title, document path, UI tree or field value is cached.
function createWorkspace({ currentApp, getScope, windowInfo, now = () => performance.now() }) {
  let recent,
    revision = 0,
    lastFront;
  function clear() {
    recent = undefined;
    revision++;
  }
  function observe() {
    const front = currentApp();
    if (front !== lastFront || (recent && recent.until <= now())) clear();
    lastFront = front;
    return front;
  }
  function pin(app) {
    const front = observe();
    if (!front || commands.resolve(app)?.id !== front) return;
    const scope = getScope();
    if (!scope) return;
    const point = windowInfo(front);
    if (!point?.identity) return;
    const display = (scope.bounds.displays || [scope.bounds]).find((d) => inside(d, point));
    if (!display) return;
    return {
      front,
      app,
      revision,
      owner: scope.owner,
      identity: point.identity,
      display: display.id,
      bounds: { ...display },
    };
  }
  function valid(token) {
    if (!token || token.revision !== revision || (token.until && now() >= token.until)) return false;
    const current = pin(token.app);
    return (
      !!current &&
      current.revision === token.revision &&
      current.front === token.front &&
      current.owner === token.owner &&
      current.identity === token.identity &&
      current.display === token.display &&
      equalRect(current.bounds, token.bounds)
    );
  }
  function remember(args, result) {
    clear();
    const action = navigationOnly(args, result);
    if (!action) return;
    const token = pin(action.app);
    if (token) recent = { ...token, action, until: now() + 30000 };
  }
  function follow(prompt) {
    if (!commands.continuation(prompt)) return null;
    if (!valid(recent)) {
      clear();
      return null;
    }
    const action = commands.plan(prompt, recent.front, recent.action);
    return action && action.app === recent.app ? { action, token: recent } : null;
  }
  function state() {
    const front = observe();
    return { front, pending: !!recent, seconds: recent ? Math.ceil((recent.until - now()) / 1000) : 0 };
  }
  return { clear, observe, state, pin, valid, remember, follow, tracking: () => !!recent };
}

module.exports = { createWorkspace, tabScope };
