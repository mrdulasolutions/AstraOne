'use strict';

// Local grant only. Stop, a session boundary or an explicit revoke ends it.
function createSession({ onChange = () => {} } = {}) {
  let enabled = false;
  function set(value) {
    enabled = value === true;
    onChange(enabled);
    return enabled;
  }
  function bypass(id, args, origin) {
    return enabled && (origin === 'local' || origin === 'live');
  }
  return { set, bypass, active: () => enabled };
}

module.exports = { createSession };
