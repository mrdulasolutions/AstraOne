'use strict';

// A workflow extends the two-step routine with additional scoped disclosures.
// Only labels persist. The fresh value becomes one field replacement, never
// another action, and the router checks the original window at every step.
const commands = require('../shared/commands');
const { browsers, buttons, list: routines } = require('./routines');
const compiled = new WeakSet();
const limit = 12;
const key = (s) => s.trim().toLowerCase().replace(/ +/g, ' ');

function normalize(value) {
  if (
    !value ||
    !browsers.includes(value.app) ||
    typeof value.name !== 'string' ||
    !/^[\p{L}\d][\p{L}\d '-]{0,35}$/u.test(value.name) ||
    /\b(?:and|then|if|when|with|run|password|secret|token|pin|workflow)\b/i.test(value.name) ||
    !Array.isArray(value.steps) ||
    value.steps.length < 1 ||
    value.steps.length > 5
  )
    return null;
  const steps = [];
  const labels = new Set();
  for (const step of value.steps) {
    const [checked] = routines([
      { name: 'Step', app: value.app, button: step?.button, section: step?.section, field: value.field },
    ]);
    if (!checked) return null;
    const { button, section } = checked;
    const id = key(button + '/' + section);
    if (labels.has(id)) return null;
    labels.add(id);
    steps.push({ button, section });
  }
  return { name: value.name.replace(/ +/g, ' '), app: value.app, steps, field: value.field };
}

function list(values) {
  const items = [];
  if (Array.isArray(values))
    for (const value of values.slice(0, limit)) {
      const config = normalize(value);
      if (config) items.push(config);
    }
  return items;
}
function change(values, { action, name, value }) {
  const items = list(values);
  const index = typeof name === 'string' ? items.findIndex((w) => key(w.name) === key(name)) : -1;
  if (name != null && index < 0) throw Error('That workflow changed. Reopen Shortcuts.');
  if (action === 'remove' && index >= 0) return items.filter((_, i) => i !== index);
  if (action !== 'save') throw Error('Choose a workflow to edit.');
  const config = normalize(value);
  if (!config)
    throw Error(
      'Use a short name, distinct steps and exact labels. Avoid sensitive fields and instructions.',
    );
  if (items.some((w, i) => i !== index && key(w.name) === key(config.name)))
    throw Error('Choose a different workflow name.');
  if (index >= 0) items[index] = config;
  else if (items.length < limit) items.push(config);
  else throw Error('Remove one workflow before saving another.');
  return items;
}

function plan(prompt, frontId, values) {
  if (!commands.workflowRequest(prompt)) return null;
  const request = commands.requestText(prompt).match(/^run (?:the )?workflow (.+?) with (.+)$/i);
  if (!request) return null;
  const matches = list(values).filter((w) => key(w.name) === key(request[1]));
  if (matches.length !== 1) return null;
  const { app, steps, field } = matches[0];
  if (commands.resolve(app).id !== frontId) return null;
  const text = request[2].trim().replace(/^(?:"(.+)"|“(.+)”)$/, (_, straight, curved) => straight || curved);
  const actions = [];
  let fill;
  for (const { button, section } of steps) {
    const pair = commands.planSequence(
      'Click ' + button + ' under ' + section + ' then fill the ' + field + ' field with ' + request[2],
      frontId,
    );
    if (
      !pair ||
      pair[0].app !== app ||
      key(pair[0].label) !== key(button) ||
      pair[0].context !== section ||
      pair[1].app !== app ||
      pair[1].label !== field ||
      pair[1].text !== text
    )
      return null;
    actions.push(Object.freeze(pair[0]));
    fill = pair[1];
  }
  actions.push(Object.freeze(fill));
  compiled.add(actions);
  return Object.freeze(actions);
}
module.exports = { list, change, plan, browsers, buttons, isCompiled: (steps) => compiled.has(steps) };
