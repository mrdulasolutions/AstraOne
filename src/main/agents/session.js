'use strict';

// This grant is never persisted or shared with the inbound MCP server.
function createSession({ now = Date.now, duration = 15 * 60 * 1000, onChange = () => {} } = {}) {
  let until = 0;
  let timer;
  function set(enabled) {
    clearTimeout(timer);
    until = enabled ? now() + duration : 0;
    if (enabled) {
      timer = setTimeout(() => set(false), duration);
      timer.unref?.();
    }
    onChange(until);
    return until;
  }
  // Called only after the router resolves an enabled tool in the registry.
  function bypass(id, args, origin) {
    return until > now() && (origin === 'local' || origin === 'live');
  }
  return { set, bypass, expires: () => (until > now() ? until : 0) };
}

module.exports = { createSession };
