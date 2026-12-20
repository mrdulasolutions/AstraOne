'use strict';

const { join } = require('node:path');
const { OfflineRecognizer, OnlineRecognizer, Vad } = require('sherpa-onnx-node');

function recognizer(dir, onSpeech, unified = false, partial = () => {}) {
  const Constructor = unified ? OnlineRecognizer : OfflineRecognizer;
  const model = new Constructor({
    enableEndpoint: false,
    featConfig: { sampleRate: 16000, featureDim: 128 },
    modelConfig: {
      transducer: {
        encoder: join(dir, 'encoder.int8.onnx'),
        decoder: join(dir, 'decoder.int8.onnx'),
        joiner: join(dir, 'joiner.int8.onnx'),
      },
      tokens: join(dir, 'tokens.txt'),
      modelType: unified ? 'nemo_parakeet_unified_streaming' : 'nemo_transducer',
      numThreads: 3,
      provider: 'cpu',
      debug: 0,
    },
    decodingMethod: 'greedy_search',
  });
  const vad = new Vad(
    {
      sileroVad: {
        model: join(dir, 'silero.onnx'),
        threshold: 0.45,
        windowSize: 512,
        minSpeechDuration: 0.14,
        // Streaming can wait longer when a partial is still open-ended.
        // The offline model is used for multilingual dictation.
        minSilenceDuration: unified ? 0.24 : 0.82,
        maxSpeechDuration: 18,
      },
      provider: 'cpu',
      sampleRate: 16000,
      numThreads: 1,
      debug: 0,
    },
    30,
  );
  if (unified) return streaming(model, vad, onSpeech, partial);
  function decode(audio) {
    const stream = model.createStream();
    let peak = 0;
    for (const x of audio) peak = Math.max(peak, Math.abs(x));
    const samples = new Float32Array(audio.length + 4800);
    const gain = Math.min(10, 0.8 / Math.max(0.001, peak));
    for (let i = 0; i < audio.length; i++) samples[i + 1600] = audio[i] * gain;
    stream.acceptWaveform({ samples, sampleRate: 16000 });
    model.decode(stream);
    return model.getResult(stream).text.trim();
  }
  function collect() {
    while (!vad.isEmpty()) {
      const segment = vad.front(false);
      vad.pop();
      const endpoint = Date.now();
      const text = decode(segment.samples);
      if (text) onSpeech(text, endpoint);
    }
  }
  return {
    get busy() {
      return vad.isDetected();
    },
    audio(samples) {
      vad.acceptWaveform(samples);
      collect();
    },
    flush() {
      vad.flush();
      collect();
    },
    reset() {
      vad.reset();
    },
  };
}

// Keep 512 ms of pre-roll so VAD can gate the larger network without
// clipping the start of a wake phrase. Never dispatch a partial command.
function streaming(model, vad, onSpeech, partial) {
  let stream,
    pre = [],
    quietSamples = null,
    holdMs = 256,
    last = '';
  function decode(final = false) {
    let changed = false;
    while (model.isReady(stream)) {
      model.decode(stream);
      changed = true;
    }
    if (changed) {
      const text = model.getResult(stream).text.trim();
      if (!final && text !== last) holdMs = partial(text)?.holdMs ?? 256;
      last = text;
    }
  }
  function finish(flushed = false) {
    if (!stream) return;
    const endpoint = Date.now() - (flushed ? 0 : Math.round((quietSamples || 0) / 16));
    stream.inputFinished();
    decode(true);
    const text = last;
    stream = null;
    quietSamples = null;
    holdMs = 256;
    last = '';
    onSpeech(text, endpoint);
  }
  function audio(samples) {
    vad.acceptWaveform(samples);
    if (!stream) {
      pre.push(samples);
      if (pre.length > 8) pre.shift();
      if (vad.isDetected()) {
        stream = model.createStream();
        for (const chunk of pre) stream.acceptWaveform({ samples: chunk, sampleRate: 16000 });
        pre = [];
      }
    } else stream.acceptWaveform({ samples, sampleRate: 16000 });
    if (stream) decode();
    // Count actual microphone samples, not wall-clock time. This also works
    // when replaying buffered audio while the model is warming up.
    if (quietSamples !== null) quietSamples += samples.length;
    while (!vad.isEmpty()) {
      vad.pop();
      if (stream) quietSamples = 0;
    }
    if (vad.isDetected()) quietSamples = null;
    if (quietSamples !== null && quietSamples >= holdMs * 16) finish();
  }
  return {
    get busy() {
      return !!stream;
    },
    audio,
    flush() {
      // A push-to-talk release is an explicit boundary. Pad the recognizer
      // directly so the user's last word decodes without waiting for VAD.
      if (stream) stream.acceptWaveform({ samples: new Float32Array(10240), sampleRate: 16000 });
      finish(true);
      pre = [];
      vad.reset();
    },
    reset() {
      stream = null;
      quietSamples = null;
      holdMs = 256;
      last = '';
      pre = [];
      vad.reset();
    },
  };
}

module.exports = { recognizer };
