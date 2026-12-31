'use strict';
const { setTimeout: delay } = require('node:timers/promises');

// '*' means all currently visible regular apps except an explicit exclusion
// list. Only an explicit empty app string disables private sharing.
const bundle = (id) => typeof id === 'string' && /^[a-zA-Z0-9._+-]{1,255}$/.test(id);
function selection(app, rules) {
  if (
    !Array.isArray(rules) ||
    rules.length > 64 ||
    !rules.every(bundle) ||
    (app !== '' && app !== '*' && !bundle(app)) ||
    (app === '*' && !rules.length) ||
    rules.includes(app)
  )
    throw Error('Choose a permitted app or exclude at least one app.');
  return { privateApp: app, privateExcluded: [...new Set(rules)] };
}
function options(prefs) {
  try {
    return selection(prefs.privateApp ?? '', prefs.privateExcluded ?? []);
  } catch {
    // Corrupt settings must never broaden a private capture to the entire screen.
    return { privateApp: '!', privateExcluded: [] };
  }
}
function save(prefs, { app, excluded }) {
  const next = selection(app, excluded);
  if (next.privateApp) {
    prefs.scope = 'primary';
    delete prefs.allDisplayIds;
  }
  Object.assign(prefs, next);
}
function createPrivate({
  native,
  current,
  end,
  sleep = delay,
  schedule = setInterval,
  unschedule = clearInterval,
}) {
  let active;
  function stop(session = active) {
    if (!session || session !== active) return;
    active = null;
    unschedule(session.timer);
    native.stopPrivate(session.token);
  }
  function valid(session) {
    return (
      session === active && session.owner === current() && session.owner.private && session.owner.viewOnly
    );
  }
  function poll(session) {
    const jpeg = native.pollPrivate(session.token);
    if (jpeg === null) return null;
    if (
      !Buffer.isBuffer(jpeg) ||
      jpeg.length < 4 ||
      jpeg.length > 3 * 1024 * 1024 ||
      jpeg[0] !== 255 ||
      jpeg[1] !== 216
    )
      throw Error('Private capture stopped.');
    return jpeg.buffer.slice(jpeg.byteOffset, jpeg.byteOffset + jpeg.byteLength);
  }
  async function prepare(owner, prefs) {
    if (
      active ||
      !owner ||
      !owner.private ||
      !owner.viewOnly ||
      owner !== current() ||
      !owner.display ||
      owner.layout ||
      prefs.scope !== 'primary' ||
      owner.display !== prefs.displayId ||
      !prefs.privateApp
    )
      return { error: 'Choose one connected display in Privacy.' };
    let session;
    try {
      const { privateApp, privateExcluded } = selection(prefs.privateApp, prefs.privateExcluded);
      const token = native.startPrivate(owner.display, privateApp, privateExcluded);
      session = active = { token, owner };
      for (let i = 0; i < 100 && valid(session); i++) {
        if (poll(session)) {
          session.prepared = true;
          return { private: true, picker: false, canPick: false };
        }
        await sleep(100);
      }
    } catch {
      // Never fall back to a full display, even if the OS picker is supported.
    }
    if (session) stop(session);
    return { error: 'Open a permitted app on the selected display. Check Screen Recording and try again.' };
  }
  function ready(owner) {
    const session = active;
    if (!session?.prepared || session.timer || session.owner !== owner || !valid(session)) return false;
    const live = !!owner.sessionId;
    function frame() {
      if (!valid(session)) {
        stop(session);
        return false;
      }
      try {
        const bytes = poll(session);
        if (!bytes) throw Error('Missing private frame.');
        if (live) owner.input('video', bytes, Date.now());
        else owner.push(bytes, Date.now());
        return true;
      } catch {
        stop(session);
        if (current() === owner) end(owner);
        return false;
      }
    }
    if (!frame()) return false;
    session.timer = schedule(frame, live ? 1000 : 250);
    return true;
  }
  return { options, save, prepare, ready, stop };
}
module.exports = { createPrivate, options, save };
