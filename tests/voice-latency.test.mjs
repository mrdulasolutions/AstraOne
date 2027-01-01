import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { intent } from '../src/main/speech/intent.js';
import { prepareIntent } from '../src/main/speech/endpoint.js';

test('Partial recognition only prepares timing and a wake indicator', () => {
  const timing = (text, mode = 'once') => prepareIntent(text, mode, false).holdMs;
  assert.deepEqual(prepareIntent('Open Safari', 'standby', false), { holdMs: 256 });
  assert.deepEqual(prepareIntent('Hey Astra, open Safari', 'standby', false), { holdMs: 64, hearing: true });
  assert.equal(timing('Hey Astra, open the Legacy Lane app.', 'standby'), timing('Open Safari'));
  assert.deepEqual(prepareIntent('Hey Astra, type my secret', 'standby', false), {
    holdMs: 512,
    hearing: true,
  });
  assert.ok(timing('Astra, stop') < timing('Open Safari'));
  assert.ok(timing('Open a new tab in Aside') < timing('Summarize this'));
  assert.ok(timing('Open a new tab in') > timing('Open a new tab in Aside'));
  assert.ok(timing('Close the current tab in Aside') > timing('Open Safari'));
  assert.ok(timing('Open Safari', 'dictate') > timing('Summarize this'));
});

test('Local cancellation requires a complete command and honors the microphone mode', () => {
  for (const text of ['Cancel', 'Never mind!', 'Stop.']) {
    for (const mode of ['once', 'conversation']) assert.deepEqual(intent(text, mode), { type: 'cancel' });
    for (const mode of ['standby', 'stopOnly']) assert.equal(intent(text, mode), null);
    assert.deepEqual(intent(text, 'dictate'), { type: 'dictation', text });
  }
  assert.equal(intent('Astra cancel', 'standby', false), null);
  assert.deepEqual(intent('Astra cancel', 'standby', true), { type: 'cancel' });
  assert.deepEqual(intent('Hey Astra, cancel.', 'stopOnly'), { type: 'cancel' });
  assert.deepEqual(intent('Astra stop', 'stopOnly'), { type: 'stop' });
  for (const text of ['Cancel my subscription.', 'Stop by the store.']) {
    assert.deepEqual(intent(text, 'once'), { type: 'command', text });
  }
});

// Opt in with ASTRA_SYNTHETIC_SPEECH=1 on a Mac with the unified model
// already installed. Measure PCM endpoint delay independently of CPU speed.
test(
  'Local Parakeet finalizes short commands early and preserves pauses in dictation',
  {
    skip: process.env.ASTRA_SYNTHETIC_SPEECH !== '1' || process.platform !== 'darwin',
  },
  async (t) => {
    const dir = path.join(os.homedir(), 'Library/Application Support/AstraOne/models/parakeet-unified');
    const require = createRequire(import.meta.url);
    const { plan } = require('../src/shared/commands.js');
    const { unifiedFiles, valid } = require('../src/main/speech/models.js');
    for (const [file, size, hash] of unifiedFiles)
      assert.ok(
        await valid(path.join(dir, file), size, hash),
        'Requires an installed Parakeet Unified model.',
      );
    const { recognizer } = require('../src/main/speech/recognizer.js');
    const { readWave, Vad } = require('sherpa-onnx-node');
    // v0.6.0 (bac87c7) closed every utterance on the first detected quiet
    // boundary. Run that exact detector alongside the adaptive one.
    const baseline = new Vad(
      {
        sileroVad: {
          model: path.join(dir, 'silero.onnx'),
          threshold: 0.45,
          windowSize: 512,
          minSpeechDuration: 0.14,
          minSilenceDuration: 0.55,
          maxSpeechDuration: 18,
        },
        provider: 'cpu',
        sampleRate: 16000,
        numThreads: 1,
        debug: 0,
      },
      30,
    );
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'astra-endpoint-'));
    t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
    function speak(text) {
      const file = path.join(tmp, 'voice.wav');
      execFileSync('/usr/bin/say', [
        '-v',
        'Samantha',
        '-o',
        file,
        '--file-format=WAVE',
        '--data-format=LEI16@16000',
        text,
      ]);
      const { samples } = readWave(file);
      return samples.subarray(0, samples.findLastIndex((x) => Math.abs(x) > 0.02) + 1);
    }
    let mode, delay;
    const results = [];
    const engine = recognizer(
      dir,
      (text) => results.push({ text, delay }),
      true,
      (text) => prepareIntent(text, mode, false),
    );
    function recognize(request, nextMode, second = '') {
      mode = nextMode;
      results.length = 0;
      engine.reset();
      baseline.reset();
      let baselineMs;
      const first = speak(request);
      const next = second && speak(second);
      const offset = first.length + (second ? 6400 : 0);
      const end = offset + next.length;
      const audio = new Float32Array(end + 24000);
      audio.set(first);
      if (next) audio.set(next, offset);
      for (let i = 0; i + 1024 <= audio.length; i += 1024) {
        delay = Math.round((i + 1024 - end) / 16);
        const chunk = audio.subarray(i, i + 1024);
        baseline.acceptWaveform(chunk);
        while (!baseline.isEmpty()) {
          baselineMs ??= delay;
          baseline.pop();
        }
        engine.audio(chunk);
      }
      t.diagnostic(JSON.stringify({ baselineMs, results }));
      assert.equal(results.length, 1);
      return { ...results[0], baselineMs };
    }
    for (const [phrase, mode, expected, target] of [
      ['Hey Astra open a new tab in Aside', 'standby', 'command', { action: 'newTab', app: 'Aside' }],
      ['Astra, stop', 'standby', 'stop'],
      ['Hey Astra', 'standby', 'wake'],
      ['Open Downloads', 'once', 'command', { action: 'openFolder', path: '~/Downloads' }],
      ['Open Safari', 'conversation', 'command', { action: 'activateApp', app: 'Safari' }],
      ['Cancel', 'conversation', 'cancel'],
    ]) {
      const result = recognize(phrase, mode);
      const final = intent(result.text, mode);
      assert.equal(final?.type, expected);
      if (target) assert.deepEqual(plan(final.text), target);
      assert.ok(result.delay > 0 && result.delay < result.baselineMs);
    }
    for (const phrase of [
      'Hey Astra, open the Legacy Lane folder on the desktop',
      'Hey Astra, click on the plus button',
    ]) {
      const result = recognize(phrase, 'standby');
      const final = intent(result.text, 'standby');
      assert.equal(final?.type, 'command');
      const args = plan(final.text, 'at.studio.AsideBrowser');
      if (phrase.includes('folder')) {
        assert.equal(args?.action, 'openFolder');
        assert.equal(args.path.toLowerCase(), '~/desktop/legacy lane');
      } else assert.deepEqual(args, { action: 'pressControl', label: '+', app: 'Aside' });
    }
    const note = recognize('Summarize this message', 'dictate', 'and send it tomorrow');
    assert.match(note.text, /summarize.*tomorrow/i);
    assert.ok(note.delay > 800);
    // The speech worker has no installed-app index. Resolve the final
    // transcript only after wake detection, as the main process does.
    const launch = recognize('Hey Astra, open the Legacy Lane app', 'standby');
    const spoken = intent(launch.text, 'standby');
    assert.equal(spoken?.type, 'command');
    const commands = require('../src/shared/commands.js');
    commands.setInstalledApps([{ name: 'Legacy Lane', id: 'example.legacy' }]);
    try {
      assert.deepEqual(plan(spoken.text), { action: 'activateApp', app: 'Legacy Lane' });
    } finally {
      commands.setInstalledApps([]);
    }
  },
);
