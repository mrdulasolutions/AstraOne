'use strict';
// Work in the original stream's pixel grid. A label alone (or a rectangle
// alone) cannot authorize input. Look for a filled/outlined control with
// sustained edge contrast along at least three sides, independent of theme.
function surface(frame, display, row) {
  const [x, y] = row.position,
    [w, h] = row.size;
  const l = Math.round((x - display.x) / frame.scaleX - frame.x),
    t = Math.round((y - display.y) / frame.scaleY - frame.y);
  const r = Math.round((x + w - display.x) / frame.scaleX - frame.x),
    b = Math.round((y + h - display.y) / frame.scaleY - frame.y);
  if (l < 3 || t < 3 || r + 3 >= frame.width || b + 3 >= frame.height || r - l < 14 || b - t < 10)
    return false;
  const data = new Uint8Array(frame.pixels);
  const contrast = (x, y, dx, dy) => {
    const a = 4 * (y * frame.width + x),
      z = 4 * ((y + dy) * frame.width + x + dx);
    return Math.max(...[0, 1, 2].map((i) => Math.abs(data[a + i] - data[z + i]))) >= 24;
  };
  const edges = [0, 0, 0, 0];
  for (let i = 0; i < 9; i++) {
    const xx = Math.round(l + (r - l) * (0.2 + i * 0.075)),
      yy = Math.round(t + (b - t) * (0.2 + i * 0.075));
    for (const [j, [x, y, dx, dy]] of [
      [l, yy, 1, 0],
      [r, yy, -1, 0],
      [xx, t, 0, 1],
      [xx, b, 0, -1],
    ].entries()) {
      for (let p = -3; p <= 2; p++) {
        if (contrast(x + p * dx, y + p * dy, dx, dy)) {
          edges[j]++;
          break;
        }
      }
    }
  }
  return edges.filter((n) => n >= 6).length >= 3;
}
const norm = (s) =>
  String(s || '')
    .trim()
    .normalize('NFC')
    .replace(/\s+/g, ' ')
    .toLowerCase();
function contains(row, item) {
  const [x, y] = row.position,
    [w, h] = row.size;
  const [left, top] = item.position,
    [width, height] = item.size;
  return left >= x - 1 && top >= y - 1 && left + width <= x + w + 1 && top + height <= y + h + 1;
}
function match(snapshot, vision, displayId, label, shapes) {
  if (snapshot.partial || vision.truncated || vision.caution || !norm(label)) return;
  const found = vision.items.filter((x) => x.displayId === displayId && norm(x.label) === norm(label));
  if (found.length !== 1 || !Number.isFinite(found[0].confidence) || found[0].confidence < 0.85) return;
  const candidates = snapshot.controls.filter((c) => contains(c, found[0]));
  if (candidates.length !== 1) return;
  const [row] = candidates;
  if (
    !shapes.has(row) ||
    row.role !== 'AXButton' ||
    row.enabled !== true ||
    norm(row.label) ||
    row.hidden ||
    row.protected
  )
    return;
  const [x, y] = row.position,
    [width, height] = row.size;
  if (width > 620 || height > 120 || width < 18 || height < 14) return;
  return { x, y, width, height };
}

async function locate({ label, pin, inspect, read, signal }) {
  const id = pin.displayId;
  const check = () => {
    signal.throwIfAborted();
    pin.assertTarget();
  };
  check();
  const snapshot = await inspect(signal, pin.app.id, pin.area);
  check();
  if (
    snapshot.partial ||
    !snapshot.controls.some((c) => c.role === 'AXButton' && c.enabled === true && !norm(c.label))
  )
    return;
  const shapes = new Set();
  const vision = await read({ displayId: id, query: label }, signal, (frame, display) => {
    for (const row of snapshot.controls)
      if (row.role === 'AXButton' && !norm(row.label) && surface(frame, display, row)) shapes.add(row);
  });
  check();
  return match(snapshot, vision, id, label, shapes);
}
module.exports = { surface, match, locate };
