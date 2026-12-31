'use strict';

const { createHash, randomBytes } = require('node:crypto');
const commands = require('../shared/commands');
const { inside } = require('./displayLayout');

const pressable = new Set([
  'AXButton',
  'AXCheckBox',
  'AXRadioButton',
  'AXPopUpButton',
  'AXMenuButton',
  'AXTab',
  'AXLink',
  'AXMenuItem',
  'AXDisclosureTriangle',
]);
const safe = (value) =>
  typeof value === 'string' &&
  value.trim() &&
  value.length < 100 &&
  !/[\x00-\x1f\x7f\u2028\u2029]/.test(value);
const name = (text) =>
  (text || '')
    .normalize('NFC')
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/[’]/g, "'")
    .replace(/(?:…|\.\.\.|:)$/, '')
    .trim()
    .toLowerCase();
const digest = (parts) => createHash('sha256').update(JSON.stringify(parts)).digest('hex');
const expired = () => Error('The numbered control or window changed. Inspect it again. No press was sent.');

function candidates(snapshot, bounds) {
  // Reject ambiguous targets even when their positions differ. Native press
  // resolves the label again, so coordinates alone never confer authority.
  const rows = (snapshot?.controls || []).filter((c) => pressable.has(c.role) && safe(c.label));
  const labels = new Map();
  for (const row of rows) {
    const key = name(row.label);
    if (!labels.has(key)) labels.set(key, []);
    labels.get(key).push(row);
  }
  const targets = [];
  for (const row of rows) {
    if (
      row.enabled === false ||
      row.protected ||
      row.hidden ||
      row.visible === false ||
      (row.context && !safe(row.context)) ||
      !name(row.label)
    )
      continue;
    const [left, top] = row.position || [],
      [w, h] = row.size || [];
    if (![left, top, w, h].every(Number.isFinite) || w < 2 || h < 2) continue;
    const center = { x: Math.floor(left + w / 2), y: Math.floor(top + h / 2) };
    if (!inside(bounds, center)) continue;
    if (
      labels
        .get(name(row.label))
        .some(
          (other) =>
            other !== row &&
            (!row.web || other.web) &&
            (!row.context || name(other.context) === name(row.context)),
        )
    )
      continue;
    const identity = digest([
      row.role,
      row.label,
      row.context,
      !!row.web,
      row.selected,
      row.expanded,
      row.enabled,
      left,
      top,
      w,
      h,
    ]);
    targets.push({ row, center, identity });
  }
  return targets;
}

// One short-lived observation. No frames, AX objects, labels or document text
// are retained. The caller must still provide the exact label for approval.
function createControlMap(workspace, now = () => performance.now()) {
  let current;
  function clear() {
    current = undefined;
  }
  async function observe(read, signal, bundle, area) {
    const app = commands.foreground(bundle);
    const token = app && workspace.pin(app.name);
    const view = { token, records: new Map() };
    current = view;
    const snapshot = await read(signal, bundle, area);
    signal.throwIfAborted();
    if (!token || current !== view || !workspace.valid(token)) return snapshot;
    view.until = now() + 30000;
    const controls = snapshot.controls.map((row) => ({ ...row }));
    for (const { row, center, identity } of candidates({ controls }, token.bounds)) {
      const controlId = 'c_' + randomBytes(9).toString('base64url');
      view.records.set(controlId, {
        center,
        identity,
        label: digest(name(row.label)),
        context: digest(name(row.context)),
        web: !!row.web,
      });
      row.controlId = controlId;
    }
    return { ...snapshot, controls };
  }
  function take(args) {
    const view = current;
    clear();
    const record = view?.records.get(args.controlId);
    if (
      !record ||
      args.action !== 'pressControl' ||
      args.app !== view.token.app ||
      digest(name(args.label)) !== record.label ||
      (args.webOnly && !record.web) ||
      (args.context && digest(name(args.context)) !== record.context)
    )
      throw expired();
    const assertTarget = () => {
      if (now() >= view.until || !workspace.valid(view.token)) throw expired();
    };
    assertTarget();
    return {
      assertTarget,
      expectedCenter: record.center,
      async recheck(read, signal, area) {
        signal.throwIfAborted();
        assertTarget();
        const fresh = await read(signal, view.token.front, area);
        signal.throwIfAborted();
        assertTarget();
        if (!candidates(fresh, view.token.bounds).some((item) => item.identity === record.identity))
          throw expired();
      },
    };
  }
  return { observe, take, clear };
}
module.exports = { createControlMap };
