'use strict';
const commands = require('../../shared/commands');

// Keep vocabulary bounded and inert. App aliases cannot collide with known
// names, reserve a wake/cancel phrase, or expand to free-form instructions.
function term(value) {
  if (typeof value !== 'string' || !/^[\p{L}\d][\p{L}\p{M}\d .'’_-]{0,63}$/u.test(value)) return null;
  return value.trim().normalize('NFC').replace(/ +/g, ' ');
}

function normalize(entries) {
  if (!Array.isArray(entries) || entries.length > 64) return null;
  const seen = new Set();
  const result = [];
  for (const item of entries) {
    const kind = item?.kind;
    const heard = term(item?.heard);
    let replacement = term(item?.replacement);
    if (!['dictation', 'app'].includes(kind) || !heard || !replacement) return null;
    const key = kind + '/' + heard.toLowerCase();
    if (seen.has(key)) return null;
    seen.add(key);
    if (kind === 'app') {
      const app = commands.resolve(replacement);
      if (!app || !commands.shortcutApps().includes(app.name)) return null;
      if (
        commands.resolve(heard) ||
        /[.]|\b(?:astra|stop|cancel|and|or|then|never|if|unless|without|not|in|on|with|from|while|instead|please|folder|tab|desktop|downloads|documents)\b/i.test(
          heard,
        )
      )
        return null;
      replacement = app.name;
    }
    result.push({ kind, heard, replacement });
  }
  return result;
}

// Only substitute names in a strict app slot. Never rewrite a request with
// typed content, a prior destination, a continuation, or an unsupported task.
function correctApp(text, entries) {
  const line = commands.requestText(text);
  const match = line.match(
    /^((?:open a new tab in|create a new tab in|open a blank document in|open up|open|launch|activate|switch to|focus) )(.+)$/i,
  );
  if (!match || commands.plan(line)) return text;
  const word = match[2].toLowerCase().normalize('NFC');
  const alias = entries.find((e) => e.kind === 'app' && e.heard.toLowerCase() === word);
  if (!alias || commands.resolve(match[2])) return text;
  const revised = match[1] + alias.replacement;
  const action = commands.plan(revised);
  return action?.app === alias.replacement && ['activateApp', 'newTab', 'newDocument'].includes(action.action)
    ? revised
    : text;
}

function correctDictation(text, entries) {
  const replacements = new Map(
    entries.filter((e) => e.kind === 'dictation').map((e) => [e.heard.toLowerCase(), e.replacement]),
  );
  if (!replacements.size) return text;
  // One pass, longest phrase first. No substring replacement within a word
  // and no cascading replacement of terms that were just inserted.
  const alternatives = [...replacements.keys()]
    .sort((a, b) => b.length - a.length)
    .map((s) => s.replaceAll('.', '\\.'));
  const words = new RegExp(
    '(?<![\\p{L}\\p{M}\\p{N}_])(?:' + alternatives.join('|') + ')(?![\\p{L}\\p{M}\\p{N}_])',
    'giu',
  );
  return text.normalize('NFC').replace(words, (value) => replacements.get(value.toLowerCase()) ?? value);
}

function correct(message, entries) {
  if (!entries?.length || typeof message.text !== 'string') return message;
  if (message.type === 'dictation') return { ...message, text: correctDictation(message.text, entries) };
  if (message.type === 'command') return { ...message, text: correctApp(message.text, entries) };
  return message;
}
module.exports = { normalize, correct };
