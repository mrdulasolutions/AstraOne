'use strict';
const { join } = require('node:path');
const { randomUUID } = require('node:crypto');
const names = 'zero one two three four five six seven eight nine'.split(' ');
const normalize = (text) =>
  text
    .toLowerCase()
    .trim()
    .replace(/[.!?]+$/, '')
    .replace(/\s+/g, ' ');
function resolveChoice(text, items) {
  if (typeof text !== 'string' || text.length > 160) return;
  const value = normalize(text);
  if (!value) return;
  if (/^(?:cancel|never mind|nevermind|stop|hide (?:the )?numbers)$/.test(value)) return null;
  const ordinal = value.match(
    /^(?:(?:click|pick|choose|select) )?(?:the )?(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth)(?: one)?$/,
  );
  if (ordinal) {
    const n = 'first second third fourth fifth sixth seventh eighth ninth'.split(' ').indexOf(ordinal[1]) + 1;
    return n <= items.length ? n : undefined;
  }
  const token = value.replace(/^(?:click |choose |pick |select )?(?:number )?/, '');
  const n = /^[1-9]$/.test(token) ? Number(token) : names.indexOf(token);
  if (n >= 0) return n > 0 && n <= items.length ? n : undefined;
  if (!/^[\p{L}][\p{L}\p{M}\d &'-]*$/u.test(value)) return;
  const matched = items.filter((i) => i.context && normalize(i.context) === value);
  if (matched.length === 1) return matched[0].number;
}
function layout(point, area, used) {
  const clamp = (v, start, size) => Math.max(start, Math.min(start + size - 34, Math.round(v)));
  for (let ring = 0; ring <= 3; ring++)
    for (let dx = -ring; dx <= ring; dx++)
      for (let dy = -ring; dy <= ring; dy++) {
        const x = clamp(point.x - 17 + dx * 36, area.x, area.width);
        const y = clamp(point.y - 17 + dy * 36, area.y, area.height);
        if (used.every((p) => Math.abs(x - p.x) >= 34 || Math.abs(y - p.y) >= 34)) return { x, y };
      }
}
function createChoices(emit) {
  const { BrowserWindow, screen } = require('electron');
  let pending;
  function cancel() {
    pending?.finish(null);
  }
  function pick(id, text) {
    if (!pending || pending.id !== id) return false;
    const number = resolveChoice(text, pending.items);
    if (number === undefined) return false;
    pending.finish(number);
    return true;
  }
  function chooseControl(items, signal) {
    if (signal.aborted || pending || items.length < 1 || items.length > 9) return Promise.resolve(null);
    return new Promise((resolve) => {
      const id = randomUUID(),
        windows = [],
        positions = [];
      let ready = false;
      const events = ['display-added', 'display-removed', 'display-metrics-changed'];
      const timer = setTimeout(cancel, 15000);
      function finish(number) {
        if (pending?.id !== id) return;
        pending = null;
        signal.removeEventListener('abort', cancel);
        clearTimeout(timer);
        for (const name of events) screen.off(name, cancel);
        for (const w of windows) if (!w.isDestroyed()) w.destroy();
        if (ready) emit(null);
        resolve(number);
      }
      pending = { id, items, finish };
      signal.addEventListener('abort', cancel, { once: true });
      for (const name of events) screen.on(name, cancel);
      try {
        const loads = items.map((item) => {
          const p = { x: Math.round(item.x), y: Math.round(item.y) };
          const pos = layout(p, screen.getDisplayNearestPoint(p).workArea, positions);
          if (!pos) throw Error('No space for choices');
          positions.push(pos);
          const win = new BrowserWindow({
            ...pos,
            width: 34,
            height: 34,
            type: 'panel',
            show: false,
            frame: false,
            transparent: true,
            hasShadow: false,
            focusable: false,
            acceptFirstMouse: true,
            resizable: false,
            skipTaskbar: true,
            webPreferences: {
              sandbox: true,
              contextIsolation: true,
              preload: join(__dirname, '../preload/controlChoice.js'),
            },
          });
          windows.push(win);
          win.setContentProtection(true);
          win.setAlwaysOnTop(true, 'screen-saver');
          win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
          win.once('closed', () => finish(null));
          win.webContents.ipc.on('choice:pick', (e) => {
            if (ready && e.senderFrame === win.webContents.mainFrame) finish(item.number);
          });
          return win.loadFile(join(__dirname, '../renderer/choice.html'), {
            query: { n: String(item.number) },
          });
        });
        Promise.all(loads)
          .then(() => {
            if (pending?.id !== id) return;
            for (const win of windows) win.showInactive();
            ready = true;
            emit({ id, count: items.length });
          })
          .catch(() => finish(null));
      } catch {
        finish(null);
      }
    });
  }
  return { chooseControl, pick, cancel };
}
module.exports = { createChoices, resolveChoice, layout };
