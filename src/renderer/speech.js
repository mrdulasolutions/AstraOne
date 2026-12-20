'use strict';

// Only microphone PCM crosses this bridge. The utility process suppresses
// unrelated transcripts before they can reach the overlay or a chat provider.
function createSpeech({ changed, command, dictation, fail, idle, cancel }, bridge = window.glass) {
  let current,
    handsFree = false,
    shortName = false,
    stayAwake = false,
    guarded = false,
    phase = 'off',
    generation = 0;
  function display(value) {
    phase = value;
    changed(value, handsFree);
  }
  function input(type, data = {}) {
    if (current) bridge.speechInput(current.id, { type, ...data });
  }
  function stop() {
    const s = current;
    input('stop');
    current = null;
    handsFree = false;
    if (s) {
      s.stream?.getTracks().forEach((t) => t.stop());
      s.audio?.close();
    }
    display('off');
  }
  function error(reason) {
    stop();
    fail(reason);
  }
  function setMode(mode) {
    if (!current) return;
    if (mode !== current.mode) current.frames.length = 0;
    current.mode = mode;
    if (!current.ready) return;
    input('mode', { mode: guarded ? 'stopOnly' : mode, shortName, stayAwake, revision: ++current.revision });
    display(mode);
  }
  function standby() {
    if (current) current.released = false;
    if (handsFree) setMode('standby');
    else stop();
  }
  function start(mode, multilingual = false) {
    if (current) return setMode(mode);
    const id = ++generation;
    current = { id, mode, revision: 0, frames: [] };
    display('loading');
    bridge.speechStart(id, multilingual);
  }
  async function capture(s) {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    if (current !== s) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }
    s.stream = stream;
    for (const track of stream.getTracks())
      track.onended = () => {
        if (s === current) error('Microphone disconnected.');
      };
    const audio = (s.audio = new AudioContext({ sampleRate: 16000 }));
    await audio.audioWorklet.addModule('pcm.js');
    if (current !== s) return;
    await audio.resume();
    if (current !== s) return;
    s.capturing = true;
    if (!s.ready) display(s.mode === 'standby' ? 'loading' : s.mode);
    const recorder = new AudioWorkletNode(audio, 'astra-pcm');
    recorder.port.onmessage = (e) => {
      if (current !== s || s.released) return;
      if (s.ready) input('audio', { buffer: e.data });
      else if (s.frames.length < 160) s.frames.push(e.data);
    };
    audio.createMediaStreamSource(stream).connect(recorder).connect(audio.destination);
    finishSetup(s);
  }
  function finishSetup(s) {
    if (!s.capturing || !s.loaded || s.ready) return;
    s.ready = true;
    setMode(s.mode);
    for (const buffer of s.frames) input('audio', { buffer });
    s.frames.length = 0;
    if (s.released) input('flush');
  }
  function record(s) {
    if (!s.captureStarted) {
      s.captureStarted = true;
      capture(s).catch((e) => {
        if (current === s) error('Check microphone access. ' + e.message);
      });
    }
  }
  function flush() {
    if (!current || current.released) return;
    current.released = true;
    if (current.ready) input('flush');
  }
  bridge.onSpeech((event) => {
    const s = current;
    if (!s || s.id !== event.session) return;
    // The same worker serves wake, PTT and playback. Ignore the previous
    // mode's queued results, including an in-flight command as playback starts.
    if (event.type !== 'error' && event.revision !== undefined && event.revision !== s.revision) return;
    switch (event.type) {
      case 'progress':
        display(event.percent + '%');
        break;
      case 'loading':
        record(s);
        break;
      case 'ready':
        s.loaded = true;
        record(s);
        finishSetup(s);
        break;
      case 'error':
        error(event.error);
        break;
      case 'prepare':
        bridge.prepare?.();
        break;
      case 'hearing':
        display('conversation');
        break;
      case 'settled':
        display(s.mode);
        break;
      case 'wake':
        s.released = false;
        s.mode = 'conversation';
        display('conversation');
        break;
      case 'cancel':
        standby();
        cancel?.();
        break;
      case 'dictation':
        standby();
        dictation(event.text);
        break;
      case 'command':
        if (handsFree) {
          s.released = false;
          s.mode = 'conversation';
          display('conversation');
        } else stop();
        command(event.text, event.endpoint);
        break;
      case 'idle':
        standby();
        idle?.();
        break;
    }
  });
  return {
    stop,
    standby,
    get phase() {
      return phase;
    },
    get enabled() {
      return handsFree;
    },
    get active() {
      return !!current;
    },
    enable(on) {
      if (!on) return stop();
      handsFree = true;
      start('standby');
    },
    followUps(on) {
      stayAwake = !!on;
      if (current) setMode(current.mode);
    },
    phrase(short) {
      shortName = short;
      if (current) setMode(current.mode);
    },
    talk() {
      if (phase === 'once' || phase === 'dictate') flush();
      else if (phase === 'conversation') standby();
      else start('once');
    },
    release() {
      if (current?.mode !== 'once') return;
      if (current.capturing) flush();
      else standby();
    },
    dictate(multilingual) {
      if (phase === 'dictate') flush();
      else {
        if (multilingual && current) stop();
        start('dictate', multilingual);
      }
    },
    extend() {
      if (phase === 'conversation') input('extend');
    },
    // Allow a spoken stop but never feed an assistant's playback back as a new command.
    guard(on) {
      if (guarded === on) return;
      guarded = on;
      if (!current) return;
      current.frames.length = 0;
      if (!current.ready) return;
      setMode(current.mode);
    },
  };
}
