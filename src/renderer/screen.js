'use strict';

// Both Gemini Live and turn-based providers use the same continuous display track.
// Never queue work behind a slow encoder. Discard pending output on stop.
function armDeadline(s, active, stop, ms = 15000) {
  clearTimeout(s.startup);
  s.startup = setTimeout(() => {
    if (active())
      stop(
        'No video arrived. Check Screen Recording, then try sharing again. If already enabled, restart AstraOne.',
      );
  }, ms);
}
async function openTrack(s, active, stop, bridge) {
  const id = s.id ?? s.sessionId;
  let stream;
  for (const retry of [false, true]) {
    const setup = await bridge.prepareDisplay(id, retry);
    if (!active()) return;
    if (setup.error) throw Error(setup.error);
    if (setup.private) {
      // Main owns the filtered stream. This renderer never opens a display
      // track, sees app pixels or sends an OCR crop for private sessions.
      s.viewOnly = true;
      if (!(await bridge.displayReady(id))) throw Error('Private sharing stopped.');
      return { private: true };
    }
    if (setup.picker && s.automatic)
      throw Error('Direct screen access is unavailable. Reopen AstraOne from Permissions.');
    s.viewOnly = setup.picker;
    if (setup.picker && s.startup) clearTimeout(s.startup); // Let the user choose at their own pace.
    s.layout = setup.layout;
    s.display = setup.display;
    s.area = setup.area;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      break;
    } catch (e) {
      if (!active()) return;
      if (
        !retry &&
        setup.canPick &&
        !setup.picker &&
        ['AbortError', 'NotReadableError', 'OverconstrainedError'].includes(e.name)
      )
        continue;
      if (setup.picker) throw Error('No display selected. Retry or allow Screen Recording in Permissions.');
      throw Error('Check Screen Recording in Permissions, then reopen AstraOne.');
    }
  }
  const [track] = stream.getVideoTracks();
  if (!active() || !track) {
    for (const t of stream.getTracks()) t.stop();
    if (!track) throw Error('No display available');
    return;
  }
  armDeadline(s, active, stop);
  s.tracks.push(track);
  track.onended = () => {
    if (active()) stop('Screen sharing ended');
  };
  if (!(await bridge.displayReady(id))) {
    if (active()) stop('Screen session ended. Try sharing again.');
    return;
  }
  if (!active()) return;
  // The encoder timer limits output even if the source cannot change rate.
  track.applyConstraints({ frameRate: { ideal: 4 } }).catch(() => {});
  const video = document.createElement('video');
  video.muted = true;
  video.srcObject = stream;
  await video.play();
  return { video, track };
}

// Static displays may emit no video callbacks until something changes.
function nextVideo(video, track) {
  track.requestFrame?.();
  if (!video.requestVideoFrameCallback) return Promise.resolve(false);
  return new Promise((resolve) => {
    const token = video.requestVideoFrameCallback(() => {
      clearTimeout(timer);
      resolve(true);
    });
    const timer = setTimeout(() => {
      video.cancelVideoFrameCallback(token);
      resolve(false);
    }, 650);
  });
}

function watchVision(s, inputs, bridge, ready) {
  if (s.viewOnly || !bridge.onVision || (!s.layout && (s.display == null || !s.area))) return;
  const displays = s.layout?.displays || [{ id: s.display, ...s.area }];
  let pending;
  return bridge.onVision(async ({ requestId, sessionId, display, roi, budget, requestedAt, cancel }) => {
    if (sessionId !== (s.id ?? s.sessionId)) return;
    if (cancel) {
      if (pending === requestId) pending = null;
      return;
    }
    if (!ready()) return;
    pending = requestId;
    const answer = { requestId, sessionId, displayId: display.id };
    try {
      const d = displays[display.index];
      if (!d || !['id', 'x', 'y', 'width', 'height'].every((k) => d[k] === display[k])) throw Error();
      const { video, track } = inputs[display.index];
      const initialWidth = video.videoWidth,
        initialHeight = video.videoHeight,
        stream = video.srcObject;
      const arrived = await nextVideo(video, track);
      if (pending !== requestId || !ready()) return;
      // Chromium can raise a monitor from preview to Retina resolution
      // after playback starts. Pin its source and aspect, then crop against
      // this decoded frame's actual dimensions without scaling the pixels.
      const w = video.videoWidth,
        h = video.videoHeight;
      if (
        video.paused ||
        video.seeking ||
        video.ended ||
        video.error ||
        !stream?.active ||
        video.srcObject !== stream ||
        !track.enabled ||
        track.readyState !== 'live' ||
        track.muted ||
        !stream.getVideoTracks().includes(track) ||
        ((!arrived || Math.abs((w * initialHeight) / (h * initialWidth) - 1) > 0.02) &&
          (initialWidth !== w || initialHeight !== h)) ||
        Date.now() - requestedAt > 1550
      )
        throw Error();
      // Reading a stationary track cannot prove the display changed. Tell
      // the caller so these labels aren't treated as evidence of completion.
      const capturedAt = Date.now();
      answer.freshness = arrived ? 'new-frame' : 'current-video';
      const x = Math.ceil(roi.left * w),
        y = Math.ceil(roi.top * h);
      const width = Math.floor(roi.right * w) - x,
        height = Math.floor(roi.bottom * h) - y;
      if (
        ![x, y, width, height].every(Number.isSafeInteger) ||
        x < 0 ||
        y < 0 ||
        width <= 0 ||
        height <= 0 ||
        x + width > w ||
        y + height > h ||
        width * height > Math.min(24 * 1024 * 1024, budget)
      )
        throw Error();
      // Read this display's original video pixels, never the composite JPEG.
      const crop = document.createElement('canvas');
      crop.width = width;
      crop.height = height;
      const ctx = crop.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(video, x, y, width, height, 0, 0, width, height);
      const pixels = ctx.getImageData(0, 0, width, height).data.buffer;
      crop.width = 0;
      if (ready()) bridge.visionReply({ ...answer, capturedAt, videoWidth: w, videoHeight: h, pixels });
    } catch {
      if (pending === requestId && ready()) bridge.visionReply({ ...answer, error: true });
    } finally {
      if (pending === requestId) pending = null;
    }
  });
}

// Only the tiny previous sample is retained. An unchanged sample is a hint
// for compression and cadence, never a replacement for a requested frame.
function motionProbe() {
  let previous, ctx;
  return (canvas) => {
    if (!ctx) {
      const small = document.createElement('canvas');
      small.width = 96;
      small.height = 54;
      ctx = small.getContext('2d', { willReadFrequently: true });
    }
    ctx.drawImage(canvas, 0, 0, 96, 54);
    const sample = ctx.getImageData(0, 0, 96, 54).data;
    const before = previous;
    previous = sample;
    if (!before) return true;
    for (let i = 0; i < sample.length; i += 4) {
      if (
        Math.abs(sample[i] - before[i]) +
          Math.abs(sample[i + 1] - before[i + 1]) +
          Math.abs(sample[i + 2] - before[i + 2]) >
        18
      )
        return true;
    }
    return false;
  };
}

async function streamDisplay(s, active, send, stop, interval, bridge) {
  const inputs = [];
  do {
    const input = await openTrack(s, active, stop, bridge);
    if (!input || !active()) return;
    if (input.private) {
      clearTimeout(s.startup);
      s.hasVideo = true;
      return;
    }
    inputs.push(input);
  } while (inputs.length < (s.layout?.displays.length || 1));
  const layout = s.layout;
  const usable = () =>
    inputs.every(
      ({ track, video }) =>
        track.readyState === 'live' && !track.muted && video.readyState >= 2 && video.videoWidth,
    );
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  const removeVision = watchVision(s, inputs, bridge, () => active() && usable());
  const changed = ctx.getImageData ? motionProbe() : () => true;
  let pending = false,
    refreshing = false,
    force = false,
    lastSent = 0;
  const removeRefresh =
    s.id &&
    bridge.onScreenRefresh?.(async (id) => {
      if (!active() || id !== s.id || refreshing) return;
      refreshing = true;
      try {
        const arrived = await Promise.all(inputs.map(({ video, track }) => nextVideo(video, track)));
        force = arrived.every(Boolean) || inputs.every(({ video }) => !video.requestVideoFrameCallback);
      } finally {
        refreshing = false;
      }
      if (force) void frame();
    });
  s.disposeStream = () => {
    removeVision?.();
    if (removeRefresh) removeRefresh();
  };
  async function frame() {
    if (!active() || refreshing || pending || !usable()) return;
    pending = true;
    const capturedAt = Date.now();
    try {
      const { video } = inputs[0];
      const w = layout?.width || video.videoWidth,
        h = layout?.height || video.videoHeight;
      const scale = Math.min(1, (layout ? 2560 : 1440) / Math.max(w, h), Math.sqrt(3000000 / (w * h)));
      const width = Math.max(1, Math.round(w * scale)),
        height = Math.max(1, Math.round(h * scale));
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      if (layout) {
        ctx.fillStyle = '#000';
        ctx.fillRect(0, 0, width, height);
        const px = (x) => Math.round(((x - layout.x) * width) / w);
        const py = (y) => Math.round(((y - layout.y) * height) / h);
        layout.displays.forEach((d, i) => {
          ctx.drawImage(
            inputs[i].video,
            px(d.x),
            py(d.y),
            px(d.x + d.width) - px(d.x),
            py(d.y + d.height) - py(d.y),
          );
        });
      } else ctx.drawImage(video, 0, 0, width, height);
      const motion = changed(canvas);
      if (s.id && !force && !motion && capturedAt - lastSent < 1000) return;
      force = false;
      const limit = s.id ? 3 * 1024 * 1024 : 1024 * 1024;
      let blob;
      for (const quality of [motion ? 0.8 : 0.9, 0.6, 0.4, 0.2]) {
        blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
        if (!active()) return;
        if (blob.size <= limit) break;
      }
      if (blob.size > limit) throw Error('Frame too large');
      const bytes = await blob.arrayBuffer();
      if (active() && usable()) {
        clearTimeout(s.startup);
        lastSent = capturedAt;
        send(bytes, capturedAt);
      }
    } catch {
      if (active()) stop('Screen stream interrupted');
    } finally {
      pending = false;
    }
  }
  s.timer = setInterval(frame, interval);
  void frame();
}

function createScreenFeed(changed, bridge = window.glass) {
  let current;
  function stop(reason = '') {
    const s = current;
    if (!s) return;
    current = null;
    clearTimeout(s.startup);
    clearInterval(s.timer);
    s.disposeStream?.();
    for (const track of s.tracks) track.stop();
    bridge.stopScreen(s.id);
    changed(false, reason);
  }
  bridge.onScreenEnded((id) => {
    if (current?.id === id) stop('Screen sharing ended');
  });
  async function start(provider, automatic = false, test = false) {
    if (current) return;
    const s = (current = { id: crypto.randomUUID(), tracks: [], ready: false, automatic });
    changed(true);
    try {
      armDeadline(s, () => current === s, stop);
      const ok = await bridge.startScreen(s.id, provider, test);
      if (current !== s) return;
      if (!ok) throw Error('Finish your current task first.');
      await streamDisplay(
        s,
        () => current === s,
        (bytes, capturedAt) => {
          bridge.screenFrame(s.id, bytes, capturedAt);
          if (!s.ready) {
            s.ready = true;
            changed(true);
          }
        },
        stop,
        250,
        bridge,
      );
      if (current === s && s.hasVideo) {
        s.ready = true;
        changed(true);
      }
    } catch (e) {
      if (current === s) stop('Could not share the display. ' + e.message);
    }
  }
  return {
    start,
    stop,
    get active() {
      return !!current;
    },
    get viewOnly() {
      return !!current?.viewOnly;
    },
    get ready() {
      return !!current?.ready;
    },
    get id() {
      return current?.id;
    },
  };
}
