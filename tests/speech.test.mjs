import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { intent } from '../src/main/speech/intent.js';
import { valid, prepare } from '../src/main/speech/models.js';

test('Standby ignores surrounding speech without a leading wake phrase', () => {
  for (const text of [
    'Can you say Hey Astra?',
    'Astra, show the chart',
    'Hey astronomy',
    'Hey Astral',
    'The word Astra.',
    'Stop.',
  ])
    assert.equal(intent(text, 'standby', false), null);
});
test('One breath requests retain the words following a wake phrase', () => {
  for (const text of ['Hey Astra, show me.', 'HEY, ASTRA! Show me.', 'Hey Astra. Show me.'])
    assert.equal(intent(text, 'standby', false).text.toLowerCase(), 'show me.');
  assert.deepEqual(intent('Hey Astra.', 'standby', false), { type: 'wake' });
  assert.deepEqual(intent('Astra', 'standby', true), { type: 'wake' });
  assert.deepEqual(intent('Astra, hi', 'standby', true), { type: 'command', text: 'hi' });
});
test('Conversations, single requests and dictation have separate behavior', () => {
  assert.equal(intent('Follow up', 'conversation', false).type, 'command');
  assert.equal(intent('New request', 'once', false).type, 'command');
  assert.equal(intent('Hey Astra, run this', 'dictate', false).type, 'dictation');
  assert.equal(intent('Hey Astra, run this', 'stopOnly', true), null);
});
test('Astra stop is local and independent of short name preference', () => {
  for (const mode of ['once', 'standby', 'dictate', 'conversation', 'stopOnly']) {
    assert.deepEqual(intent('Astra, stop! ', mode, false), { type: 'stop' });
    assert.deepEqual(intent('Hey Astra stop.', mode, true), { type: 'stop' });
  }
  assert.equal(intent('Astra, stop by the library.', 'standby', false), null);
});
test('Speech model setup verifies content and never downloads without installation consent', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'astra-unit-'));
  try {
    assert.equal(await prepare(dir, () => assert.fail()), false);
    assert.equal(await prepare(dir, () => assert.fail(), false, true), false);
    assert.deepEqual(await fs.readdir(dir), []);
    const file = path.join(dir, 'test');
    await fs.writeFile(file, 'abc');
    const digest = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';
    assert.equal(await valid(file, 3, digest), true);
    await fs.writeFile(file, 'xyz');
    assert.equal(await valid(file, 3, digest), false);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
