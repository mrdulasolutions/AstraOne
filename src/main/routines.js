'use strict';

const commands = require('../shared/commands');
const browsers = ['Aside', 'Google Chrome', 'Safari', 'Brave Browser', 'Microsoft Edge'];
const buttons = ['Show more', 'Show details', 'More options', 'Edit', 'Edit details', 'Customize', 'Expand'];
const id = (name) => name.trim().replace(/\s+/g, ' ').toLowerCase();
const limit = 12;
function settings(value) {
  if (!value || !browsers.includes(value.app) || !buttons.includes(value.button)) return null;
  const labels = commands.routineSettings(value);
  if (!labels) return null;
  // Reconstruct and validate exactly the same two-step grammar as a spoken request.
  const config = { app: value.app, button: value.button, ...labels };
  if (!compile(config, 'Sample')) return null;
  return config;
}
function compile(config, value) {
  const front = commands.resolve(config.app).id;
  const steps = commands.planSequence(
    'Click ' +
      config.button +
      ' under ' +
      config.section +
      ' then fill the ' +
      config.field +
      ' field with ' +
      value,
    front,
  );
  if (
    !steps ||
    steps[0].label.toLowerCase() !== config.button.toLowerCase() ||
    steps[0].context !== config.section ||
    steps[1].label !== config.field ||
    steps[1].text !== value.replace(/^(?:"(.+)"|“(.+)”)$/, (_, a, b) => a || b)
  )
    return null;
  return steps;
}
function normalize(value) {
  const labels = settings(value);
  const name = typeof value?.name === 'string' ? value.name.trim() : '';
  if (
    !labels ||
    !/^[\p{L}0-9][\p{L}0-9 '-]{0,35}$/u.test(name) ||
    /\b(?:with|then|if|and|run|routine|password|token|secret|pin)\b/i.test(name)
  )
    return null;
  return { name: name.replace(/ +/g, ' '), ...labels };
}
function list(values) {
  const unique = new Map();
  if (Array.isArray(values))
    for (const value of values.slice(0, limit)) {
      const config = normalize(value);
      if (config && !unique.has(id(config.name))) unique.set(id(config.name), config);
    }
  return [...unique.values()];
}
function change(values, { action, name, value }) {
  const items = list(values);
  const index = typeof name === 'string' ? items.findIndex((v) => id(v.name) === id(name)) : -1;
  if (action === 'clear') return [];
  if (name != null && index < 0) throw Error('This routine changed. Reopen Shortcuts.');
  if (action === 'remove' && index >= 0) return items.filter((_, i) => i !== index);
  if (action !== 'save') throw Error('Choose a routine.');
  const config = normalize(value);
  if (!config) throw Error('Use a short name and exact labels. Avoid sensitive fields and instructions.');
  if (items.some((v, i) => i !== index && id(v.name) === id(config.name)))
    throw Error('That name is taken. Edit the existing routine or choose another name.');
  if (index >= 0) items[index] = config;
  else if (items.length >= limit)
    throw Error('Remove a routine before adding another. Up to 12 are supported.');
  else items.push(config);
  return items;
}
function suggest(steps) {
  if (
    steps?.length !== 2 ||
    steps[0]?.action !== 'pressControl' ||
    steps[1]?.action !== 'fillField' ||
    steps[0].app !== steps[1].app ||
    !steps.every((s) => s.webOnly === true)
  )
    return null;
  const button = buttons.find((b) => b.toLowerCase() === steps[0].label?.toLowerCase());
  return settings({ app: steps[0].app, button, section: steps[0].context, field: steps[1].label });
}
function plan(prompt, front, prefs) {
  const legacy = commands.planRoutine(prompt, front, prefs.asideRoutine);
  if (legacy) return legacy;
  const match = commands.requestText(prompt).match(/^run (?:the )?routine (.+?) with (.+)$/i);
  if (!match) return null;
  const config = list(prefs.routines).find((item) => id(item.name) === id(match[1]));
  if (!config || commands.resolve(config.app).id !== front) return null;
  return compile(config, match[2]);
}
module.exports = { list, change, suggest, plan, buttons, browsers };
