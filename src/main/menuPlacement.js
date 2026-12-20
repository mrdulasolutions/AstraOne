'use strict';

const { inside } = require('./displayLayout');

// A macOS status item can appear on every display. Its reported bounds can
// follow the active Space as the user works. Snapshot the actual click once,
// in logical points relative to the chosen display, for future resizes.
function menuAnchor(displays, point, tray, fallbackId) {
  const clicked = displays.find((d) => inside(d.bounds, point));
  const center =
    tray?.width > 0 && tray.height > 0 ? { x: tray.x + tray.width / 2, y: tray.y + tray.height / 2 } : null;
  const reported = displays.find((d) => inside(d.bounds, center));
  const display = clicked || reported || displays.find((d) => d.id === fallbackId) || displays[0];
  if (!display) return null;
  const offset =
    reported === display
      ? center.x - display.bounds.x
      : clicked
        ? point.x - display.bounds.x
        : display.bounds.width / 2;
  return { id: display.id, offset };
}

function menuBounds(display, anchor, size, manual) {
  const wa = display.workArea || display.bounds;
  const width = Math.min(wa.width, size.width);
  const height = Math.min(wa.height, size.height);
  const center = manual
    ? manual.x + manual.width / 2
    : size.settings
      ? wa.x + wa.width / 2
      : display.bounds.x + anchor.offset;
  const y = manual ? manual.y : wa.y + (size.settings ? (wa.height - height) / 2 : 10);
  const clamp = (value, start, length) => Math.round(Math.max(start, Math.min(value, start + length)));
  return {
    width,
    height,
    x: clamp(center - width / 2, wa.x, wa.width - width),
    y: clamp(y, wa.y, wa.height - height),
  };
}

module.exports = { menuAnchor, menuBounds };
