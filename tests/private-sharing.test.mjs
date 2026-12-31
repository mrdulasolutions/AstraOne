import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { createPrivate, options, save } from '../src/main/private.js';

const prefs = { scope: 'primary', privateApp: 'com.example.app', privateExcluded: [], displayId: 17 };
const jpeg = Buffer.from([255, 216, 255, 217]);
function harness(live = false) {
  const log = [];
  const owner = {
    private: true,
    viewOnly: true,
    display: 17,
    ...(live
      ? { sessionId: 'test', input: (kind, data) => log.push([kind, ...new Uint8Array(data)]) }
      : { id: 'test', push: (data) => log.push(['chat', ...new Uint8Array(data)]) }),
  };
  const ctx = { owner, current: owner, log, jpeg };
  ctx.stream = createPrivate({
    native: {
      startPrivate: (...args) => {
        log.push(['start', ...args]);
        return 18;
      },
      pollPrivate: (token) => {
        assert.equal(token, 18);
        return ctx.jpeg;
      },
      stopPrivate: (token) => log.push(['stop', token]),
    },
    current: () => ctx.current,
    schedule: (step, ms) => {
      ctx.ms = ms;
      ctx.tick = step;
      return 3;
    },
    unschedule: () => {},
    sleep: async () => ctx.sleep?.(),
    end: () => log.push(['ended']),
  });
  return ctx;
}
test('Private settings reject an empty exclusion list, untrusted IDs and mixed scopes', () => {
  const state = { scope: 'all', allDisplayIds: [17, 22] };
  save(state, { app: '*', excluded: ['com.app', 'com.app'] });
  assert.deepEqual(state, { privateApp: '*', privateExcluded: ['com.app'], scope: 'primary' });
  for (const spec of [
    { app: '*', excluded: [] },
    { app: '!*', excluded: [] },
    { app: 'com.app', excluded: ['com.app'] },
    { app: 'x', excluded: ['x\u0000'] },
    { app: '*', excluded: [{}] },
    { app: 'com.app', excluded: null },
  ])
    assert.throws(() => save(state, spec));
  assert.equal(options({ privateApp: '*' }).privateApp, '!');
  save(state, { app: '', excluded: [] });
  assert.equal(options(state).privateApp, '');
});
test('Only the main process supplies filtered video for private chat and Live', async () => {
  for (const live of [true, false]) {
    const ctx = harness(live);
    assert.equal((await ctx.stream.prepare(ctx.owner, prefs)).private, true);
    assert.deepEqual(ctx.log, [['start', 17, 'com.example.app', []]]);
    assert.equal(ctx.stream.ready(ctx.owner), true);
    assert.equal(ctx.stream.ready(ctx.owner), false);
    assert.equal(ctx.ms, live ? 1000 : 250);
    assert.deepEqual(ctx.log[1], [live ? 'video' : 'chat', ...jpeg]);
    ctx.jpeg = false;
    ctx.tick();
    ctx.tick();
    assert.deepEqual(ctx.log.slice(2), [['stop', 18], ['ended']]);
  }
});
test('Refuse scope or owner changes, missing sources and malformed frames', async () => {
  for (const bad of [{ private: false }, { viewOnly: false }, { display: 88 }, { layout: {} }]) {
    const ctx = harness();
    Object.assign(ctx.owner, bad);
    assert.ok((await ctx.stream.prepare(ctx.owner, prefs)).error);
    assert.equal(ctx.log.length, 0);
  }
  for (const invalid of [false, Buffer.from('bad'), null]) {
    const ctx = harness();
    ctx.jpeg = invalid;
    assert.ok((await ctx.stream.prepare(ctx.owner, prefs)).error);
    assert.deepEqual(ctx.log.at(-1), ['stop', 18]);
  }
  for (const duringStartup of [true, false]) {
    const ctx = harness();
    if (duringStartup) {
      ctx.jpeg = null;
      ctx.sleep = () => (ctx.current = null);
      assert.ok((await ctx.stream.prepare(ctx.owner, prefs)).error);
    } else {
      await ctx.stream.prepare(ctx.owner, prefs);
      ctx.stream.ready(ctx.owner);
      ctx.current = null;
      ctx.tick();
    }
    assert.deepEqual(ctx.log.at(-1), ['stop', 18]);
  }
});
test('Private capture never opens a renderer display track or emits pixels, including on denial', async () => {
  const create = runInNewContext(
    readFileSync(new URL('../src/renderer/screen.js', import.meta.url), 'utf8') + ';createScreenFeed',
    {
      crypto: { randomUUID: () => 's' },
      setTimeout,
      clearTimeout,
      clearInterval,
      navigator: { mediaDevices: { getDisplayMedia: assert.fail } },
    },
  );
  for (const allowed of [true, false]) {
    let emitted = 0;
    const feed = create(() => {}, {
      startScreen: () => true,
      onScreenEnded() {},
      stopScreen() {},
      screenFrame: () => emitted++,
      onVision: assert.fail,
      prepareDisplay: () => (allowed ? { private: true } : { error: 'blocked' }),
      displayReady: () => true,
    });
    await feed.start('mock');
    assert.equal(feed.ready, allowed);
    assert.equal(feed.active, allowed);
    assert.equal(feed.viewOnly, allowed);
    assert.equal(emitted, 0);
    feed.stop();
  }
});

test('Private Live sessions never advertise control or annotation tools, even if control was requested', async () => {
  const { EventEmitter } = await import('node:events');
  const { startLive } = await import('../src/main/providers/live.js');
  const out = [];
  let socket;
  class Socket extends EventEmitter {
    static OPEN = 1;
    readyState = 1;
    constructor() {
      super();
      socket = this;
    }
    send(data) {
      out.push(JSON.parse(data));
    }
    terminate() {}
  }
  const session = startLive({
    Socket,
    apiKey: 'fixture',
    model: 'fixture',
    share: true,
    viewOnly: true,
    control: true,
    emit() {},
    useTool: assert.fail,
  });
  try {
    socket.emit('open');
    assert.equal(out[0].setup.tools, undefined);
    assert.match(JSON.stringify(out[0]), /view-only/i);
  } finally {
    session.stop();
  }
});
