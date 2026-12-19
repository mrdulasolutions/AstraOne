import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { settings, createOutput, installedVoices } from '../src/main/speech/output.js';

test('Mac voice discovery refreshes and prioritizes full quality names in every language', async () => {
  let stdout = 'Alex   en_US    # Hello\nKate (Enhanced)  en_GB # Hello\n';
  const list = async () => ({ stdout });
  const before = await installedVoices(list);
  assert.deepEqual(
    before.map((v) => v.name),
    ['Kate (Enhanced)', 'Alex'],
  );
  stdout += 'Zoe (Premium)    en_US # Hello\nAnna (Premium) de_DE   # Hallo\nnoise\n';
  const after = await installedVoices(list);
  assert.deepEqual(
    after.map((v) => v.quality),
    ['Premium', 'Premium', 'Enhanced', 'Standard'],
  );
  assert.deepEqual(after[0], { name: 'Zoe (Premium)', language: 'en_US', quality: 'Premium' });
  assert.equal(after[1].name, 'Anna (Premium)');
});

test('Premium replies preserve the quality suffix as a single local say argument', async () => {
  const opts = settings({
    replyEngine: 'system',
    systemVoice: 'Zoe (Premium)',
    systemRate: 220,
    apiKey_elevenlabs: 'saved',
  });
  assert.equal(opts.engine, 'system');
  const child = new EventEmitter();
  child.stdin = new PassThrough();
  const output = createOutput((exe, args) => {
    assert.equal(exe, '/usr/bin/say');
    assert.deepEqual(args, ['-v', 'Zoe (Premium)', '-r', '220', '-f', '-']);
    return child;
  });
  const done = output.speak('Testing voice quality.', opts);
  child.emit('close', 0);
  assert.equal((await done).ok, true);
});
