'use strict';

// Keep capture and input in macOS logical points, including negative origins.
// Device pixel ratios can differ between the attached displays.
function sameDisplays(ids, screens) {
  if (!Array.isArray(ids) || ids.length < 2 || ids.length !== screens.length) return false;
  const allowed = new Set(ids);
  return allowed.size === ids.length && screens.every((d) => allowed.delete(d.id));
}
function displayLayout(ids, screens) {
  if (!sameDisplays(ids, screens))
    throw Error('Displays changed. Select All displays again to confirm which screens to share.');
  const displays = screens.map(({ id, bounds }) => ({ id, ...bounds }));
  const x = Math.min(...displays.map((d) => d.x)),
    y = Math.min(...displays.map((d) => d.y));
  const width = Math.max(...displays.map((d) => d.x + d.width)) - x;
  const height = Math.max(...displays.map((d) => d.y + d.height)) - y;
  return { x, y, width, height, displays };
}
function inside(bounds, point) {
  return (
    !!point &&
    point.x >= bounds.x &&
    point.x < bounds.x + bounds.width &&
    point.y >= bounds.y &&
    point.y < bounds.y + bounds.height
  );
}
function containingDisplay(bounds, point) {
  if (!bounds.displays) return bounds;
  const display = bounds.displays.find(
    (d) => point.x >= d.x && point.x < d.x + d.width && point.y >= d.y && point.y < d.y + d.height,
  );
  if (!display) throw Error('Target falls between monitors. Choose a point on a shared display.');
  const { x, y, width, height } = display;
  return { x, y, width, height };
}
// Both directions use the same global logical bounds. Integer 0–1000 values
// skip five logical points on a 1728 + 3440 desktop. Preserve fractional
// centers for adjacent controls. Scale factors apply to the video, never AX.
function position(args, bounds) {
  for (const value of [args.x, args.y]) {
    if (!Number.isFinite(value) || value < 0 || value > 1000) throw new Error('Expected x,y in 0–1000');
  }
  const point = {
    x: bounds.x + Math.round((args.x * (bounds.width - 1)) / 1000),
    y: bounds.y + Math.round((args.y * (bounds.height - 1)) / 1000),
  };
  containingDisplay(bounds, point);
  return point;
}
function normalized(point, bounds) {
  const axis = (n, origin, size) => Math.round(((n - origin) * 1000000) / Math.max(1, size - 1)) / 1000;
  return { x: axis(point.x, bounds.x, bounds.width), y: axis(point.y, bounds.y, bounds.height) };
}
function layoutHint(bounds) {
  if (!bounds) return '';
  if (!bounds.displays)
    return 'Exactly one display is shared. Use 0–1000 across this frame alone. Never use another display or a previous view. If the requested app is elsewhere, ask the user to bring it onto this display.';
  const regions = bounds.displays.map((d) => {
    const first = normalized(d, bounds);
    const last = normalized({ x: d.x + d.width - 1, y: d.y + d.height - 1 }, bounds);
    return 'Display ' + d.id + ' (' + first.x + ',' + first.y + ') to (' + last.x + ',' + last.y + ')';
  });
  return (
    'Shared displays in full-frame x,y coordinates (0–1000, decimals allowed): ' +
    regions.join(' and ') +
    '. Use the full frame including gaps. Never rescale an individual monitor.'
  );
}
function inspectionTargets(result, bounds) {
  // Targets are valid for one layout only. Never mutate the source snapshot
  // or carry a previously computed target into a smaller sharing scope.
  const controls = (result.controls || []).map(({ target, ...control }) => control);
  for (const control of controls) {
    const [x, y] = control.position;
    const [width, height] = control.size;
    if (!(width > 0 && height > 0)) continue;
    const target = normalized({ x: Math.floor(x + width / 2), y: Math.floor(y + height / 2) }, bounds);
    // Do not guess an alternative for a center off-screen or between monitors.
    try {
      const p = position(target, bounds);
      if (p.x >= x && p.x < x + width && p.y >= y && p.y < y + height) control.target = target;
    } catch {
      continue;
    }
  }
  return {
    ...result,
    controls,
    targetUnits:
      'target.x and target.y are 0–1000 across the shared frame. Never use raw position as click coordinates.',
  };
}
// Keep a value snapshot. A work area change (Dock, menu or focus) does
// not affect capture coordinates. A true scale, origin or size change does.
function geometrySnapshot(displays) {
  return new Map(
    displays.map(({ id, bounds: { x, y, width, height }, rotation, scaleFactor }) => [
      id,
      [x, y, width, height, rotation ?? 0, scaleFactor ?? 1],
    ]),
  );
}
function captureChanged(previous, next, { scope, displayId }) {
  const changed = (id) => {
    const before = previous.get(id),
      after = next.get(id);
    if (!before || !after) return before !== after;
    return before.some((value, i) => value !== after[i]);
  };
  if (scope === 'all') return previous.size !== next.size || [...previous.keys()].some(changed);
  return changed(displayId);
}
module.exports = {
  geometrySnapshot,
  captureChanged,
  displayLayout,
  sameDisplays,
  containingDisplay,
  inside,
  inspectionTargets,
  layoutHint,
  normalized,
  position,
};
