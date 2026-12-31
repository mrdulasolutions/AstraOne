'use strict';
const commands = require('../shared/commands');

function numberRequest(prompt) {
  const text = commands.requestText(prompt).trim();
  if (/^show (?:the )?numbers$/i.test(text)) return 'show';
  if (/^hide (?:the )?numbers$/i.test(text)) return 'hide';
  if (
    /^(?:(?:click|choose|pick|select) (?:number )?|number )(?:[1-9]|one|two|three|four|five|six|seven|eight|nine)$/i.test(
      text,
    )
  )
    return 'expired';
}

async function showNumbers({ request, currentApp, workspace, call, choose, signal, trace }) {
  if (request === 'hide') return { text: 'Numbers hidden.' };
  if (request !== 'show') throw Error('Say “Show numbers” first, then choose a visible number.');
  const app = commands.foreground(currentApp())?.name;
  const pin = app && workspace.pin(app);
  const assertTarget = () => {
    signal.throwIfAborted();
    if (!pin || !workspace.valid(pin))
      throw Error('Focus one window on the selected display and say “Show numbers” again.');
  };
  assertTarget();
  const result = await call({ action: 'inspect', app }, signal, assertTarget);
  assertTarget();
  const targets = result.controls
    .filter((row) => row.controlId && row.target)
    .map((row) => ({
      row,
      x: Math.floor(row.position[0] + row.size[0] / 2),
      y: Math.floor(row.position[1] + row.size[1] / 2),
    }))
    .sort((a, b) => Number(!!b.row.web) - Number(!!a.row.web) || a.y - b.y || a.x - b.x)
    .slice(0, 9);
  if (!targets.length)
    throw Error('No distinct, labeled buttons found. Try a different window or name a control.');
  // Send only geometry and ordinal to the marker windows. No AX labels, text
  // or third-party control names may be interpreted as commands.
  const items = targets.map(({ x, y }, i) => ({ number: i + 1, x, y, context: '' }));
  let selected;
  trace?.pause();
  try {
    selected = await choose(items, signal);
  } finally {
    trace?.resume();
  }
  signal.throwIfAborted();
  if (selected == null) return { text: 'Numbers hidden. No button was pressed.' };
  assertTarget();
  if (!Number.isInteger(selected) || !targets[selected - 1]) throw Error('Invalid number. No input sent.');
  const { row } = targets[selected - 1];
  const pressed = await call(
    {
      action: 'pressControl',
      app,
      label: row.label,
      controlId: row.controlId,
      ...(row.context && { context: row.context }),
      ...(row.web && { webOnly: true }),
    },
    signal,
    assertTarget,
  );
  trace?.action(pressed?.verified);
  return pressed?.verified === true
    ? { text: 'Pressed number ' + selected + '.' }
    : {
        text: 'Sent the press for number ' + selected + '. Check the result before repeating.',
        needsAttention: true,
      };
}
module.exports = { numberRequest, showNumbers };
