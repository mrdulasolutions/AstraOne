'use strict';
const { join } = require('node:path');

// The cursor is visual only. Travel never sends hover or drag input to other apps.
function trajectory(point, from, bounds, speed) {
  const x = point.x - bounds.x,
    y = point.y - bounds.y;
  const dx = from.x - point.x,
    dy = from.y - point.y;
  const distance = Math.hypot(dx, dy);
  const same =
    from.x >= bounds.x &&
    from.x < bounds.x + bounds.width &&
    from.y >= bounds.y &&
    from.y < bounds.y + bounds.height;
  // A display change is a handoff. Never sweep an unrelated monitor.
  const fraction = same || !distance ? 1 : Math.min(1, 56 / distance);
  const startX = Math.max(0, Math.min(bounds.width - 1, x + dx * fraction));
  const startY = Math.max(0, Math.min(bounds.height - 1, y + dy * fraction));
  const travel = Math.hypot(startX - x, startY - y);
  const scale = speed === 'slow' ? 1.4 : speed === 'fast' ? 0.65 : 1;
  const duration = travel < 3 ? 0 : Math.round(scale * Math.min(165, 32 + Math.sqrt(travel) * 3.3));
  return { x, y, startX, startY, duration };
}

function createActionPointer({ getOptions, idleChanged, origin, displayArea }) {
  const { BrowserWindow, screen } = require('electron');
  let active,
    win,
    ready,
    disposeTimer,
    serial = 0;

  function getWindow(bounds) {
    if (win && !win.isDestroyed()) return win;
    const view = (win = new BrowserWindow({
      ...bounds,
      frame: false,
      show: false,
      transparent: true,
      focusable: false,
      hasShadow: false,
      skipTaskbar: true,
      enableLargerThanScreen: true,
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        backgroundThrottling: false,
        preload: join(__dirname, '../preload/actionPointer.js'),
      },
    }));
    view.setIgnoreMouseEvents(true);
    view.setContentProtection(true);
    view.setAlwaysOnTop(true, 'screen-saver');
    view.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    view.webContents.ipc.on('landed', (_event, id) => {
      if (active?.id === id && win === view) active.release();
    });
    ready = view.loadFile(join(__dirname, '../renderer/actionPointer.html'));
    return view;
  }
  function retire() {
    if (!active) return;
    clearTimeout(active.timer);
    active.signal.removeEventListener('abort', active.abort);
    active.release();
    active = null;
  }
  function clear() {
    retire();
    clearTimeout(disposeTimer);
    if (win && !win.isDestroyed()) win.destroy();
    win = null;
    idleChanged(false);
  }
  function dismiss() {
    const point = active?.point;
    retire();
    if (win && !win.isDestroyed()) win.hide();
    idleChanged(false, point && { x: Math.floor(point.x), y: Math.floor(point.y) });
    disposeTimer = setTimeout(clear, 15000);
    disposeTimer.unref();
  }
  function originPoint() {
    const point = active?.point || origin?.() || screen.getCursorScreenPoint();
    const area = displayArea?.();
    if (area && !require('./displayLayout').inside(area, point))
      return { x: area.x + area.width - 56, y: area.y + area.height - 56 };
    return point;
  }
  function prepare() {
    if (active || !getOptions()?.pointer || (win && !win.isDestroyed())) return;
    let view;
    try {
      view = getWindow(screen.getDisplayNearestPoint(originPoint()).bounds);
    } catch {
      clear();
      return;
    }
    ready.catch(() => {
      if (view === win && !active) clear();
    });
    clearTimeout(disposeTimer);
    disposeTimer = setTimeout(clear, 15000);
    disposeTimer.unref();
  }
  function begin(info, signal) {
    const options = getOptions();
    if (!options.pointer || signal.aborted) return;
    const from = originPoint();
    retire();
    clearTimeout(disposeTimer);
    const { promise, resolve } = Promise.withResolvers();
    const current = (active = { id: ++serial, signal, release: resolve, abort: clear });
    signal.addEventListener('abort', clear, { once: true });
    // A slow or unavailable compositor must not hang the desktop engine.
    current.timer = setTimeout(() => {
      if (active === current) clear();
    }, 1200);
    const show = async () => {
      // Only a resolved click or scroll has a spatial destination. File,
      // tab, keyboard and inspection actions report progress in place.
      const point = (current.point = info.point || from);
      const { bounds } = screen.getDisplayNearestPoint({ x: Math.floor(point.x), y: Math.floor(point.y) });
      const view = getWindow(bounds);
      await ready;
      if (active !== current || view.isDestroyed()) return;
      const previous = view.getBounds();
      if (['x', 'y', 'width', 'height'].some((key) => previous[key] !== bounds[key])) {
        view.hide();
        view.setBounds(bounds);
      }
      info.trace?.mark('Cursor shown');
      idleChanged(true);

      const path = trajectory(point, from, view.getBounds(), options.speed);
      current.shown = true;
      view.webContents.send('action', {
        ...path,
        id: current.id,
        action: info.action,
        app: info.app,
        direction: info.direction,
        spatial: !!info.point,
      });
      if (!view.isVisible()) view.showInactive();
      if (current.outcome) finish(current.outcome);
    };
    show().catch(() => {
      if (active === current) clear();
    });
    function finish(phase) {
      if (active !== current) return;
      if (!current.shown) {
        current.outcome = phase;
        return;
      }
      current.finished = true;
      current.release();
      clearTimeout(current.timer);
      try {
        win.webContents.send('outcome', { id: current.id, phase });
        current.timer = setTimeout(dismiss, phase === 'failed' ? 1550 : info.point ? 560 : 900);
      } catch {
        clear();
      }
    }
    return {
      landed: promise.then(() => {
        if (!current.finished) clearTimeout(current.timer);
      }),
      finish,
    };
  }
  return { begin, clear, prepare };
}
module.exports = { trajectory, createActionPointer };
