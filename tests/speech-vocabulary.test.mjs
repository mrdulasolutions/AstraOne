import test from 'node:test';
import assert from 'node:assert/strict';
import commands from '../src/shared/commands.js';
import { correct, normalize } from '../src/main/speech/vocabulary.js';
import { intent } from '../src/main/speech/intent.js';
import { prepareIntent } from '../src/main/speech/endpoint.js';

const app = { kind: 'app', heard: 'A sight', replacement: 'Aside' };
const terms = normalize([
  app,
  { kind: 'dictation', heard: 'legacy line', replacement: 'Legacy Lane' },
  { kind: 'dictation', heard: 'legacy', replacement: 'Previous' },
  { kind: 'dictation', heard: 'Legacy Lane', replacement: 'Other' },
  { kind: 'dictation', heard: 'stop', replacement: 'halt' },
]);
test('Local vocabulary is bounded, non-recursive and separate from command text', () => {
  assert.deepEqual(normalize([{ ...app, replacement: 'A side', extra: true }]), [app]);
  for (const heard of [
    'Stop',
    'Astra',
    'Cancel',
    'Chrome',
    'A side',
    'Notes',
    'Mail',
    'A sight and quit',
    'a\nsight',
    'x'.repeat(65),
  ]) {
    assert.equal(normalize([{ ...app, heard }]), null, heard);
  }
  for (const entries of [
    null,
    {},
    [null],
    Array(65).fill(app),
    [app, { ...app, heard: 'a  SIGHT' }],
    [{ ...app, replacement: 'Open Chrome' }],
    [{ ...app, kind: 'unknown' }],
  ])
    assert.equal(normalize(entries), null);
  const dictate = (text) => correct({ type: 'dictation', text }, terms).text;
  assert.equal(
    dictate('LEGACY LINE and legacy lines at legacy.'),
    'Legacy Lane and Previous lines at Previous.',
  );
  assert.equal(dictate('Stop. A sight.'), 'halt. A sight.');
  assert.equal(dictate('allegacy legacyX'), 'allegacy legacyX');
  for (const text of ['Open a sight', 'Launch A SIGHT', 'Open a new tab in A sight.']) {
    const revised = correct({ type: 'command', text, endpoint: 24 }, terms);
    assert.equal(revised.endpoint, 24);
    assert.equal(commands.plan(revised.text).app, 'Aside');
  }
  for (const text of [
    'Type open A sight',
    'Open A sight then close it',
    'Open A sight on the Desktop',
    'Send a sight',
    'Open a sight in Finder',
    'Fill Name field with legacy line',
    'Run shortcut A sight',
    'Stop by the store',
    'Open a sight if possible',
    'Close tab in A sight',
    'Open Chrome',
  ]) {
    assert.equal(correct({ type: 'command', text }, terms).text, text);
  }
  assert.equal(correct({ type: 'prepare', text: 'Open A sight' }, terms).text, 'Open A sight');
});

test('Interruption, standby and dictation outrank 75+ combinations of speech modes and corrections', () => {
  let casesChecked = 0;
  for (const mode of ['standby', 'stopOnly', 'conversation', 'once', 'dictate']) {
    for (const [prefix, short] of [
      ['Hey Astra, ', false],
      ['Astra ', true],
      ['HEY ASTRA! ', true],
    ]) {
      for (const cancel of ['Stop', 'Cancel', 'Never mind', 'Nevermind!']) {
        const text = prefix + cancel;
        const event = intent(text, mode, short);
        const expected = cancel === 'Stop' ? 'stop' : mode === 'dictate' ? 'dictation' : 'cancel';
        assert.equal(correct(event, terms).type, expected, text);
        if (expected !== 'dictation') assert.equal(prepareIntent(text, mode, short).holdMs, 0);
        casesChecked++;
      }
    }
  }
  const id = commands.resolve('Aside').id;
  const last = { action: 'selectTab', app: 'Aside', tab: '2' };
  for (const prefix of ['Correction, ', 'I mean ', 'Actually, ', 'Sorry, I meant ', 'No, I wanted ']) {
    for (const phrase of ['the third one', 'the third tab', 'tab three', 'the third one instead']) {
      const text = prefix + phrase;
      assert.deepEqual(commands.plan(text, id, last), { action: 'selectTab', app: 'Aside', tab: '3' });
      assert.equal(commands.plan(text, id, { ...last, background: true }), null);
      assert.equal(commands.plan(text, id, { ...last, action: 'closeTab' }), null);
      assert.equal(commands.plan(text, commands.resolve('Chrome').id, last), null);
      assert.equal(prepareIntent(text, 'conversation').holdMs, 192);
      casesChecked++;
    }
  }
  assert.equal(casesChecked, 80);
  assert.equal(prepareIntent('Switch Aside to tab two', 'once').holdMs, 192);
  assert.equal(prepareIntent('Switch Aside to tab two and', 'once').holdMs, 512);
  assert.equal(prepareIntent('Close this tab in Aside', 'once').holdMs, 512);
});
