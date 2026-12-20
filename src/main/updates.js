'use strict';

const { randomUUID } = require('node:crypto');
const { createServer } = require('node:http');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { resolve } = require('node:path');

const repo = 'mrdulasolutions/AstraOne';
const latest = 'https://api.github.com/repos/' + repo + '/releases/latest';
const releases = 'https://github.com/' + repo + '/releases';
const interval = 6 * 60 * 60 * 1000;
const modes = ['manual', 'check', 'download'];

// Stable tags only. Compare numeric components, never release names or timestamps.
function parseVersion(value, installed = false) {
  const match =
    typeof value === 'string' &&
    /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-[\w.-]+)?(?:\+[\w.-]+)?$/.exec(value);
  if (!match || (!installed && match[4])) throw Error('Expected a stable version.');
  const core = match.slice(1, 4).map(Number);
  if (!core.every(Number.isSafeInteger)) throw Error('Version too large.');
  return [...core, match[4] ? 0 : 1];
}

function selectRelease(data, current, arch) {
  if (data.draft !== false || data.prerelease !== false) throw Error('Expected a published release.');
  const installed = parseVersion(current, true);
  const candidate = parseVersion(data.tag_name);
  const version = data.tag_name.replace(/^v/, '');
  const index = candidate.findIndex((part, i) => part !== installed[i]);
  const newer = index !== -1 && candidate[index] > installed[index];
  const result = { version, newer };
  if (!newer || !['arm64', 'x64'].includes(arch) || !Array.isArray(data.assets)) return result;
  // electron-builder omits the x64 suffix by default. Never fall back to it on Apple silicon.
  const names = ['-' + arch, ...(arch === 'x64' ? [''] : []), '-universal'].map(
    (suffix) => 'AstraOne-' + version + suffix + '-mac.zip',
  );
  for (const name of names) {
    const asset = data.assets.find((a) => a?.name === name && a.state === 'uploaded');
    const url = releases + '/download/' + data.tag_name + '/' + name;
    if (asset?.browser_download_url !== url || !/^sha256:[0-9a-f]{64}$/.test(asset.digest)) continue;
    if (!Number.isSafeInteger(asset.size) || asset.size < 1 || asset.size > 1024 ** 3) continue;
    result.feed = { name: version, url, sha256: asset.digest.slice(7), size: asset.size };
    break;
  }
  return result;
}

async function checkRelease(current, arch, signal, request = fetch) {
  const response = await request(latest, {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'AstraOne-update-checker' },
    redirect: 'error',
    signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
  });
  if (!response.ok) throw Error('GitHub release check failed.');
  return selectRelease(await response.json(), current, arch);
}

// GitHub returns release metadata, not a Squirrel feed. Expose just the selected
// ZIP to Electron on loopback, on a fresh random path for this download only.
// Squirrel.Mac verifies size and SHA-256 before unpacking and enforces the
// installed app's code-signing requirement. It applies a staged update on quit.
function macInstaller(updater, verify) {
  let pending;
  let closed = false;
  function finish(error) {
    if (!pending) return;
    const { server, resolve, reject, timer } = pending;
    pending = null;
    clearTimeout(timer);
    if (server.listening) server.close();
    if (error) reject(error);
    else resolve();
  }
  const failure = () => finish(Error('Update could not be verified.'));
  const ready = () => finish();
  updater.on('error', failure);
  updater.on('update-not-available', failure);
  updater.on('update-downloaded', ready);

  async function stage(feed) {
    await verify();
    if (closed || pending) throw Error('Installer unavailable.');
    return new Promise((resolve, reject) => {
      const path = '/' + randomUUID();
      const server = createServer((req, res) => {
        if (req.method !== 'GET' || req.url !== path) return res.writeHead(404).end();
        res.writeHead(200, {
          'Content-Type': 'application/json',
          'Cache-Control': 'no-store',
          Connection: 'close',
        });
        // Squirrel owns the download after reading this manifest. Never mark
        // it failed on a local timer and accidentally launch a second install.
        clearTimeout(timer);
        server.close();
        res.end(JSON.stringify(feed));
      });
      const timer = setTimeout(failure, 30000);
      timer.unref();
      pending = { server, resolve, reject, timer };
      server.once('error', failure);
      server.listen(0, '127.0.0.1', () => {
        if (closed || pending?.server !== server) return server.close();
        try {
          updater.setFeedURL({ url: 'http://127.0.0.1:' + server.address().port + path });
          updater.checkForUpdates();
        } catch {
          failure();
        }
      });
    });
  }
  function dispose() {
    closed = true;
    failure();
    updater.off('error', failure);
    updater.off('update-not-available', failure);
    updater.off('update-downloaded', ready);
  }
  return { stage, restart: () => updater.quitAndInstall(), dispose };
}

function createUpdates({
  current,
  arch,
  translated = false,
  automatic,
  installer,
  preferences,
  persist,
  emit,
  check = checkRelease,
  schedule = setInterval,
  unschedule = clearInterval,
}) {
  // An Intel process on an Apple silicon Mac reports x64 under Rosetta.
  const needsNative = arch === 'x64' && translated;
  const targetArch = needsNative ? 'arm64' : arch;
  let mode = automatic && modes.includes(preferences) ? preferences : 'manual';
  if (!installer && mode === 'download') mode = 'check';
  let phase = 'idle';
  let release, checkedAt, timer, pending;
  let disposed = false;
  const state = () => ({
    current,
    mode,
    phase,
    automatic,
    checkedAt,
    needsNative,
    latest: release?.version,
    canInstall: !!installer,
    canDownload: !!(installer && release?.feed),
  });
  function status(next) {
    phase = next;
    if (!disposed) emit(state());
    return state();
  }

  async function stage() {
    if (!installer || phase !== 'available' || !release?.feed) return state();
    status('downloading');
    try {
      await installer.stage(release.feed);
      return status('ready');
    } catch {
      return status('download-error');
    }
  }

  async function refresh() {
    if (disposed || ['checking', 'downloading', 'ready', 'restarting'].includes(phase)) return state();
    const controller = (pending = new AbortController());
    status('checking');
    try {
      const info = await check(current, targetArch, controller.signal);
      if (controller.signal.aborted) return state();
      release = info;
      checkedAt = Date.now();
      if (!info.newer) return status('current');
      status('available');
      if (mode === 'download') return stage();
      return state();
    } catch {
      if (!controller.signal.aborted) status('error');
      return state();
    } finally {
      if (pending === controller) pending = null;
    }
  }

  function start() {
    if (mode === 'manual') return state();
    timer = schedule(refresh, interval);
    timer.unref?.();
    return refresh();
  }
  async function command(action, value) {
    if (disposed) return state();
    if (
      action === 'mode' &&
      automatic &&
      modes.includes(value) &&
      value !== mode &&
      !['downloading', 'restarting'].includes(phase)
    ) {
      if (value === 'download' && !installer) return state();
      persist(value);
      pending?.abort();
      if (phase === 'checking') phase = 'idle';
      unschedule(timer);
      mode = value;
      status(phase);
      return start();
    }
    if (action === 'check') return refresh();
    if (action === 'download') return stage();
    if (action === 'restart' && phase === 'ready') {
      status('restarting');
      try {
        installer.restart();
      } catch {
        return status('ready');
      }
    }
    return state();
  }
  function dispose() {
    disposed = true;
    unschedule(timer);
    pending?.abort();
    installer?.dispose();
  }
  void start();
  return { command, dispose };
}

function setupUpdates({ loadPrefs, savePrefs, emit, getWindow, beforeInstall }) {
  const { app, ipcMain, shell, autoUpdater } = require('electron');
  const automatic = app.isPackaged && !process.env.ASTRA_ASAR && !process.env.ASTRA_PREVIEW;
  const native = automatic && process.platform === 'darwin' && !process.mas && autoUpdater?.setFeedURL;
  const installer = native
    ? macInstaller(autoUpdater, () =>
        promisify(execFile)(
          '/usr/bin/codesign',
          [
            '--verify',
            '--strict',
            '-R=anchor apple generic and identifier "com.mrdulasolutions.astra-dock" and certificate leaf[field.1.2.840.113635.100.6.1.13] exists',
            resolve(app.getPath('exe'), '../../..'),
          ],
          { timeout: 15000 },
        ),
      )
    : null;
  const service = createUpdates({
    current: require('../../package.json').version,
    arch: process.arch,
    translated: process.platform === 'darwin' && app.runningUnderARM64Translation === true,
    automatic,
    installer: installer && {
      ...installer,
      restart: () => {
        beforeInstall();
        installer.restart();
      },
    },
    preferences: loadPrefs().updateMode,
    persist: (updateMode) => savePrefs({ ...loadPrefs(), updateMode }),
    emit: (state) => emit('updates:status', state),
  });
  ipcMain.handle('updates:command', async (event, action, value) => {
    const win = getWindow();
    if (!win || event.sender !== win.webContents || event.senderFrame !== event.sender.mainFrame)
      throw Error('Unexpected sender.');
    if (action === 'releases') await shell.openExternal(releases + '/latest');
    return service.command(action, value);
  });
  app.once('will-quit', () => {
    ipcMain.removeHandler('updates:command');
    service.dispose();
  });
}

module.exports = { setupUpdates, selectRelease, checkRelease, createUpdates, macInstaller };
