'use strict';

// Read instantaneous amplitude only. Never attach a recorder, speech
// recognizer, network sender, audio destination or output device.
function microphoneCheck({ open, context, active, level, message }) {
  let current;
  function stop(reason) {
    const session = current;
    if (!session) return;
    current = null;
    clearInterval(session.tick);
    clearTimeout(session.deadline);
    session.stream?.getTracks().forEach((t) => t.stop());
    if (session.audio) void session.audio.close().catch(() => {});
    level(0, false);
    message(reason);
  }
  async function start() {
    if (current || !active()) return;
    const session = (current = {});
    message('Checking the microphone…');
    level(0, true);
    session.deadline = setTimeout(() => stop('Microphone unavailable. Check access and try again.'), 6500);
    session.tick = setInterval(() => {
      if (!active()) stop('Microphone check stopped.');
    }, 75);
    try {
      const stream = await open({ audio: true, video: false });
      if (current !== session || !active()) {
        stream.getTracks().forEach((t) => t.stop());
        if (current === session) stop('Microphone check stopped.');
        return;
      }
      session.stream = stream;
      const audio = (session.audio = context());
      const analyser = audio.createAnalyser();
      analyser.fftSize = 1024;
      audio.createMediaStreamSource(stream).connect(analyser);
      await audio.resume();
      if (current !== session) return;
      if (!active()) return stop('Microphone check stopped.');
      const samples = new Float32Array(analyser.fftSize);
      message('Speak now. Checking the input level for 3 seconds…');
      let peak = 0;
      clearInterval(session.tick);
      session.tick = setInterval(() => {
        if (current !== session) return;
        if (!active() || !stream.active) return stop('Microphone check stopped.');
        analyser.getFloatTimeDomainData(samples);
        let sum = 0;
        for (const sample of samples) sum += sample * sample;
        const rms = Math.sqrt(sum / samples.length);
        samples.fill(0);
        peak = Math.max(peak, rms);
        level(Math.min(1, rms * 10), true);
      }, 65);
      clearTimeout(session.deadline);
      session.deadline = setTimeout(
        () =>
          stop(
            peak >= 0.003
              ? 'Input detected. Microphone check finished.'
              : 'No clear input. Check your microphone and input level.',
          ),
        3000,
      );
    } catch {
      if (current === session) stop('Check microphone permission and your input device.');
    }
  }
  return {
    start,
    stop,
    get running() {
      return !!current;
    },
  };
}

if (typeof module !== 'undefined') module.exports = { microphoneCheck };
else {
  const mic = $('checkMicLevel'),
    button = $('checkOwnButton'),
    note = $('deviceResult'),
    meter = $('micLevel');
  const available = () =>
    !$('tools').hidden &&
    !$('settingsPanel').classList.contains('is-hidden') &&
    !document.hidden &&
    !speech.active &&
    !speech.enabled &&
    !live.active &&
    !micRecorder &&
    !job;
  const probe = microphoneCheck({
    open: (opts) => navigator.mediaDevices.getUserMedia(opts),
    context: () => new AudioContext(),
    active: available,
    level(value, on) {
      meter.value = value;
      meter.hidden = !on;
      button.disabled = on;
      mic.textContent = on ? 'Stop test' : 'Test microphone';
    },
    message(text) {
      note.textContent = text;
    },
  });
  mic.onclick = () => {
    if (probe.running) return probe.stop('Microphone check stopped.');
    if (!available()) {
      note.textContent = 'Pause Hey Astra and finish any voice session before testing.';
      return;
    }
    void probe.start();
  };
  button.onclick = async () => {
    if (feed.active || live.active) {
      note.textContent = 'Stop screen sharing and Live before testing.';
      return;
    }
    if (preferences.privateApp) {
      note.textContent = 'Turn off private app sharing to test desktop control.';
      return;
    }
    mic.disabled = button.disabled = true;
    note.textContent = 'Checking the Astra test button…';
    const ok = await api.checkOwnButton().catch(() => false);
    note.textContent = ok
      ? 'Verified one press on the Astra test button.'
      : 'Could not verify the press. Check Accessibility and retry.';
    mic.disabled = button.disabled = false;
  };
  window.addEventListener('pagehide', () => probe.stop('Microphone check stopped.'));
}
