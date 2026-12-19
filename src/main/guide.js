'use strict';

const { BrowserWindow, screen } = require('electron');
const { join } = require('node:path');
const { position } = require('./tools/builtins/desktop');
const { containingDisplay } = require('./displayLayout');
let guide;

function clearGuide() {
  if (guide && !guide.isDestroyed()) guide.destroy();
  guide = null;
}

async function mark(args, share = false, layout = screen.getPrimaryDisplay().bounds) {
  clearGuide();
  const center = position(args, layout);
  const bounds = containingDisplay(layout, center);
  const view = (guide = new BrowserWindow({
    ...bounds,
    frame: false,
    transparent: true,
    focusable: false,
    show: false,
    skipTaskbar: true,
    hasShadow: false,
    enableLargerThanScreen: true,
    webPreferences: { sandbox: true, contextIsolation: true },
  }));
  view.setContentProtection(!share);
  view.setIgnoreMouseEvents(true);
  view.setAlwaysOnTop(true, 'screen-saver');
  view.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  await view.loadFile(join(__dirname, '../renderer/guide.html'), {
    query: {
      shape: args.action,
      label: args.label || '',
      x: String(center.x - bounds.x),
      y: String(center.y - bounds.y),
      w: String(Math.max(24, ((args.width || 65) * layout.width) / 1000)),
      h: String(Math.max(24, args.height ? (args.height * layout.height) / 1000 : 66)),
    },
  });
  if (view !== guide || view.isDestroyed()) return { cancelled: true };
  view.setBounds(bounds);
  view.showInactive();
  setTimeout(() => {
    if (view === guide) clearGuide();
  }, 5000).unref();
  return { shown: true };
}
module.exports = { mark, clearGuide };
