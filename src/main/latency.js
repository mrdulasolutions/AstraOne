'use strict';
// Only numeric intervals and fixed labels reach the settings page. One request
// owns one timeline, even when cancellation overlaps the next request.
function timeline(endpoint, now = Date.now) {
  const received = now();
  const start =
    Number.isFinite(endpoint) && endpoint <= received && received - endpoint <= 30000 ? endpoint : received;
  let paused = 0,
    waiting,
    route = 'Chat',
    outcome = 'Response';
  const stages = {};
  const mark = (name) => {
    if (!Object.hasOwn(stages, name)) stages[name] = Math.max(0, now() - start - paused);
  };
  if (start !== received) mark('Recognized');
  return {
    routed(local) {
      route = local ? 'Local' : 'Chat';
      mark('Routed');
    },
    mark,
    pause() {
      waiting ??= now();
    },
    resume() {
      if (waiting != null) {
        paused += Math.max(0, now() - waiting);
        waiting = undefined;
      }
    },
    action(verified) {
      if (verified === true) {
        mark('Verified');
        if (outcome !== 'Unverified') outcome = 'Verified';
      }
      if (verified === false) {
        mark('Sent');
        outcome = 'Unverified';
      }
    },
    finish(ok) {
      this.resume();
      mark('Reply');
      return {
        route,
        outcome: ok || outcome === 'Unverified' ? outcome : 'Stopped',
        stages,
        approvalMs: paused,
      };
    },
  };
}
module.exports = { timeline };
