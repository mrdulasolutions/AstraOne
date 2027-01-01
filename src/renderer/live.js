'use strict';

function createLive({ status, caption, changed }, bridge = window.glass) {
  let current;
  function phase(s, value) {
    if (s !== current) return;
    s.phase = value;
    changed(true, s.share, value, !!s.viewOnly);
  }
  function silence(s) {
    for (const node of s.playing) {
      node.onended = null;
      node.stop();
      node.disconnect();
    }
    s.playing.clear();
    s.end = 0;
  }
  function stop(reason = '') {
    const s = current;
    if (!s) return;
    current = null;
    bridge.endLive(s.sessionId);
    clearTimeout(s.startup);
    clearTimeout(s.audioDeadline);
    clearInterval(s.timer);
    s.disposeStream?.();
    silence(s);
    s.audio?.close();
    for (const track of s.tracks) track.stop();
    changed(false);
    status(reason || 'Live ended', !!reason);
  }
  async function start(share, control, replaceId) {
    if (current) return;
    const s = (current = { sessionId: crypto.randomUUID(), tracks: [], playing: new Set(), end: 0, share });
    phase(s, 'connecting');
    status('');
    try {
      const r = await bridge.startLive(share, control, replaceId, s.sessionId);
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
    phase(s, 'microphone');
    s.audioDeadline = setTimeout(() => {
      if (s === current) stop('Microphone startup timed out. Check Microphone in Permissions.');
    }, 30000);
    const mic = await attach(
      navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }),
    );
    const audio = (s.audio = new AudioContext({ sampleRate: 16000 }));
    await audio.audioWorklet.addModule('pcm.js');
    if (s !== current) return;
    await audio.resume();
    if (s !== current) return;
    clearTimeout(s.audioDeadline);
    if (s.share) {
      phase(s, 'display');
      armDeadline(s, () => s === current, stop);
      await streamDisplay(
        s,
        () => s === current,
        (data, capturedAt) => {
          bridge.liveInput('video', data, s.sessionId, capturedAt);
          s.hasVideo = true;
          ready();
        },
        stop,
        1000,
        bridge,
      );
      if (s !== current) return;
    }
    function ready() {
      if (s !== current || s.phase === 'ready' || !s.hasAudio || (s.share && !s.hasVideo)) return;
      clearTimeout(s.audioDeadline);
      phase(s, 'ready');
      status('');
    }
    const recorder = new AudioWorkletNode(audio, 'astra-pcm');
    s.audioDeadline = setTimeout(() => {
      if (s === current && !s.hasAudio)
        stop('Gemini Live received no microphone audio. Check your input device.');
    }, 10000);
    recorder.port.onmessage = (e) => {
      if (s !== current) return;
      bridge.liveInput('audio', e.data, s.sessionId);
      if (!s.hasAudio) {
        s.hasAudio = true;
        ready();
      }
    };
    audio.createMediaStreamSource(mic).connect(recorder).connect(audio.destination);
  }
  bridge.onLive((msg) => {
    const s = current;
    if (!s || msg.sessionId !== s.sessionId) return;
    if (msg.type === 'end') return stop(msg.error);
    if (msg.type === 'appResult') {
      caption({type:'output', text:msg.text});
      caption({type:'turn'});
      return;
    }
    if (msg.type === 'ready' && s.phase === 'connecting')
      media(s).catch((e) => {
        if (s === current) stop('Media unavailable · ' + e.message);
      });
    if (msg.type === 'interrupt' || (msg.type === 'input' && msg.text?.trim())) silence(s);
    if (['input', 'output', 'turn', 'interrupt'].includes(msg.type)) caption(msg);
    if (msg.type !== 'audio' || !s.audio) return;
    let raw;
    try {
      raw = Uint8Array.from(atob(msg.data), (c) => c.charCodeAt(0));
    } catch {
      return;
    }
    if (!raw.length || raw.byteLength % 2) return;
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
    get ready() {
      return current?.phase === 'ready';
    },
    get canSwitchDisplay() {
      return current?.phase === 'ready' && current.hasVideo && !current.viewOnly;
    },
    get viewOnly() {
      return !!current?.viewOnly;
    },
    get sharing() {
      return !!current?.hasVideo;
    },
    get hasAudio() {
      return !!current?.hasAudio;
    },
    send(text) {
      if (current?.phase !== 'ready' || !text?.trim()) return false;
      silence(current);
      bridge.liveInput('text', text, current.sessionId);
      return true;
    },
    get active() {
      return !!current;
    },
  };
}
