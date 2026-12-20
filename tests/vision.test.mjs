import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { EventEmitter } from 'node:events';
import { existsSync, readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { createVision, recognize } from '../src/main/vision.js';
import { createScreen } from '../src/main/screen.js';
import { displayLayout, position } from '../src/main/displayLayout.js';

const label = { label: 'Save As', x: 20, y: 30, width: 40, height: 20, confidence: 0.9987 };
function fixture() {
  const displays = [
    { id: 1, bounds: { x: -100, y: -10, width: 100, height: 100 }, scaleFactor: 2 },
    { id: 2, bounds: { x: 0, y: -10, width: 100, height: 100 }, scaleFactor: 1 },
  ];
  const owner = { sessionId: 'live', layout: displayLayout([1, 2], displays) };
  const ipcMain = new EventEmitter();
  const state = { owner, displays, ipcMain, requests: [], frames: [], read: () => [label] };
  const webContents = {
    mainFrame: {},
    isDestroyed: () => false,
    send(channel, req) {
      assert.equal(channel, 'screen:vision');
      state.requests.push(req);
      if (req.cancel) return;
      const { sessionId, requestId, display, roi } = req;
      const size = 100 * display.scaleFactor;
      const pixels = new ArrayBuffer(
        (Math.floor(roi.right * size) - Math.ceil(roi.left * size)) *
          (Math.floor(roi.bottom * size) - Math.ceil(roi.top * size)) *
          4,
      );
      const response = {
        sessionId,
        requestId,
        displayId: display.id,
        capturedAt: Date.now(),
        freshness: 'new-frame',
        videoWidth: size,
        videoHeight: size,
        pixels,
      };
      const event = { sender: webContents, senderFrame: webContents.mainFrame };
      const reply = (msg, from = event) => ipcMain.emit('screen:visionReply', from, msg);
      if (state.respond) state.respond(response, reply, event);
      else reply(response);
    },
  };
  const service = createVision({
    ipcMain,
    getWindow: () => ({ webContents }),
    getOwner: () => state.owner,
    getDisplays: () => displays,
    recognize: (frame, signal) => {
      state.frames.push(frame);
      return state.read(frame, signal);
    },
  });
  state.inspect = service.inspect;
  state.prepare = service.prepare;
  return state;
}

test('Vision maps native Retina ROI centers to display points and shared coordinates across negative origins', async () => {
  const f = fixture();
  f.read = () => [label, { ...label, label: 'Dismiss' }, label, { ...label, x: NaN }, { ...label, x: 110 }];
  const result = await f.inspect({ query: 'sAvE', region: { x: 125, y: 250, width: 250, height: 500 } });
  assert.equal(result.source, 'Apple Vision');
  assert.deepEqual(result.frames, [{ displayId: 1, freshness: 'new-frame' }]);
  assert.equal(result.caution, undefined);
  assert.equal(result.truncated, false);
  assert.equal(f.requests.length, 1);
  assert.equal(f.requests[0].display.id, 1);
  assert.deepEqual(f.requests[0].roi, { left: 0.25, top: 0.25, right: 0.75, bottom: 0.75 });
  assert.equal(f.frames[0].pixels.byteLength, 40000);
  assert.equal(result.items.length, 1);
  const [item] = result.items;
  assert.deepEqual(item.local, { x: 45, y: 45 });
  assert.deepEqual(item.position, [-65, 30]);
  assert.deepEqual(item.size, [20, 10]);
  assert.deepEqual(position(item.target, f.owner.layout), { x: -55, y: 35 });
  assert.equal(item.confidence, 0.999);
  assert.doesNotMatch(JSON.stringify(result), /pixels|requestId|Dismiss/);
});

test('Inspection reads only the chosen track or intersects the ROI with each shared monitor', async () => {
  const f = fixture();
  await f.inspect({ displayId: 2 });
  await f.inspect({ region: { x: 400, y: 0, width: 200, height: 1000 } });
  assert.deepEqual(
    f.requests.map(({ display }) => display.id),
    [2, 1, 2],
  );
  assert.deepEqual(
    f.frames.map(({ width, height }) => [width, height]),
    [
      [100, 100],
      [40, 200],
      [20, 100],
    ],
  );
  assert.equal(f.ipcMain.listenerCount('screen:visionReply'), 0);
});

test('Picker, changed topology, gaps and unshared displays never request pixels', async () => {
  const f = fixture();
  await assert.rejects(
    f.inspect({ displayId: 2, region: { x: 0, y: 0, width: 500, height: 1000 } }),
    /overlap/,
  );
  await assert.rejects(f.inspect({ displayId: 7 }), /overlap/);
  await assert.rejects(f.inspect({ region: { x: 10, y: 0, width: 1000, height: 1000 } }), /Invalid/);
  f.owner.viewOnly = true;
  await assert.rejects(f.inspect(), /direct/);
  f.owner = { id: 'feed', display: 1, area: { ...f.displays[0].bounds } };
  await assert.rejects(f.inspect({ displayId: 2 }), /overlap/);
  f.displays[0].bounds.x--;
  await assert.rejects(f.inspect(), /changed/);
  f.owner = null;
  await assert.rejects(f.inspect(), /direct/);
  assert.equal(f.requests.length, 0);
});

test('Each reply is bound to the main frame, session, display, request, time and exact dimensions', async () => {
  const f = fixture();
  f.respond = (msg, reply, event) => {
    const bad = { ...msg, pixels: new ArrayBuffer(1) };
    reply(bad, { ...event, senderFrame: {} });
    reply({ ...bad, requestId: 'stale' });
    reply({ ...bad, sessionId: 'stale' });
    reply({ ...bad, displayId: 2 });
    reply(msg);
  };
  await f.inspect({ displayId: 1 });
  f.respond = (msg, reply) => reply({ ...msg, capturedAt: 1 });
  await assert.rejects(f.inspect(), /Stale/);
  f.respond = (msg, reply) => reply({ ...msg, pixels: new ArrayBuffer(4) });
  await assert.rejects(f.inspect(), /pixels/);
  f.respond = (msg, reply) => reply({ ...msg, videoWidth: 1 });
  await assert.rejects(f.inspect(), /changed/);
  assert.equal(f.frames.length, 1);
});

test('Cancellation releases listeners, blocks concurrent reads and discards results after display changes', async () => {
  const f = fixture();
  const stop = new AbortController();
  f.respond = () => {};
  const pending = f.inspect({}, stop.signal);
  await assert.rejects(f.inspect(), /already/);
  stop.abort();
  await assert.rejects(pending, /abort/i);
  assert.equal(f.requests.at(-1).cancel, true);
  assert.equal(f.requests.at(-1).requestId, f.requests[0].requestId);
  assert.equal(f.ipcMain.listenerCount('screen:visionReply'), 0);
  f.respond = null;
  f.read = () => {
    f.displays[0].rotation = 90;
    return [label];
  };
  await assert.rejects(f.inspect(), /changed/);
  f.read = () => {
    f.owner = { ...f.owner };
    return [label];
  };
  await assert.rejects(f.inspect(), /changed/);
});

const source = readFileSync(new URL('../src/renderer/screen.js', import.meta.url), 'utf8');
test('Renderer crops directly from the selected native video, never from another track or a composite', async () => {
  const draws = [],
    replies = [];
  let request;
  const watch = runInNewContext(source + ';watchVision', {
    setTimeout,
    clearTimeout,
    document: {
      createElement: (type) => {
        assert.equal(type, 'canvas');
        return {
          getContext: () => ({
            drawImage: (...args) => draws.push(args),
            getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
          }),
        };
      },
    },
  });
  const f = fixture(),
    bridge = {
      onVision: (fn) => {
        request = fn;
        return () => {
          request = null;
        };
      },
      visionReply: (msg) => replies.push(msg),
    };
  const track = { enabled: true, readyState: 'live', muted: false };
  const video = {
    videoWidth: 7000,
    videoHeight: 7000,
    srcObject: { active: true, getVideoTracks: () => [track] },
  };
  const close = watch(f.owner, [{}, { video, track }], bridge, () => true);
  await f.inspect({ displayId: 2, region: { x: 625, y: 250, width: 250, height: 500 } });
  const [req] = f.requests;
  await request({ ...req, sessionId: 'stale' });
  const canceled = request({ ...req, requestId: 'cancelMe' });
  await request({ sessionId: req.sessionId, requestId: 'cancelMe', cancel: true });
  await canceled;
  assert.equal(replies.length, 0);
  await request(req);
  assert.deepEqual(draws, [[video, 1750, 1750, 3500, 3500, 0, 0, 3500, 3500]]);
  assert.equal(replies[0].pixels.byteLength, 3500 * 3500 * 4);
  await request({ ...req, budget: 1 });
  assert.equal(replies[0].freshness, 'current-video');
  assert.equal(replies[1].error, true);
  track.muted = true;
  await request(req);
  assert.equal(replies[2].error, true);
  assert.equal(draws.length, 1);

  // Electron can upgrade a playing preview to Retina after the request.
  track.muted = false;
  video.videoWidth = video.videoHeight = 100;
  video.requestVideoFrameCallback = (fn) => {
    video.videoWidth = video.videoHeight = 200;
    queueMicrotask(fn);
    return 1;
  };
  await request(req);
  assert.equal(replies[3].freshness, 'new-frame');
  assert.equal(replies[3].pixels.byteLength, 100 * 100 * 4);
  assert.deepEqual(draws[1], [video, 50, 50, 100, 100, 0, 0, 100, 100]);
  video.videoHeight = 100;
  await request(req);
  assert.equal(replies[4].error, true);
  assert.equal(draws.length, 2);
  close();
  watch({ ...f.owner, viewOnly: true }, [], bridge, () => true);
  assert.equal(request, null);
});

test('An unchanged playing track returns current pixels with a warning, never a claim that the action worked', async () => {
  const f = fixture();
  f.respond = (msg, reply) => reply({ ...msg, freshness: 'current-video' });
  const result = await f.inspect({ displayId: 2 });
  assert.deepEqual(result.frames, [{ displayId: 2, freshness: 'current-video' }]);
  assert.match(result.caution, /new frame could not be confirmed/);
  let scheduled,
    requests = 0,
    cancels = 0;
  const nextVideo = runInNewContext(source + ';nextVideo', {
    setTimeout: (fn) => {
      scheduled = fn;
    },
    clearTimeout() {},
  });
  const video = { requestVideoFrameCallback: () => 1, cancelVideoFrameCallback: () => cancels++ };
  const track = { requestFrame: () => requests++ };
  const waiting = nextVideo(video, track);
  scheduled();
  assert.equal(await waiting, false);
  assert.equal(requests, 1);
  assert.equal(cancels, 1);
  video.requestVideoFrameCallback = (callback) => queueMicrotask(callback);
  assert.equal(await nextVideo(video, track), true);
});

test('After-action reads ignore JPEGs already being encoded and ask the renderer for a fresh frame', async () => {
  let calls = 0;
  const feed = createScreen('feed', 'test', 1, () => calls++);
  const jpeg = (n) => Uint8Array.of(255, 216, n, 255, 217).buffer;
  const next = feed.next();
  feed.push(jpeg(1), Date.now() - 500);
  await Promise.resolve();
  feed.push(jpeg(2), Date.now());
  assert.equal(await next, Buffer.from(jpeg(2)).toString('base64'));
  assert.equal(calls, 1);
  feed.stop();
});

test('Static feed coalesces identical frames, refreshes on motion and keeps its heartbeat. Live stays at 1Hz.', async () => {
  let time = 1000,
    level = 0,
    tick,
    refresh;
  const sent = [];
  const renderer = runInNewContext(source + ';streamDisplay', {
    Date: { now: () => time },
    clearTimeout() {},
    setTimeout() {},
    setInterval: (fn) => {
      tick = fn;
    },
    navigator: {
      mediaDevices: {
        getDisplayMedia: async () => ({
          getVideoTracks: () => [{ readyState: 'live', applyConstraints: async () => {} }],
        }),
      },
    },
    document: {
      createElement: (type) =>
        type === 'video'
          ? { videoWidth: 100, videoHeight: 100, readyState: 3, play: async () => {} }
          : {
              getContext: () => ({
                drawImage() {},
                getImageData: () => ({ data: Uint8Array.of(level, 0, 0, 255) }),
              }),
              toBlob: (fn, mime, q) => fn({ size: 10, arrayBuffer: async () => q }),
            },
    },
  });
  async function start(session) {
    await renderer(
      { ...session, tracks: [] },
      () => true,
      (q) => sent.push(q),
      assert.fail,
      session.id ? 250 : 1000,
      {
        prepareDisplay: async () => ({ picker: false }),
        displayReady: async () => true,
        onScreenRefresh: (fn) => {
          refresh = fn;
        },
      },
    );
    await new Promise(setImmediate);
  }
  await start({ id: 'feed' });
  time += 250;
  await tick();
  time += 250;
  level = 24;
  await tick();
  time += 1000;
  await tick();
  time += 250;
  await refresh('feed');
  await new Promise(setImmediate);
  assert.deepEqual(sent, [0.8, 0.8, 0.9, 0.9]);
  sent.length = 0;
  await start({ sessionId: 'live' });
  time += 1000;
  await tick();
  assert.deepEqual(sent, [0.8, 0.9]);
});

// Generated bitmap, never a capture. Exercise the actual worker, native
// framework coordinates and RGBA byte order on macOS native builds.
test(
  'Apple Vision reads synthetic text in the upper part of an RGBA buffer',
  { skip: process.platform !== 'darwin' || !existsSync(new URL('../src/main/access.node', import.meta.url)) },
  async () => {
    // Pixel-art glyphs yielded different text across Vision versions. Use
    // the Mac text renderer and retain the same word and coordinate checks.
    const width = 640,
      height = 300;
    const fixture = fileURLToPath(new URL('./vision-fixture.swift', import.meta.url));
    const data = Uint8Array.from(execFileSync('/usr/bin/swift', [fixture], { timeout: 60000 }));
    assert.equal(data.byteLength, width * height * 4);
    const service = createVision({});
    assert.equal(await service.prepare(), true, 'Native warmup failed');
    const rows = await recognize({ pixels: data.buffer, width, height }, AbortSignal.timeout(15000));
    const match = rows.find((row) => row.label.toUpperCase().replaceAll(' ', '') === 'ASTRAONE');
    assert.ok(
      match && match.confidence > 0,
      'Unexpected Vision result on generated label: ' + JSON.stringify(rows),
    );
    assert.ok(match.y < height / 3 && match.x < width / 4);
    assert.equal(data.byteLength, 0, 'raw pixels transfer to the worker');
  },
);

test('Vision prepares once on generated pixels, then checks session validity before requesting a fresh crop', async () => {
  const ipcMain = new EventEmitter();
  let finish;
  const owner = { id: 'test', display: 7, area: { x: 0, y: 0, width: 100, height: 100 } };
  const inputs = [],
    requests = [];
  const webContents = { mainFrame: {}, isDestroyed: () => false, send: (channel) => requests.push(channel) };
  const service = createVision({
    ipcMain,
    getWindow: () => ({ webContents }),
    getOwner: () => owner,
    getDisplays: () => [{ id: 7, bounds: owner.area }],
    recognize(frame) {
      inputs.push(frame);
      return new Promise((resolve) => {
        finish = resolve;
      });
    },
  });
  const first = service.prepare();
  assert.equal(first, service.prepare());
  await Promise.resolve();
  assert.equal(inputs.length, 1);
  assert.equal(inputs[0].pixels.byteLength, 320 * 96 * 4);
  const abort = new AbortController();
  const read = service.inspect({}, abort.signal);
  abort.abort();
  await assert.rejects(read, { name: 'AbortError' });
  assert.deepEqual(requests, []);
  const second = service.inspect({});
  owner.viewOnly = true;
  finish([]);
  assert.equal(await first, true);
  await assert.rejects(second, /direct|changed/);
  assert.deepEqual(requests, []);
});

test('The live OCR deadline starts only after synthetic initialization and before any frame request', async (t) => {
  const f = fixture();
  const deadlines = [];
  const original = AbortSignal.timeout.bind(AbortSignal);
  t.mock.method(AbortSignal, 'timeout', (ms) => {
    deadlines.push([ms, f.requests.length]);
    return original(ms);
  });
  let finish;
  f.read = () =>
    new Promise((resolve) => {
      finish = resolve;
    });
  const ready = f.prepare();
  const read = f.inspect({ displayId: 1 });
  await Promise.resolve();
  assert.deepEqual(deadlines, [[45000, 0]]);
  assert.equal(f.requests.length, 0);
  f.read = () => [label];
  finish([]);
  assert.equal(await ready, true);
  assert.equal((await read).items.length, 1);
  assert.deepEqual(deadlines, [
    [45000, 0],
    [15000, 0],
  ]);
});
