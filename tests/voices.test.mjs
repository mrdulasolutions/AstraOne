import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { settings, createOutput, installedVoices, catalog } from '../src/main/speech/output.js';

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

const personal = { id: 'personal-1', name: 'My Voice', quality: 'Personal', language: 'en-US' };
const premium = { id: 'installed-1', name: 'Zoe (Premium)', quality: 'Premium', language: 'en-US' };
test('Personal voices require explicit access, retain distinct identifiers and coexist with legacy voices', () => {
  const legacy = [
    { name: 'Zoe (Premium)', language: 'en_US', quality: 'Premium' },
    { name: 'Classic', language: 'en_US', quality: 'Standard' },
  ];
  const native = {
    voiceAccess: () => 'ask',
    requestVoiceAccess: () => assert.fail('Discovery must never prompt'),
    speechVoices: () => [premium, personal, personal, { ...personal, id: 'second' }],
  };
  assert.deepEqual(
    catalog(native, legacy).voices.map((v) => v.id),
    ['av:installed-1', 'Classic'],
  );
  native.voiceAccess = () => 'authorized';
  const list = catalog(native, legacy).voices;
  assert.deepEqual(
    list.map((v) => v.id),
    ['av:personal-1', 'av:second', 'av:installed-1', 'Classic'],
  );
  assert.equal(list[2].legacyName, legacy[0].name);
  assert.equal(catalog(null, legacy).voices.length, 2);
  assert.equal(catalog(null, legacy).personal, 'unsupported');
});
test('Local speech rechecks access, handles Stop and never substitutes a missing or revoked voice', async () => {
  const played = [];
  const native = {
    speechVoices: () => [personal],
    voiceAccess: () => 'authorized',
    speechPlay: (...a) => !!played.push(a),
    speechState: () => 'finished',
    speechStop: () => {},
  };
  const output = createOutput(() => assert.fail('Should never launch a helper'), native);
  const options = { voice: 'av:personal-1', rate: 180 };
  const previous = output.speak('First', options);
  const next = output.speak('Second', options);
  assert.ok((await previous).cancelled);
  assert.deepEqual(await next, { ok: true });
  assert.deepEqual(played[1], ['personal-1', 'Second', 180]);
  native.voiceAccess = () => 'denied';
  assert.equal((await output.speak('Private', options)).ok, false);
  native.speechVoices = () => [];
  assert.equal((await output.speak('Missing', options)).ok, false);
  assert.equal(played.length, 2);
});
