'use strict';
const { join } = require('node:path');

// The cursor is visual only. Travel never sends hover or drag input to other apps.
function trajectory(point, from, bounds, speed) {
  const x = point.x - bounds.x,
    y = point.y - bounds.y;
  const dx = from.x - bounds.x,
    dy = from.y - bounds.y;
  const same = dx >= 0 && dx < bounds.width && dy >= 0 && dy < bounds.height;
  const startX = same ? dx : Math.max(0, Math.min(bounds.width - 1, dx));
  const startY = same ? dy : Math.max(0, Math.min(bounds.height - 1, dy));
  const distance = Math.hypot(startX - x, startY - y);
  const scale = speed === 'slow' ? 1.55 : speed === 'fast' ? 0.6 : 1;
  const duration = Math.round(scale * Math.min(365, 130 + distance * 0.15));
  return { x, y, startX, startY, duration };
}

function createActionPointer({ getOptions, idleChanged, windowAnchor, displayArea }) {
  const { BrowserWindow, screen } = require('electron');
  let lastPoint,
    active,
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
    idleChanged(false, lastPoint);
  }
  function dismiss() {
    retire();
    if (win && !win.isDestroyed()) win.hide();
    idleChanged(false, lastPoint);
    disposeTimer = setTimeout(clear, 2500);
    disposeTimer.unref();
  }
  function anchor(info) {
    if (info.point) return info.point;
    const point = windowAnchor?.(info.bundle || '');
    const area = displayArea?.();
    if (area && !require('./displayLayout').inside(area, point))
      return { x: Math.round(area.x + area.width / 2), y: area.y + 26 };
    if (
      point &&
      screen
        .getAllDisplays()
        .some(
          ({ bounds: b }) =>
            point.x >= b.x && point.x < b.x + b.width && point.y >= b.y && point.y < b.y + b.height,
        )
    )
      return point;
    const b = lastPoint
      ? screen.getDisplayNearestPoint(lastPoint).workArea
      : screen.getPrimaryDisplay().workArea;
    return { x: Math.round(b.x + b.width / 2), y: b.y + 26 };
  }
  function begin(info, signal) {
    const options = getOptions();
    if (!options.pointer || signal.aborted) return;
    const from = active?.point || lastPoint;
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
      const point = (current.point = anchor(info));
      const { bounds } = screen.getDisplayNearestPoint(point);
      const view = getWindow(bounds);
      await ready;
      if (active !== current || view.isDestroyed()) return;
      view.setBounds(bounds);
      view.showInactive();
      info.trace?.mark('Cursor shown');
      idleChanged(true);
      lastPoint = point;
      const path = trajectory(
        point,
        from || { x: bounds.x + bounds.width / 2, y: bounds.y },
        view.getBounds(),
        options.speed,
      );
      current.shown = true;
      view.webContents.send('action', {
        ...path,
        id: current.id,
        action: info.action,
        app: info.app,
        direction: info.direction,
        spatial: !!info.point,
      });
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
        // A tab can open in another Space or on a different monitor.
        const point = info.point || (phase === 'failed' ? current.point : anchor(info));
        lastPoint = current.point = point;
        const { bounds } = screen.getDisplayNearestPoint(point);
        if (!info.point) win.setBounds(bounds);
        const { x, y } = win.getBounds();
        win.webContents.send('outcome', { id: current.id, phase, x: point.x - x, y: point.y - y });
        current.timer = setTimeout(dismiss, phase === 'failed' ? 1550 : info.point ? 730 : 1200);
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
  return { begin, clear };
}
module.exports = { trajectory, createActionPointer };
