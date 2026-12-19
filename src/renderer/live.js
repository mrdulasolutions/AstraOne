'use strict';

function createLive({ status, caption, changed }, bridge = window.glass) {
  let current;
  function silence(s) {
    for (const node of s.playing) node.stop();
    s.playing.clear();
    s.end = 0;
  }
  function stop(reason = '') {
    const s = current;
    if (!s) return;
    current = null;
    bridge.endLive();
    clearTimeout(s.startup);
    clearInterval(s.timer);
    silence(s);
    s.audio?.close();
    for (const track of s.tracks) track.stop();
    changed(false);
    status(reason || 'Live ended');
  }
  async function start(share, control, replaceId) {
    if (current) return;
    const s = (current = { tracks: [], playing: new Set(), end: 0, share });
    changed(true, share);
    status('Connecting to Gemini Live…');
    try {
      const r = await bridge.startLive(share, control, replaceId);
      if (s === current && !r.ok) stop(r.error);
    } catch (e) {
      if (s === current) stop(e.message);
    }
  }
  async function media(s) {
    async function attach(promise) {
      const stream = await promise;
      for (const track of stream.getTracks()) {
        if (s !== current) track.stop();
        else {
          s.tracks.push(track);
          track.onended = () => {
            if (s === current) stop();
          };
        }
      }
      if (s !== current) throw new Error('Stopped');
      return stream;
    }
    const mic = await attach(
      navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }),
    );
    const audio = (s.audio = new AudioContext({ sampleRate: 16000 }));
    await audio.audioWorklet.addModule('pcm.js');
    await audio.resume();
    if (s !== current) return;
    if (s.share) {
      armDeadline(s, () => s === current, stop);
      await streamDisplay(
        s,
        () => s === current,
        (data) => bridge.liveInput('video', data),
        stop,
        1000,
        bridge,
      );
      if (s !== current) return;
    }
    const recorder = new AudioWorkletNode(audio, 'astra-pcm');
    recorder.port.onmessage = (e) => {
      if (s === current) bridge.liveInput('audio', e.data);
    };
    audio.createMediaStreamSource(mic).connect(recorder).connect(audio.destination);
    status(
      s.viewOnly
        ? 'Gemini Live · Shared view only. Enable Screen Recording for desktop actions.'
        : s.share
          ? 'Gemini Live · Mic + selected display'
          : 'Gemini Live · Mic only',
    );
  }
  bridge.onLive((msg) => {
    const s = current;
    if (!s) return;
    if (msg.type === 'end') stop(msg.error);
    if (msg.type === 'ready')
      media(s).catch((e) => {
        if (s === current) stop('Media unavailable · ' + e.message);
      });
    if (msg.type === 'interrupt') silence(s);
    if (['input', 'output', 'turn', 'interrupt'].includes(msg.type)) caption(msg);
    if (msg.type !== 'audio' || !s.audio) return;
    const raw = Uint8Array.from(atob(msg.data), (c) => c.charCodeAt(0));
    const samples = new Int16Array(raw.buffer);
    const audio = s.audio;
    const buffer = audio.createBuffer(1, samples.length, 24000);
    buffer.copyToChannel(
      Float32Array.from(samples, (n) => n / 32768),
      0,
    );
    const node = audio.createBufferSource();
    node.buffer = buffer;
    node.connect(audio.destination);
    s.playing.add(node);
    node.onended = () => s.playing.delete(node);
    const at = Math.max(audio.currentTime, s.end);
    node.start(at);
    s.end = at + buffer.duration;
  });
  return {
    start,
    stop,
    get active() {
      return !!current;
    },
  };
}
