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
function containingDisplay(bounds, point) {
  if (!bounds.displays) return bounds;
  const display = bounds.displays.find(
    (d) => point.x >= d.x && point.x < d.x + d.width && point.y >= d.y && point.y < d.y + d.height,
  );
  if (!display) throw Error('Target falls between monitors. Choose a point on a shared display.');
  const { x, y, width, height } = display;
  return { x, y, width, height };
}
module.exports = { displayLayout, sameDisplays, containingDisplay };
