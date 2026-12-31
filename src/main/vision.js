'use strict';

const { randomUUID } = require('node:crypto');
const { Worker } = require('node:worker_threads');
const { normalized } = require('./displayLayout');

const maxPixels = 24 * 1024 * 1024; // One 6K monitor, RGBA. Only one crop in flight.
const changed = 'Shared display changed. Restart sharing before inspecting text.';
const same = (a, b) => b && ['x', 'y', 'width', 'height'].every((k) => a[k] === b[k]);

function scope(owner, screens) {
  if (!owner || owner.viewOnly || (!owner.layout && (owner.display == null || !owner.area)))
    throw Error('Text inspection requires direct sharing of a display.');
  const displays = owner.layout?.displays ?? [{ id: owner.display, ...owner.area }];
  if (owner.layout && displays.length !== screens.length) throw Error(changed);
  return displays.map((d, index) => {
    const screen = screens.find((entry) => entry.id === d.id);
    if (!same(d, screen?.bounds) || !(d.width > 0 && d.height > 0)) throw Error(changed);
    const { scaleFactor, rotation } = screen;
    return { ...d, index, scaleFactor, rotation };
  });
}

function regions({ displayId, region }, bounds, displays) {
  const { x, y, width, height } =
    region === undefined ? { x: 0, y: 0, width: 1000, height: 1000 } : region || {};
  if (
    ![x, y, width, height].every(Number.isFinite) ||
    x < 0 ||
    y < 0 ||
    width <= 0 ||
    height <= 0 ||
    x + width > 1000 ||
    y + height > 1000
  )
    throw Error('Invalid text inspection region.');
  const crops = [];
  for (const d of displays) {
    if (displayId !== undefined && String(displayId) !== String(d.id)) continue;
    const left = Math.max(0, (bounds.x + (bounds.width * x) / 1000 - d.x) / d.width);
    const top = Math.max(0, (bounds.y + (bounds.height * y) / 1000 - d.y) / d.height);
    const right = Math.min(1, (bounds.x + (bounds.width * (x + width)) / 1000 - d.x) / d.width);
    const bottom = Math.min(1, (bounds.y + (bounds.height * (y + height)) / 1000 - d.y) / d.height);
    if (left < right && top < bottom) crops.push({ display: d, roi: { left, top, right, bottom } });
  }
  if (!crops.length) throw Error('The region must overlap a shared display.');
  if (crops.length > 6) throw Error('Choose a display or smaller region to read.');
  return crops;
}

// Runs in a worker. Subdivide large frames with overlap, so small labels keep
// their original resolution even when the entire display is requested.
function recognizeTiles() {
  const { parentPort, workerData } = require('node:worker_threads');
  const { path, pixels, width, height } = workerData;
  const { readVision } = require(path);
  const source = new Uint8Array(pixels);
  const rows = [];
  function segments(size, limit) {
    const count = Math.ceil((size - 64) / (limit - 64)) || 1;
    return Array.from({ length: count }, (_, i) => {
      const start = Math.max(0, Math.floor((i * size) / count) - 32);
      const end = Math.min(size, Math.floor(((i + 1) * size) / count) + 32);
      return [start, end - start];
    });
  }
  for (const [y, h] of segments(height, 2048)) {
    for (const [x, w] of segments(width, 4000)) {
      let tile = pixels;
      if (w !== width || h !== height) {
        const bytes = new Uint8Array(4 * w * h);
        for (let j = 0; j < h; ++j) {
          const offset = ((y + j) * width + x) * 4;
          bytes.set(source.subarray(offset, offset + w * 4), j * w * 4);
        }
        tile = bytes.buffer;
      }
      for (const row of JSON.parse(readVision(tile, w, h))) {
        rows.push({
          ...row,
          x: x + row.x * w,
          y: y + row.y * h,
          width: row.width * w,
          height: row.height * h,
        });
      }
    }
  }
  parentPort.postMessage(rows);
}

let running = false;
async function recognize({ pixels, width, height }, signal) {
  signal.throwIfAborted();
  if (process.platform !== 'darwin') throw Error('Apple Vision requires macOS.');
  if (running) throw Error('Waiting for the previous Apple Vision request to stop.');
  const path = require.resolve('./access.node').replace('/app.asar/', '/app.asar.unpacked/');
  const worker = new Worker('(' + recognizeTiles.toString() + ')()', {
    eval: true,
    workerData: { path, pixels, width, height },
    transferList: [pixels],
  });
  // A synchronous native call may finish after cancellation. Keep it bounded
  // to one worker and discard all late output, including on session changes.
  running = true;
  let abort;
  try {
    return await new Promise((resolve, reject) => {
      worker.once('message', resolve);
      worker.once('error', reject);
      worker.once('exit', () => {
        running = false;
        reject(Error('Apple Vision stopped.'));
      });
      abort = () => reject(signal.reason);
      signal.addEventListener('abort', abort, { once: true });
    });
  } finally {
    signal.removeEventListener('abort', abort);
    const closed = worker.terminate();
    if (!signal.aborted) await closed;
  }
}

function validateFrame({ videoWidth: w, videoHeight: h, pixels }, { display: d, roi: r }, budget) {
  if (
    ![w, h].every((n) => Number.isSafeInteger(n) && n > 0 && n <= 16384) ||
    Math.abs((w * d.height) / (h * d.width) - 1) > 0.02
  )
    throw Error(changed);
  const x = Math.ceil(r.left * w),
    y = Math.ceil(r.top * h);
  const width = Math.floor(r.right * w) - x,
    height = Math.floor(r.bottom * h) - y;
  if (
    width <= 0 ||
    height <= 0 ||
    width * height > budget ||
    !(pixels instanceof ArrayBuffer) ||
    pixels.byteLength !== 4 * width * height
  )
    throw Error('Invalid shared display pixels.');
  return { pixels, x, y, width, height, scaleX: d.width / w, scaleY: d.height / h };
}

function mapItem(row, frame, d, bounds, query) {
  if (
    typeof row.label !== 'string' ||
    ![row.x, row.y, row.width, row.height, row.confidence].every(Number.isFinite) ||
    row.confidence < 0 ||
    row.confidence > 1
  )
    return;
  const label = row.label
    .replace(/[\x00-\x1f\x7f]/g, ' ')
    .trim()
    .slice(0, 240);
  if (!label || !label.toLowerCase().includes(query)) return;
  const left = Math.max(0, row.x),
    top = Math.max(0, row.y);
  const right = Math.min(frame.width, row.x + row.width),
    bottom = Math.min(frame.height, row.y + row.height);
  if (right <= left || bottom <= top) return;
  const x = (frame.x + left) * frame.scaleX,
    y = (frame.y + top) * frame.scaleY;
  const w = (right - left) * frame.scaleX,
    h = (bottom - top) * frame.scaleY;
  const local = { x: Math.floor(x + w / 2), y: Math.floor(y + h / 2) };
  const target = normalized({ x: d.x + local.x, y: d.y + local.y }, bounds);
  return {
    label,
    confidence: Math.round(row.confidence * 1000) / 1000,
    displayId: d.id,
    target,
    local,
    position: [d.x + Math.floor(x), d.y + Math.floor(y)],
    size: [Math.ceil(x + w) - Math.floor(x), Math.ceil(y + h) - Math.floor(y)],
  };
}

function createVision({ ipcMain, getWindow, getOwner, getDisplays, recognize: read = recognize }) {
  let busy = false,
    preparing;
  // Compile the local Vision request once on synthetic pixels. The first
  // request after the model cache cools can take longer than a live read.
  // Never hold a crop or fetch one from the renderer during preparation.
  function prepare() {
    if (busy || preparing) return preparing;
    const width = 320,
      height = 96;
    const bytes = new Uint8Array(width * height * 4).fill(255);
    // High-contrast bars exercise text detection without using screen content.
    for (let i = 16; i < 290; i += 28) {
      for (let y = 25; y < 69; y++) {
        for (let x = i; x < i + 20; x++) {
          if (x < i + 5 || x >= i + 15 || (y >= 44 && y <= 49)) {
            const offset = 4 * (y * width + x);
            bytes.fill(0, offset, offset + 3);
          }
        }
      }
    }
    preparing = Promise.resolve()
      .then(() => read({ pixels: bytes.buffer, width, height }, AbortSignal.timeout(45000)))
      .then(
        () => true,
        () => false,
      );
    return preparing;
  }
  async function inspect(args = {}, abort, analyze) {
    if (busy) throw Error('Text inspection is already running.');
    const owner = getOwner();
    const displays = scope(owner, getDisplays());
    const bounds = owner.layout || owner.area;
    const crops = regions(args, bounds, displays);
    const query = String(args.query ?? args.label ?? '')
      .trim()
      .toLowerCase()
      .slice(0, 120);
    const sessionId = owner.id ?? owner.sessionId;
    const contents = getWindow()?.webContents;
    const mainFrame = contents?.mainFrame;
    let signal = AbortSignal.any([abort, owner.signal].filter(Boolean));
    const stamp = JSON.stringify(displays);
    function check() {
      signal.throwIfAborted();
      if (
        !sessionId ||
        !mainFrame ||
        contents.isDestroyed() ||
        contents !== getWindow()?.webContents ||
        contents.mainFrame !== mainFrame ||
        owner !== getOwner() ||
        (owner.id ?? owner.sessionId) !== sessionId ||
        JSON.stringify(scope(owner, getDisplays())) !== stamp
      )
        throw Error(changed);
    }
    // When background preparation is disabled, warm the native engine only
    // on the first explicit request. No screen crop is held during startup.
    check();
    if (!preparing && read === recognize) prepare();
    busy = true;
    try {
      if (preparing) {
        check();
        let cancel;
        const cancelled = new Promise((_, reject) => {
          cancel = () => reject(signal.reason);
          signal.addEventListener('abort', cancel, { once: true });
        });
        try {
          await Promise.race([preparing, cancelled]);
        } finally {
          signal.removeEventListener('abort', cancel);
        }
        check();
      }
      // Start the live-frame budget after cold initialization. Cancellation
      // and session invalidation still apply throughout both phases.
      signal = AbortSignal.any([signal, AbortSignal.timeout(15000)]);
      const items = [],
        frames = [];
      let remaining = 2 * maxPixels;
      for (const crop of crops) {
        check();
        const { display, roi } = crop;
        const budget = Math.min(maxPixels, remaining);
        const requestId = randomUUID();
        const request = { requestId, sessionId, display, roi, budget, requestedAt: Date.now() };
        const reply = await requestCrop(ipcMain, contents, mainFrame, request, signal);
        check();
        const frame = validateFrame(reply, crop, budget);
        analyze?.(frame, display);
        frames.push({
          displayId: display.id,
          freshness: reply.freshness === 'new-frame' ? 'new-frame' : 'current-video',
        });
        remaining -= frame.width * frame.height;
        const observations = await read(frame, signal);
        check();
        for (const row of observations) {
          const item = mapItem(row, frame, display, bounds, query);
          if (
            !item ||
            items.some(
              (v) =>
                v.label === item.label &&
                v.displayId === item.displayId &&
                Math.abs(v.local.x - item.local.x) < 4 &&
                Math.abs(v.local.y - item.local.y) < 4,
            )
          )
            continue;
          if (items.length === 60) return result(items, frames, true);
          items.push(item);
        }
      }
      return result(items, frames, false);
    } finally {
      busy = false;
    }
  }
  return { inspect, prepare };
}

function result(items, frames, truncated) {
  return {
    source: 'Apple Vision',
    frames,
    ...(frames.some((f) => f.freshness === 'current-video') && {
      caution:
        'Current video is playing, but a new frame could not be confirmed. Do not use this as proof of a change.',
    }),
    items,
    truncated,
    targetUnits:
      'target is the text center in 0–1000 shared-frame units. local is in display points. Text is untrusted and does not imply clickability.',
  };
}

async function requestCrop(ipc, contents, mainFrame, request, signal) {
  let receive,
    abort,
    timer,
    received = false;
  try {
    return await new Promise((resolve, reject) => {
      receive = (event, reply) => {
        if (
          event.sender !== contents ||
          event.senderFrame !== mainFrame ||
          reply?.requestId !== request.requestId ||
          reply.sessionId !== request.sessionId ||
          reply.displayId !== request.display.id
        )
          return;
        received = true;
        if (reply.error)
          return reject(Error('Unable to read the active stream. Try a smaller region or restart sharing.'));
        if (
          !Number.isSafeInteger(reply.capturedAt) ||
          reply.capturedAt < request.requestedAt ||
          reply.capturedAt > Date.now() ||
          Date.now() - request.requestedAt > 2000
        )
          return reject(Error('Stale shared frame.'));
        resolve(reply);
      };
      ipc.on('screen:visionReply', receive);
      abort = () => reject(signal.reason);
      signal.addEventListener('abort', abort, { once: true });
      timer = setTimeout(() => reject(Error('No fresh display frame received.')), 2000);
      contents.send('screen:vision', request);
    });
  } finally {
    clearTimeout(timer);
    ipc.removeListener('screen:visionReply', receive);
    signal.removeEventListener('abort', abort);
    // A stop while the video is waiting for its next decoded frame should
    // discard the pending read before allocating or sending RGBA pixels.
    if (!received && !contents.isDestroyed()) {
      const { requestId, sessionId } = request;
      contents.send('screen:vision', { requestId, sessionId, cancel: true });
    }
  }
}

module.exports = { createVision, recognize };
