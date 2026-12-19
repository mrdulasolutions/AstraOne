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
    if (setup.picker && s.automatic)
      throw Error('Direct screen access is unavailable. Reopen AstraOne from Permissions.');
    s.viewOnly = setup.picker;
    if (setup.picker && s.startup) clearTimeout(s.startup); // Let the user choose at their own pace.
    s.layout = setup.layout;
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

async function streamDisplay(s, active, send, stop, interval, bridge) {
  const inputs = [];
  do {
    const input = await openTrack(s, active, stop, bridge);
    if (!input || !active()) return;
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
  let pending = false;
  async function frame() {
    if (!active() || pending || !usable()) return;
    pending = true;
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
      const limit = s.id ? 3 * 1024 * 1024 : 1024 * 1024;
      let blob;
      for (const quality of [0.8, 0.6, 0.4, 0.2]) {
        blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
        if (!active()) return;
        if (blob.size <= limit) break;
      }
      if (blob.size > limit) throw Error('Frame too large');
      const bytes = await blob.arrayBuffer();
      if (active() && usable()) {
        clearTimeout(s.startup);
        send(bytes);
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
        (bytes) => {
          bridge.screenFrame(s.id, bytes);
          if (!s.ready) {
            s.ready = true;
            changed(true);
          }
        },
        stop,
        250,
        bridge,
      );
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
