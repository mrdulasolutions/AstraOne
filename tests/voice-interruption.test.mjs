import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const tick = () => new Promise((resolve) => setImmediate(resolve));

// Run the same browser scripts used in the menu, with no microphone, provider
// or Electron connection. Track every scheduled and stopped playback node.
function audioHarness(file, factory) {
  let port;
  const playing = new Set();
  const track = { stop() {} };
  const context = {
    navigator: {
      mediaDevices: {
        async getUserMedia() {
          return { getTracks: () => [track] };
        },
      },
    },
    crypto,
    atob,
    clearTimeout,
    setTimeout,
    clearInterval,
    AudioWorkletNode: class {
      port = (port = {});
      connect() {}
    },
    AudioContext: class {
      audioWorklet = { async addModule() {} };
      currentTime = 1;
      createMediaStreamSource() {
        return { connect: (node) => node };
      }
      async resume() {}
      close() {}
      createBuffer() {
        return { copyToChannel() {}, duration: 1 };
      }
      createBufferSource() {
        return {
          connect() {},
          start() {
            playing.add(this);
          },
          stop() {
            assert.ok(playing.delete(this));
          },
          disconnect() {},
        };
      }
    },
  };
  const code = fs.readFileSync(new URL('../src/renderer/' + file, import.meta.url), 'utf8');
  const create = vm.runInNewContext(code + '\n' + factory, context);
  return {
    create,
    playing,
    pcm() {
      port.onmessage({ data: new ArrayBuffer(2048) });
    },
  };
}

test('Playback, cancellations and re-arming cannot dispatch old recognition results', async () => {
  const { create, pcm } = audioHarness('speech.js', 'createSpeech');
  const actions = [];
  const packets = [];
  let onSpeech, session;
  const speech = create(
    {
      changed() {},
      cancel() {
        actions.push('cancel');
      },
      command(text) {
        actions.push(text);
      },
      fail: assert.fail,
    },
    {
      onSpeech(fn) {
        onSpeech = fn;
      },
      speechInput(id, packet) {
        packets.push(packet);
      },
      speechStart(id) {
        session = id;
      },
    },
  );
  const fire = (type, revision, text) => onSpeech({ type, session, revision, text });
  speech.enable(true);
  fire('loading', 0);
  await tick();
  pcm();
  speech.guard(true);
  pcm();
  speech.guard(false);
  fire('ready', 0);
  assert.deepEqual(
    packets.map((p) => p.mode),
    ['standby'],
  );
  fire('hearing', 1);
  assert.equal(speech.phase, 'conversation');
  assert.deepEqual(actions, []);
  fire('command', 1, 'Open Safari');
  speech.guard(true);
  assert.equal(packets.at(-1).mode, 'stopOnly');
  fire('command', 1, 'stale request');
  fire('cancel', 2);
  speech.guard(false);
  assert.equal(speech.phase, 'standby');
  assert.equal(speech.enabled, true);
  fire('command', 2, 'stale after cancel');
  assert.deepEqual(actions, ['Open Safari', 'cancel']);
  speech.stop();
  fire('command', 2, 'stale after stop');
  assert.deepEqual(actions, ['Open Safari', 'cancel']);
});

test('Live immediately silences scheduled audio on redirection or spoken input', async () => {
  const { create, playing, pcm } = audioHarness('live.js', 'createLive');
  const input = [];
  let onLive, sessionId;
  const live = create(
    { changed() {}, status() {}, caption() {} },
    {
      onLive(fn) {
        onLive = fn;
      },
      startLive(_share, _control, _replace, id) {
        sessionId = id;
        return { ok: true };
      },
      liveInput(kind) {
        input.push(kind);
      },
      endLive() {},
    },
  );
  const emit = (type, fields) => onLive({ type, sessionId, ...fields });
  await live.start(false, false);
  try {
    emit('ready');
    await tick();
    pcm();
    assert.ok(live.ready);
    emit('audio', { data: '!!bad!!' });
    emit('audio', { data: 'AA==' });
    emit('audio', { data: 'AAA=', sessionId: 'other' });
    assert.equal(playing.size, 0);
    for (const trigger of ['typed', 'input', 'interrupt']) {
      emit('audio', { data: 'AAA=' });
      emit('audio', { data: 'AAA=' });
      assert.equal(playing.size, 2);
      if (trigger === 'typed') {
        assert.ok(live.send('Instead, open Notes'));
        assert.deepEqual(input, ['audio', 'text']);
      } else emit(trigger, { text: 'Actually' });
      assert.equal(playing.size, 0);
    }
  } finally {
    live.stop();
  }
  emit('audio', { data: 'AAA=' });
  assert.equal(playing.size, 0);
});

test('The worker never forwards or runs partial plans, including local cancellation', async () => {
  const events = [];
  let message, final, partial;
  const { intent } = await import('../src/main/speech/intent.js');
  const { prepareIntent } = await import('../src/main/speech/endpoint.js');
  const modules = {
    './intent': { intent },
    './endpoint': { prepareIntent },
    './models': { unifiedFiles: [], prepare: async () => true },
    './recognizer': {
      recognizer(_dir, onSpeech, _unified, onPartial) {
        final = onSpeech;
        partial = onPartial;
        return { reset() {} };
      },
    },
  };
  const code = fs.readFileSync(new URL('../src/main/speech/worker.js', import.meta.url), 'utf8');
  vm.runInNewContext(code, {
    require: (key) => modules[key],
    clearTimeout,
    setTimeout,
    process: {
      parentPort: {
        on(_type, callback) {
          message = (data) => callback({ data });
        },
        postMessage(event) {
          events.push(event);
        },
      },
    },
  });
  await message({ type: 'load', unified: true });
  await message({ type: 'mode', mode: 'standby', revision: 1, stayAwake: true });
  events.length = 0;
  partial('Hey Astra, open Safari');
  partial('Hey Astra, open Safari and');
  partial('Hey Astra, stop');
  assert.deepEqual(
    events.map((event) => ({ ...event })),
    [{ type: 'hearing', revision: 1 }],
  );
  final('Hey Astra, open Calendar');
  assert.deepEqual(
    events.map((event) => event.type),
    ['hearing', 'settled', 'command'],
  );
  assert.equal(events.at(-1).text, 'open Calendar');
  partial('Cancel');
  final('Cancel the calendar invitation.');
  assert.equal(events.at(-1).type, 'command');
  final('Cancel');
  assert.equal(events.at(-1).type, 'cancel');
  const count = events.length;
  final('Open Safari'); // standby restored locally
  assert.equal(events.length, count);
});
