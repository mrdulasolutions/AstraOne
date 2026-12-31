'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { setTimeout: delay } = require('node:timers/promises');

const directories = [
  '/Applications',
  '/System/Applications',
  '/System/Library/CoreServices/Applications',
  '/Users/Shared/Applications',
  path.join(os.homedir(), 'Applications'),
];
const under = (p, parent) => p === parent || p.startsWith(parent + path.sep);

// Directories are the unit of replacement. An update inside an .app only
// reloads its Info.plist. Never descend into embedded helpers or symlinks.
function createIndex({
  native,
  roots = directories,
  publish,
  watch = fs.watch,
  debounce = 450,
  daily = 86400000,
}) {
  const entries = new Map(),
    watchers = new Map(),
    pending = new Set();
  let last = '',
    running = [],
    closed = false,
    timer,
    clock,
    poll,
    work = Promise.resolve(),
    lastScan = 0;
  function announce() {
    if (closed) return;
    const unique = new Map();
    for (const { id, name } of [...entries.values(), ...running]) {
      if (!id || !name || name.length > 64 || id === 'com.mrdulasolutions.astra-dock') continue;
      unique.set(JSON.stringify([name, id]), { id, name });
    }
    const sorted = [...unique.values()].sort(
      (a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id),
    );
    const digest = JSON.stringify(sorted);
    if (last !== digest) {
      last = digest;
      publish(sorted);
    }
  }
  function live() {
    try {
      const current = native.runningApps?.() || [];
      if (JSON.stringify(current) !== JSON.stringify(running)) {
        running = current;
        announce();
      }
    } catch {}
  }
  function queue(dir, filename) {
    if (closed) return;
    let changed = path.resolve(dir, String(filename || ''));
    if (!under(changed, dir)) return;
    const app = changed.match(/^(.+?\.app)(?:\/|$)/i);
    if (app) changed = app[1];
    if (
      !under(changed, dir) ||
      path
        .relative(dir, changed)
        .split(path.sep)
        .some(
          (part) => part.startsWith('.') || /\.(?:framework|bundle|plugin|xpc|appex|kext|pkg)$/i.test(part),
        )
    )
      return;
    pending.add(changed);
    clearTimeout(timer);
    timer = setTimeout(() => {
      const jobs = [...pending];
      pending.clear();
      void refresh(jobs.length > 40 ? roots : jobs);
    }, debounce);
    timer.unref?.();
  }
  function monitor(dir) {
    if (closed || watchers.has(dir)) return;
    try {
      const w = watch(dir, { recursive: true, persistent: false }, (_, file) => queue(dir, file));
      watchers.set(dir, w);
      w.on('error', () => {
        w.close();
        watchers.delete(dir);
      });
    } catch {}
  }
  async function scan(root) {
    const replacement = new Map(),
      todo = [root];
    let steps = 0;
    while (todo.length && !closed) {
      const p = todo.pop();
      if (++steps % 30 === 0) await delay(1);
      try {
        const stat = await fs.promises.lstat(p);
        if (!stat.isDirectory() || stat.isSymbolicLink()) continue;
        if (/\.app$/i.test(p)) {
          const app = native.bundleInfo(p);
          if (app) replacement.set(p, app);
          continue;
        }
        if (roots.includes(p)) monitor(p);
        const children = await fs.promises.readdir(p, { withFileTypes: true });
        for (const child of children) {
          if (
            child.isDirectory() &&
            !child.isSymbolicLink() &&
            !child.name.startsWith('.') &&
            !/\.(?:framework|bundle|plugin|xpc|appex|kext|pkg)$/i.test(child.name)
          )
            todo.push(path.join(p, child.name));
        }
      } catch (e) {
        if (!['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM'].includes(e.code)) throw e;
      }
    }
    if (closed) return;
    for (const file of entries.keys()) if (under(file, root)) entries.delete(file);
    for (const [file, row] of replacement) entries.set(file, row);
  }
  function refresh(paths = roots) {
    work = work
      .then(async () => {
        if (closed) return;
        for (const dir of paths) await scan(dir);
        if (paths === roots) lastScan = Date.now();
        announce();
      })
      .catch(() => {});
    return work;
  }
  function start() {
    clock = setInterval(() => refresh(), daily);
    clock.unref();
    poll = setInterval(live, 3000);
    poll.unref();
    return refresh().then(live);
  }
  function stop() {
    closed = true;
    clearTimeout(timer);
    clearInterval(clock);
    clearInterval(poll);
    for (const w of watchers.values()) w.close();
    watchers.clear();
    pending.clear();
    entries.clear();
    running = [];
  }
  return {
    start,
    stop,
    refresh: () => refresh(),
    live,
    status: () => ({ lastScan, watching: watchers.size }),
  };
}
module.exports = { createIndex };
