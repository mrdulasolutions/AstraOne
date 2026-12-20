import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { selectRelease, checkRelease, createUpdates, macInstaller } from '../src/main/updates.js';

const digest = 'a'.repeat(64);
const url = 'https://github.com/mrdulasolutions/AstraOne/releases/download/';
function stable(version = '0.10.0') {
  const tag_name = 'v' + version;
  const assets = ['-arm64', ''].map((suffix) => {
    const name = 'AstraOne-' + version + suffix + '-mac.zip';
    return {
      name,
      state: 'uploaded',
      browser_download_url: url + tag_name + '/' + name,
      size: 4200,
      digest: 'sha256:' + digest,
    };
  });
  return { tag_name, draft: false, prerelease: false, assets };
}
const latest = selectRelease(stable(), '0.5.1', 'arm64');

test('Updates compare stable numeric tags with the installed version and cannot downgrade', () => {
  assert.equal(latest.newer, true);
  for (const version of ['0.1.0', '0.5.1', '0.5.0']) {
    assert.deepEqual(selectRelease(stable(version), '0.5.1', 'arm64'), { version, newer: false });
  }
  assert.ok(selectRelease(stable('0.5.1'), '0.5.1-rc.2', 'arm64').newer);
  for (const input of [
    { draft: true },
    { prerelease: true },
    { tag_name: 'v1.0.0-beta.2' },
    { tag_name: 'v01.0.0' },
    { tag_name: '../tmp' },
  ]) {
    assert.throws(() => selectRelease({ ...stable(), ...input }, '0.5.1', 'arm64'));
  }
});

test('Mac updates require release-bound, published, checksummed ZIPs of the correct architecture', () => {
  assert.deepEqual(latest.feed, {
    name: '0.10.0',
    url: url + 'v0.10.0/AstraOne-0.10.0-arm64-mac.zip',
    sha256: digest,
    size: 4200,
  });
  assert.match(selectRelease(stable(), '0.5.1', 'x64').feed.url, /0\.10\.0-mac\.zip$/);
  for (const invalid of [
    { digest: null },
    { digest: 'sha256:x' },
    { browser_download_url: 'https://example.org/test.zip' },
    { state: 'uploaded', size: -5 },
    { state: 'open' },
    { name: 'AstraOne-0.10.0-arm64.dmg' },
  ]) {
    const release = stable();
    Object.assign(release.assets[0], invalid);
    const result = selectRelease(release, '0.5.1', 'arm64');
    assert.equal(result.newer, true);
    assert.equal(result.feed, undefined);
  }
});

test('Public GitHub lookup sends no credentials, follows no redirects and handles outages', async () => {
  const signal = new AbortController().signal;
  const info = await checkRelease('0.5.1', 'arm64', signal, async (address, config) => {
    assert.equal(address, 'https://api.github.com/repos/mrdulasolutions/AstraOne/releases/latest');
    assert.equal(config.redirect, 'error');
    assert.deepEqual(Object.keys(config.headers), ['Accept', 'User-Agent']);
    return Response.json(stable());
  });
  assert.deepEqual(info, latest);
  await assert.rejects(checkRelease('0.5.1', 'arm64', signal, async () => new Response(null, { status: 403 })));
});

function create(overrides = {}) {
  const events = [];
  const calls = [];
  const timers = new Set();
  const service = createUpdates({
    current: '0.5.1',
    arch: 'arm64',
    automatic: true,
    installer: { stage: async (feed) => calls.push(feed), restart: () => calls.push('restart'), dispose() {} },
    check: async () => {
      calls.push('check');
      return latest;
    },
    emit: (state) => events.push(state.phase),
    persist: (value) => calls.push(value),
    schedule(fn, delay) {
      assert.equal(delay, 21600000);
      timers.add(fn);
      return fn;
    },
    unschedule(fn) {
      timers.delete(fn);
    },
    ...overrides,
  });
  return { ...service, events, calls, timers };
}
test('Automatic checks are opt-in, disabled in development and stop cleanly', async () => {
  const dev = create({ automatic: false, preferences: 'download', installer: null });
  await dev.command('mode', 'download');
  assert.deepEqual(dev.calls, []);
  assert.equal((await dev.command('check')).canDownload, false);
  await dev.command('download');
  assert.deepEqual(dev.calls, ['check']);
  const service = create();
  assert.equal((await service.command('state')).phase, 'idle');
  assert.deepEqual(service.calls, []);
  await service.command('mode', 'check');
  assert.deepEqual(service.calls, ['check', 'check']);
  assert.equal(service.timers.size, 1);
  await [...service.timers][0]();
  assert.equal(service.calls.length, 3);
  await service.command('mode', 'manual');
  assert.equal(service.timers.size, 0);
  service.dispose();
});

test('No retries overlap, disabling automatic updates cancels an outstanding lookup', async () => {
  let resolve, signal;
  const service = create({
    preferences: 'download',
    check: (_v, _a, s) => {
      signal = s;
      return new Promise((done) => {
        resolve = done;
      });
    },
  });
  assert.equal((await service.command('check')).phase, 'checking');
  assert.deepEqual(service.events, ['checking']);
  await service.command('mode', 'manual');
  assert.ok(signal.aborted);
  resolve(latest);
  assert.equal((await service.command('state')).phase, 'idle');
  assert.deepEqual(service.calls, ['manual']);
});

test('Only a prepared update can restart AstraOne. Untrusted IPC options cannot change the download URL', async () => {
  const service = create();
  await service.command('restart');
  await service.command('download');
  assert.deepEqual(service.calls, []);
  await service.command('check');
  await service.command('download', 'https://example.org/other.zip');
  assert.deepEqual(service.calls, ['check', latest.feed]);
  assert.deepEqual(service.events, ['checking', 'available', 'downloading', 'ready']);
  await service.command('restart');
  assert.equal(service.calls.at(-1), 'restart');
});

test('Opt-in automatic downloads fail safely and allow manual retries', async () => {
  const service = create({
    installer: {
      stage: async () => {
        throw Error('not signed');
      },
      restart: assert.fail,
    },
  });
  assert.equal((await service.command('mode', 'download')).phase, 'download-error');
  assert.equal((await service.command('restart')).phase, 'download-error');
  assert.equal((await service.command('check')).phase, 'download-error');
  const failing = create({
    check: async () => {
      throw Error('timeout');
    },
  });
  assert.equal((await failing.command('check')).phase, 'error');
});

test('Squirrel receives only the selected ZIP and integrity metadata on ephemeral loopback', async () => {
  let feed;
  const native = new EventEmitter();
  native.setFeedURL = ({ url }) => {
    feed = url;
  };
  const started = new Promise((resolve) => {
    native.checkForUpdates = resolve;
  });
  const installer = macInstaller(native, async () => {});
  try {
    const staged = installer.stage(latest.feed);
    await started;
    assert.match(feed, /^http:\/\/127\.0\.0\.1:\d+\/[a-f0-9-]+$/);
    assert.equal((await fetch(new URL('/other', feed))).status, 404);
    assert.deepEqual(await (await fetch(feed)).json(), latest.feed);
    native.emit('update-downloaded');
    await staged;
    await assert.rejects(fetch(feed));
    native.checkForUpdates = () => native.emit('error', Error('signature failed'));
    await assert.rejects(installer.stage(latest.feed), /verified/);
    assert.equal(native.listenerCount('error'), 1);
  } finally {
    installer.dispose();
  }
  assert.equal(native.listenerCount('error'), 0);
});

test('Unsigned local builds stop before configuring Squirrel', async () => {
  const native = new EventEmitter();
  native.setFeedURL = assert.fail;
  const installer = macInstaller(native, async () => {
    throw Error('unsigned');
  });
  await assert.rejects(installer.stage(latest.feed), /unsigned/);
  installer.dispose();
});

test('Opting into downloads stages at startup but never forces a restart', async () => {
  const service = create({ preferences: 'download' });
  await new Promise((done) => setImmediate(done));
  assert.equal((await service.command('state')).phase, 'ready');
  assert.deepEqual(service.calls, ['check', latest.feed]);
  await [...service.timers][0]();
  await service.command('check');
  assert.deepEqual(service.calls, ['check', latest.feed]);
  await service.command('restart');
  await service.command('restart');
  assert.deepEqual(service.calls, ['check', latest.feed, 'restart']);
});

test('Missing ZIPs surface a newer version without attempting an installation', async () => {
  const service = create({ check: async () => ({ newer: true, version: '1.0.0' }) });
  const state = await service.command('mode', 'download');
  assert.equal(state.phase, 'available');
  assert.equal(state.canDownload, false);
  await service.command('download');
  assert.deepEqual(service.calls, ['download']);
});

test('Rosetta selects Apple silicon updates and never accepts an Intel-only ZIP', async () => {
  for (const [arch, translated, target] of [
    ['x64', true, 'arm64'],
    ['x64', false, 'x64'],
    ['arm64', false, 'arm64'],
  ]) {
    const service = create({
      current: '1.0.0-rc.5', arch, translated,
      check: async (version, cpu) => {
        assert.equal(cpu, target);
        return selectRelease(stable('1.0.0'), version, cpu);
      },
    });
    const result = await service.command('check');
    assert.equal(result.needsNative, translated);
    assert.equal(result.phase, 'available');
    await service.command('download');
    assert.equal(service.calls[0].url.includes('-arm64-'), target === 'arm64');
    service.dispose();
  }
  const onlyIntel = stable('1.0.0');
  onlyIntel.assets.shift();
  const service = create({
    arch: 'x64', translated: true,
    check: async (version, cpu) => selectRelease(onlyIntel, version, cpu),
  });
  assert.equal((await service.command('check')).canDownload, false);
  service.dispose();
});
