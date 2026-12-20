import test from 'node:test';
import assert from 'node:assert/strict';
import { selectDisplay, createDisplayAccess } from '../src/main/display.js';

test('Pick the primary display by ID even when it is listed second', async () => {
  const primary = { id: 'screen:2:0', display_id: '2' };
  const selected = await selectDisplay({
    primary: 2,
    permission: 'granted',
    picker: true,
    list: async (opts) => {
      assert.deepEqual(opts, { types: ['screen'], thumbnailSize: { width: 0, height: 0 } });
      return [{ display_id: '1' }, primary];
    },
  });
  assert.deepEqual(selected, { picker: false, video: primary });
});

test('Missing screen sources use the system picker or actionable setup guidance', async () => {
  for (const list of [
    async () => [],
    async () => [{ display_id: '3' }],
    async () => {
      throw Error('no permission');
    },
  ]) {
    const args = { primary: 2, permission: 'granted', list };
    assert.deepEqual(await selectDisplay({ ...args, picker: true }), { picker: true });
    assert.match((await selectDisplay({ ...args, picker: false })).error, /Screen Recording/);
  }
  let requested = false;
  const result = await selectDisplay({
    primary: 1,
    permission: 'denied',
    picker: true,
    list: async () => {
      requested = true;
      return [];
    },
  });
  assert.equal(requested, false);
  assert.equal(result.picker, true);
});

function harness() {
  const owner = {},
    frame = {},
    win = { isVisible: () => true, webContents: { mainFrame: frame } };
  let handler, options;
  const video = { id: 'screen:1:0', name: 'Display', display_id: '1' };
  const electron = {
    screen: { getPrimaryDisplay: () => ({ id: 1 }) },
    systemPreferences: { getMediaAccessStatus: () => 'granted' },
    desktopCapturer: { getSources: async () => [video] },
    session: {
      defaultSession: {
        setDisplayMediaRequestHandler: (fn, opts) => {
          handler = fn;
          options = opts;
        },
      },
    },
  };
  const access = createDisplayAccess({ electron, getOwner: () => owner, getWindow: () => win, picker: true });
  return {
    owner,
    access,
    video,
    frame,
    get handler() {
      return handler;
    },
    get picker() {
      return options.useSystemPicker;
    },
  };
}
test('Direct capture is single-use and restricted to the overlay with no audio', async () => {
  const h = harness();
  await h.access.prepare(h.owner);
  assert.equal(h.picker, false);
  const req = { frame: h.frame, videoRequested: true, audioRequested: false };
  const callback = h.handler;
  const grant = (request) => {
    let result;
    callback(request, (v) => {
      result = v;
    });
    return result;
  };
  assert.equal(grant({ ...req, frame: {} }), null);
  assert.equal(grant({ ...req, audioRequested: true }), null);
  assert.deepEqual(grant(req), { video: h.video });
  assert.equal(grant(req), null);
  assert.equal(h.access.complete(h.owner), true);
  assert.equal(h.owner.viewOnly, false);
  assert.equal(h.handler, null);
});
test('A native picker bypasses the handler and still completes for the requesting session only', async () => {
  const h = harness();
  await h.access.prepare(h.owner, true);
  assert.equal(h.picker, true);
  assert.equal(h.access.complete({}), false);
  assert.equal(h.access.complete(h.owner), true);
  assert.equal(h.owner.viewOnly, true);
  assert.equal(h.picker, false);
  assert.equal(h.access.complete(h.owner), false);
});
test('Cancelling while enumerating screens leaves no permission for late requests', async () => {
  const h = harness();
  const pending = h.access.prepare(h.owner);
  h.access.clear();
  assert.match((await pending).error, /ended/);
  assert.equal(h.handler, null);
  assert.equal(h.access.complete(h.owner), false);
});

test('Renderer retries Invalid capture constraints once with the native picker and cleans up on cancellation', async () => {
  const { readFileSync } = await import('node:fs');
  const { runInNewContext } = await import('node:vm');
  const attempts = [];
  let captureCalls = 0;
  const streamDisplay = runInNewContext(
    readFileSync(new URL('../src/renderer/screen.js', import.meta.url), 'utf8') + ';streamDisplay',
    {
      navigator: {
        mediaDevices: {
          async getDisplayMedia(options) {
            assert.equal(options.video, true);
            assert.equal(options.audio, false);
            captureCalls++;
            if (captureCalls === 1) throw new DOMException('Invalid capture constraints', 'AbortError');
            throw new DOMException('Cancelled', 'NotAllowedError');
          },
        },
      },
    },
  );
  const api = {
    prepareDisplay: async (id, retry) => {
      assert.equal(id, 'one');
      attempts.push(retry);
      return { picker: retry, canPick: true };
    },
  };
  const s = { id: 'one' };
  await assert.rejects(
    streamDisplay(
      s,
      () => true,
      () => assert.fail(),
      () => assert.fail(),
      250,
      api,
    ),
    /No display selected/,
  );
  assert.equal(captureCalls, 2);
  assert.deepEqual(attempts, [false, true]);
});

test('Multiple displays never infer a target from an unidentified source', async () => {
  const list = async () => [{ id: 'screen:1:0', display_id: '' }];
  const params = { primary: 29, list, permission: 'granted', single: false };
  assert.deepEqual(await selectDisplay({ ...params, picker: true }), { picker: true });
  assert.match((await selectDisplay({ ...params, picker: false })).error, /unavailable/);
});

import { displayLayout, containingDisplay } from '../src/main/displayLayout.js';
import { position } from '../src/main/tools/builtins/desktop.js';
test('All displays keeps negative origins and rejects unshared pixels and changed display sets', () => {
  const screens = [
    { id: 9, bounds: { x: -800, y: -150, width: 800, height: 600 } },
    { id: 7, bounds: { x: 0, y: 0, width: 1440, height: 900 } },
  ];
  const layout = displayLayout([7, 9], screens);
  assert.deepEqual(containingDisplay(layout, position({ x: 0, y: 0 }, layout)), screens[0].bounds);
  assert.deepEqual(position({ x: 1000, y: 1000 }, layout), { x: 1439, y: 899 });
  assert.throws(() => position({ x: 0, y: 1000 }, layout), /between monitors/);
  assert.throws(() => displayLayout([7, 9, 10], screens), /changed/);
  assert.throws(() => displayLayout([7, 8], screens), /changed/);
});
test('A direct test asks the OS for sources, never counts a picker as a grant', async () => {
  const h = harness();
  h.owner.testDirect = true;
  const setup = await h.access.prepare(h.owner);
  assert.equal(setup.canPick, false);
  assert.equal(h.picker, false);
  assert.equal(h.access.complete(h.owner), false);
});

test('Direct capture times out before a missing media track and releases a late stream', async () => {
  const { runInNewContext } = await import('node:vm');
  const { readFileSync } = await import('node:fs');
  let expire,
    release,
    stopped = false,
    reason;
  const stream = new Promise((resolve) => {
    release = resolve;
  });
  const create = runInNewContext(
    readFileSync(new URL('../src/renderer/screen.js', import.meta.url), 'utf8') + ';createScreenFeed',
    {
      crypto: { randomUUID: () => 'test' },
      navigator: { mediaDevices: { getDisplayMedia: () => stream } },
      setTimeout: (fn) => {
        expire = fn;
        return 1;
      },
      clearTimeout() {},
      clearInterval() {},
    },
  );
  const feed = create(
    (on, error) => {
      reason = error;
    },
    {
      startScreen: async () => true,
      prepareDisplay: async () => ({ picker: false }),
      onScreenEnded() {},
      stopScreen: (id) => assert.equal(id, 'test'),
      displayReady: assert.fail,
    },
  );
  const attempt = feed.start('mock', true);
  await new Promise((resolve) => setImmediate(resolve));
  expire();
  assert.equal(feed.active, false);
  assert.match(reason, /No video/);
  const track = {
    stop() {
      stopped = true;
    },
  };
  release({ getVideoTracks: () => [track], getTracks: () => [track] });
  await attempt;
  assert.equal(stopped, true);
});

import { inspectionTargets, layoutHint, normalized } from '../src/main/displayLayout.js';
test('Retina and ultrawide share logical points, including fractional targets on either side of a seam', () => {
  const retina = { id: 1, scaleFactor: 2, bounds: { x: 0, y: 0, width: 1728, height: 1117 } };
  for (const [x, y] of [
    [1728, 0],
    [-3440, -170],
    [-520, -1440],
  ]) {
    const ultra = { id: 2, scaleFactor: 1, bounds: { x, y, width: 3440, height: 1440 } };
    const layout = displayLayout([1, 2], [retina, ultra]);
    assert.match(layoutHint(layout), /full-frame/);
    for (const { bounds: b } of [retina, ultra]) {
      for (let dx = 0; dx < b.width; dx++) {
        const point = { x: b.x + dx, y: b.y + (dx % b.height) };
        assert.deepEqual(position(normalized(point, layout), layout), point);
      }
    }
    const controls = [119, 120].map((offset) => ({ position: [x + offset, y + 190], size: [1, 20] }));
    const mapped = inspectionTargets({ controls }, layout).controls;
    assert.equal(controls[0].target, undefined);
    assert.deepEqual(position(mapped[0].target, layout), { x: x + 119, y: y + 200 });
    assert.deepEqual(position(mapped[1].target, layout), { x: x + 120, y: y + 200 });
  }
  const gap = { position: [100, 1200], size: [80, 30] };
  const layout = displayLayout(
    [1, 2],
    [retina, { id: 2, bounds: { x: 1728, y: 0, width: 3440, height: 1440 } }],
  );
  assert.equal(inspectionTargets({ controls: [gap] }, layout).controls[0].target, undefined);
  assert.throws(() => position(normalized({ x: 140, y: 1215 }, layout), layout), /between monitors/);
});

test('The screen compositor draws a Retina track and a wider 1× track in logical proportions', async () => {
  const { runInNewContext } = await import('node:vm');
  const { readFileSync } = await import('node:fs');
  const draws = [];
  const layout = displayLayout(
    [1, 2],
    [
      { id: 1, bounds: { x: 0, y: 0, width: 1728, height: 1117 } },
      { id: 2, bounds: { x: 1728, y: 0, width: 3440, height: 1440 } },
    ],
  );
  const canvas = {
    getContext: () => ({
      fillRect() {},
      drawImage: (video, ...rect) => draws.push([video.videoWidth, ...rect]),
    }),
    toBlob: (done) => done({ size: 4, arrayBuffer: async () => new ArrayBuffer(4) }),
  };
  const tracks = [
    [3456, 2234],
    [3440, 1440],
  ].map(([width, height]) => ({
    width,
    height,
    readyState: 'live',
    applyConstraints: async () => {},
    stop() {},
  }));
  const streamDisplay = runInNewContext(
    readFileSync(new URL('../src/renderer/screen.js', import.meta.url), 'utf8') + ';streamDisplay',
    {
      navigator: {
        mediaDevices: {
          getDisplayMedia: async () => {
            const track = tracks.shift();
            return { getVideoTracks: () => [track] };
          },
        },
      },
      document: {
        createElement: (type) =>
          type === 'canvas'
            ? canvas
            : {
                readyState: 3,
                async play() {
                  const track = this.srcObject.getVideoTracks()[0];
                  this.videoWidth = track.width;
                  this.videoHeight = track.height;
                },
              },
      },
      setInterval() {},
      setTimeout() {},
      clearTimeout() {},
    },
  );
  const session = { sessionId: 'multi', tracks: [] };
  const bridge = {
    prepareDisplay: async (id) => {
      assert.equal(id, session.sessionId);
      return { layout, picker: false };
    },
    displayReady: async () => true,
  };
  const sent = Promise.withResolvers();
  await streamDisplay(session, () => true, sent.resolve, sent.reject, 1000, bridge);
  await sent.promise;
  const seam = Math.round((1728 * canvas.width) / 5168);
  assert.deepEqual(draws, [
    [3456, 0, 0, seam, Math.round((1117 * canvas.height) / 1440)],
    [3440, seam, 0, canvas.width - seam, canvas.height],
  ]);
});

test('A pinned monitor cannot fall back to another screen or the system picker', async () => {
  const owner = { display: 99 },
    win = { isVisible: () => true };
  const access = createDisplayAccess({
    getOwner: () => owner,
    getWindow: () => win,
    picker: true,
    electron: {
      session: {
        defaultSession: {
          setDisplayMediaRequestHandler: (handler, opts) => assert.equal(opts.useSystemPicker, false),
        },
      },
      screen: { getAllDisplays: () => [{ id: 1 }, { id: 99 }] },
      desktopCapturer: { getSources: async () => [{ display_id: '1' }] },
      systemPreferences: { getMediaAccessStatus: () => 'granted' },
    },
  });
  assert.match((await access.prepare(owner)).error, /unavailable/);
  assert.match(layoutHint({ x: -3440, y: 60, width: 3440, height: 1440 }), /Exactly one display/);
});
