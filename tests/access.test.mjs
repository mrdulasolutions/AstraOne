import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { createAccess } from '../src/main/access.js';

function mac() {
  const log = [];
  const flags = { mic: 'not-determined', screen: false, ax: false, post: false };
  let prefs = {};
  const access = createAccess({
    app: { getVersion: () => 'test' },
    native: {
      screenAllowed: () => flags.screen,
      canPost: () => flags.post,
      requestScreen: () => log.push('requestScreen') && false,
      requestPost: () => log.push('requestPost'),
    },
    systemPreferences: {
      getMediaAccessStatus: () => flags.mic,
      askForMediaAccess: async () => {
        log.push('requestMic');
        flags.mic = 'granted';
      },
      isTrustedAccessibilityClient: (prompt) => {
        if (prompt) log.push('requestAX');
        return flags.ax;
      },
    },
    shell: { openExternal: async (url) => log.push(url.split('?')[1]) },
    loadPrefs: () => ({ ...prefs }),
    savePrefs: (data) => {
      prefs = data;
    },
  });
  return { access, flags, log };
}

test('Preflight is silent. Native prompts and direct Settings links are separate', async () => {
  const { access, flags, log } = mac();
  const state = await access.handle('boot');
  assert.equal(state.autoStart, true);
  assert.equal(state.screen, 'denied');
  assert.equal(state.microphone, 'not-determined');
  assert.deepEqual(log, []);
  await access.handle('screen');
  await access.handle('screen');
  await access.handle('accessibility');
  await access.handle('accessibility');
  assert.equal((await access.handle('microphone')).microphone, 'granted');
  flags.mic = 'denied';
  await access.handle('microphone');
  flags.mic = 'restricted';
  await access.handle('microphone');
  assert.deepEqual(log, [
    'requestScreen',
    'Privacy_ScreenCapture',
    'requestAX',
    'Privacy_Accessibility',
    'requestMic',
    'Privacy_Microphone',
  ]);
  flags.ax = true;
  assert.equal(access.canControl(), false);
  flags.post = true;
  assert.equal(access.canControl(), true);
});

function guideFor(access) {
  const starts = [],
    els = {};
  let opens = 0;
  const $ = (id) => (els[id] ??= { classList: { contains: () => false } });
  const create = runInNewContext(
    readFileSync(new URL('../src/renderer/access.js', import.meta.url), 'utf8') + ';createAccessGuide',
    {
      document: { querySelectorAll: () => [] },
      window: { addEventListener() {} },
      clearInterval() {},
    },
  );
  const guide = create({
    $,
    api: { permissions: access.handle },
    start: (key) => starts.push(key),
    open: () => opens++,
    running: () => undefined,
    fail: assert.fail,
  });
  return {
    guide,
    starts,
    get opens() {
      return opens;
    },
    recheck: () => $('accessCheck').onclick(),
  };
}
test('Each new grant starts its own service once. Panic and rechecks do not restart them', async () => {
  const { access, flags } = mac();
  const ui = guideFor(access);
  await ui.guide.boot();
  assert.equal(ui.opens, 1);
  assert.deepEqual(ui.starts, []);
  flags.mic = 'granted';
  await ui.recheck();
  await ui.recheck();
  assert.deepEqual(ui.starts, ['microphone']);
  flags.screen = true;
  await ui.recheck();
  assert.deepEqual(ui.starts, ['microphone', 'screen']);
  ui.guide.stop();
  flags.mic = 'denied';
  await ui.recheck();
  flags.mic = 'granted';
  await ui.recheck();
  assert.equal(ui.starts.length, 2);
});

test('Fresh launches start both services after grants and remember opt-out independently of setup dismissal', async () => {
  const { access, flags } = mac();
  flags.screen = true;
  flags.mic = 'granted';
  await access.handle('dismiss');
  const first = guideFor(access);
  await first.guide.boot();
  assert.equal(first.opens, 0);
  assert.deepEqual(first.starts, ['screen', 'microphone']);
  await access.handle('disableAuto');
  await access.handle('resume');
  const second = guideFor(access);
  await second.guide.boot();
  assert.equal(second.opens, 1);
  assert.deepEqual(second.starts, []);
});

test('Auto-start never opens a picker when direct screen access fails', async () => {
  const stream = runInNewContext(
    readFileSync(new URL('../src/renderer/screen.js', import.meta.url), 'utf8') + ';streamDisplay',
    {},
  );
  await assert.rejects(
    stream({ automatic: true }, () => true, assert.fail, assert.fail, 250, {
      prepareDisplay: async () => ({ picker: true }),
    }),
    /Direct screen access/,
  );
});

test('Every settings button opens exactly one matching pane even with all grants active', async () => {
  const { access, flags, log } = mac();
  Object.assign(flags, { mic: 'granted', screen: true, ax: true, post: true });
  for (const key of ['screen', 'accessibility', 'microphone', 'unknown'])
    await access.handle('settings:' + key);
  assert.deepEqual(log, ['Privacy_ScreenCapture', 'Privacy_Accessibility', 'Privacy_Microphone']);
  assert.equal(await guideFor(access).guide.boot(), true);
});
