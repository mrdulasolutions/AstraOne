'use strict';
const commands = require('../shared/commands');

function reason(message) {
  const text = String(message || '');
  for (const [pattern, code] of [
    [/cancel|aborted|interrupted/i, 'cancelled'],
    [/denied|disabled|not allowed|accessibility|permission/i, 'permission'],
    [/multiple|ambiguous|distinguish/i, 'ambiguous'],
    [/no match|no visible control|not found|no control|could not find/i, 'missing'],
    [
      /out(side)? (of )?(the )?(selected|shared)|display (disconnected|changed)|direct display|screen sharing/i,
      'scope',
    ],
    [/changed|no longer|lost focus|stale|moved/i, 'changed'],
    [/time.?out|timed out|expired|deadline/i, 'timeout'],
    [/secure|protected|credentials/i, 'protected'],
    [/invalid|arguments|missing parameter/i, 'invalid'],
    [/could not confirm|unverified/i, 'uncertain'],
  ])
    if (pattern.test(text)) return code;
  return 'failed';
}
function classify(entry) {
  if (entry.status === 'denied') return 'blocked';
  if (entry.status !== 'ok') return 'failed';
  if (entry.verified === true) return 'verified';
  if (entry.verified === false) return 'unverified';
  return ['inspect', 'inspectText', 'findFiles'].includes(entry.action) ? 'read' : 'completed';
}
function changeShortcuts(previous, change) {
  const list = Array.isArray(previous)
    ? previous.map(commands.shortcutSettings).filter(Boolean).slice(0, 24)
    : [];
  if (!change) return list;
  const key = (item) => JSON.stringify([item.app, item.phrase.toLowerCase()]);
  if (change.prior) {
    const i = list.findIndex(
      (item) => key(item) === key(change.prior) && item.command === change.prior.command,
    );
    if (i === -1) throw Error('This shortcut changed. Reopen Shortcuts and try again.');
    list.splice(i, 1);
    if (change.remove) return list;
  }
  const item = commands.shortcutSettings(change.item);
  if (!item) throw Error('Choose a simple command for this app, such as “Toggle bold” in Pages.');
  if (list.length >= 24) throw Error('Remove a shortcut before adding another.');
  if (list.some((old) => key(old) === key(item))) throw Error('This phrase is already in use for this app.');
  return [...list, item];
}
function readiness({
  access,
  options,
  displays,
  validScope,
  model,
  configured,
  loaded,
  frame,
  servers,
  voice,
  version,
  packaged,
}) {
  const rows = [];
  const add = (label, ok, detail, page) => rows.push({ label, ok, detail, page });
  add(
    'AstraOne ' + version,
    packaged && access.appPath === '/Applications/AstraOne.app',
    packaged && access.appPath === '/Applications/AstraOne.app'
      ? 'Running from Applications.'
      : 'Check the running copy in Finder before granting access.',
    'tools',
  );
  add(
    'Desktop control',
    !!(access.ax && access.post),
    !access.ax
      ? 'Enable Accessibility for this copy.'
      : !access.post
        ? 'Enable input control for this copy.'
        : 'Accessibility and input posting allowed.',
    'tools',
  );
  add(
    'Screen Recording',
    access.screen === 'granted',
    access.screen !== 'granted'
      ? 'Allow screen access, then try sharing.'
      : frame
        ? 'Receiving frames from your current stream.'
        : 'Permission granted. No recent frame confirmed.',
    'tools',
  );
  const all = options.scope === 'all',
    picker = options.scope === 'picker';
  const selected = displays.find((d) => d.id === options.displayId);
  add(
    'Display scope',
    validScope,
    validScope
      ? all
        ? displays.length + ' displays selected.'
        : picker
          ? 'System picker · view only'
          : selected?.label + ' · ' + selected?.resolution
      : 'Select a connected display again.',
    'privacy',
  );
  add(
    'Microphone',
    access.microphone === 'granted',
    access.microphone === 'granted' ? 'Permission granted.' : 'Allow microphone access for speech.',
    'tools',
  );
  add(
    'Recognition',
    loaded ? true : null,
    loaded ? 'Local speech engine loaded.' : 'Check the selected speech model in Voice.',
    'voice',
  );
  add(
    'Reply voice',
    voice === 'missing' ? false : null,
    voice === 'missing'
      ? 'Restore access or choose another Mac voice.'
      : voice === 'cloud'
        ? 'ElevenLabs selected.'
        : 'Use Preview voice to test local playback.',
    'voice',
  );
  add(
    'Model',
    configured ? null : false,
    configured
      ? model + ' · configured. Test the connection in Models.'
      : 'Connect ' + model + ' for AI requests. Local commands still work.',
    'models',
  );
  if (servers.length) {
    const n = servers.filter((s) => s.status === 'connected').length;
    add('MCP servers', n === servers.length, n + ' of ' + servers.length + ' connected.', 'mcp');
  }
  return rows;
}
module.exports = { reason, classify, changeShortcuts, readiness };
