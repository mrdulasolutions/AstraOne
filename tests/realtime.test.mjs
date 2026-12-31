import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { setImmediate as tick } from 'node:timers/promises';
import { existsSync, readFileSync } from 'node:fs';
import { startLive } from '../src/main/providers/live.js';
import { compatible, localModels } from '../src/main/providers/catalog.js';
import { cli, parsePlan } from '../src/main/providers/cli.js';

function harness({ share = true, control = true, currentApp, useTool = async () => ({ ok: true }) } = {}) {
  const events = [],
    packets = [];
  let ws;
  class Socket extends EventEmitter {
    constructor(url, opts) {
      super();
      assert.ok(!url.includes('secret'));
      assert.equal(opts.headers['x-goog-api-key'], 'secret');
      ws = this;
      ws.readyState = 1;
    }
    send(json) {
      packets.push(JSON.parse(json));
    }
    terminate() {
      this.readyState = 3;
    }
  }
  const live = startLive({
    apiKey: 'secret',
    model: 'test',
    share,
    control,
    currentApp,
    useTool,
    emit: (e) => events.push(e),
    Socket,
  });
  const receive = (msg) => ws.emit('message', Buffer.from(JSON.stringify(msg)));
  ws.emit('open');
  live.input('audio', [0, 1]);
  assert.equal(packets.length, 1);
  receive({ setupComplete: {} });
  return { live, events, packets, receive };
}
test('Live setup, PCM frames, video, output, text steering and teardown', () => {
  const { live, events, packets, receive } = harness();
  assert.deepEqual(
    packets[0].setup.tools[0].functionDeclarations.map((t) => t.name),
    [
      'astra_annotate',
      'astra_desktop',
      'astra_press_button',
      'astra_fill_field',
      'astra_inspect_app',
      'astra_select_tab',
    ],
  );
  live.input('audio', new Uint8Array([1, 2]).buffer);
  live.input('video', new Uint8Array([3, 4]).buffer);
  assert.deepEqual(packets[1].realtimeInput.audio, { data: 'AQI=', mimeType: 'audio/pcm;rate=16000' });
  assert.equal(packets[2].realtimeInput.video.mimeType, 'image/jpeg');
  receive({
    serverContent: {
      inputTranscription: { text: 'Hello' },
      modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: 'AAAA' } }] },
    },
  });
  live.input('text', 'Change course');
  assert.equal(packets[3].realtimeInput.text, 'Change course');
  live.stop();
  live.stop();
  live.input('audio', [1]);
  assert.equal(packets.length, 4);
  assert.deepEqual(
    events.map((e) => e.type),
    ['ready', 'input', 'audio', 'interrupt', 'end'],
  );
});

test('Audio-only sessions never send display data or advertise native tools', () => {
  const { live, packets } = harness({ share: false });
  live.input('video', [1]);
  assert.equal(packets.length, 1);
  assert.equal(packets[0].setup.tools, undefined);
  live.stop();
});

test('Guide-only live sessions refuse model attempts to control the desktop', async () => {
  let called = false;
  const { live, packets, receive } = harness({
    control: false,
    useTool: async () => {
      called = true;
    },
  });
  receive({ toolCall: { functionCalls: [{ id: 'c', name: 'astra_desktop', args: { action: 'click' } }] } });
  await tick();
  assert.equal(called, false);
  assert.match(packets[1].toolResponse.functionResponses[0].response.error, /unavailable/);
  live.stop();
});

test('Speech interruption aborts live work without returning stale results', async () => {
  let signal;
  const { live, packets, receive } = harness({
    useTool: (_, args, s) => {
      signal = s;
      return new Promise((resolve) => s.addEventListener('abort', () => resolve('stopped')));
    },
  });
  receive({
    toolCall: { functionCalls: [{ id: 'a', name: 'astra_desktop', args: { action: 'key', key: 'tab' } }] },
  });
  await tick();
  receive({ serverContent: { interrupted: true } });
  await tick();
  assert.equal(signal.aborted, true);
  assert.equal(packets.length, 1);
  live.stop();
});

test('Local providers do not send API keys or follow redirects', async () => {
  for (const id of ['ollama', 'lmstudio']) {
    const p = compatible(id, async (url, opts) => {
      assert.match(url, /^http:\/\/127\.0\.0\.1:/);
      assert.equal(opts.headers.authorization, undefined);
      assert.equal(opts.redirect, 'error');
      return Response.json({ choices: [{ message: { content: 'OK' } }] });
    });
    assert.equal((await p.chat({ model: 'test', messages: [], apiKey: 'other' })).text, 'OK');
    assert.deepEqual(await localModels(id, async () => Response.json({ data: [{ id: 'test' }] })), ['test']);
  }
  await assert.rejects(localModels('openai'), /local/);
});

const messages = [
  {
    role: 'user',
    content: [
      { type: 'text', text: 'Hello' },
      { type: 'image_jpeg_base64', data: 'AQI=' },
    ],
  },
];
test('Codex uses stdin, a read-only sandbox and a temporary image removed after the turn', async () => {
  let temp;
  const p = cli('codex', async (id, args, input, dir) => {
    temp = dir;
    assert.ok(args.includes('read-only') && args.includes('--ephemeral'));
    assert.equal(args.at(-1), '-');
    assert.equal(readFileSync(args[args.indexOf('--image') + 1]).toString('base64'), 'AQI=');
    assert.match(input, /Hello/);
    return 'OK';
  });
  assert.equal((await p.chat({ messages, tools: [] })).text, 'OK');
  assert.ok(!existsSync(temp));
});
test('Claude uses its logged-in CLI with tool execution disabled and images on stdin', async () => {
  const p = cli('claude', async (id, args, input) => {
    assert.equal(args[args.indexOf('--tools') + 1], '');
    assert.equal(JSON.parse(input).message.content[0].source.data, 'AQI=');
    return JSON.stringify({ type: 'result', result: 'OK' });
  });
  assert.equal((await p.chat({ messages, tools: [] })).text, 'OK');
  assert.throws(() => parsePlan('{"astra_tool":"unknown"}', []), /Unknown/);
});

import { probeLive } from '../src/main/providers/live.js';
test('Test Live accepts only setup and never sends media, text or tool responses', async () => {
  for (const error of [
    null,
    { code: 429, message: 'private' },
    { code: 403, message: 'private' },
    { code: 404, message: 'private' },
  ]) {
    const packets = [];
    let closed = false;
    class Socket extends EventEmitter {
      constructor() {
        super();
        this.readyState = 1;
        queueMicrotask(() => this.emit('open'));
      }
      send(text) {
        packets.push(JSON.parse(text));
        queueMicrotask(() =>
          this.emit(
            'message',
            JSON.stringify(
              error
                ? { error }
                : {
                    setupComplete: {},
                    toolCall: {
                      functionCalls: [
                        { name: 'astra_desktop', args: { action: 'newDocument', app: 'Pages' } },
                      ],
                    },
                  },
            ),
          ),
        );
      }
      terminate() {
        closed = true;
      }
    }
    const result = await probeLive({ apiKey: 'secret', model: 'test', Socket });
    assert.equal(result.ok, !error);
    if (error) {
      assert.doesNotMatch(result.error, /secret|private/);
      assert.match(result.error, { 429: /quota/, 403: /API key/, 404: /model/ }[error.code]);
    }
    assert.ok(closed);
    assert.equal(packets.length, 1);
    assert.deepEqual(Object.keys(packets[0]), ['setup']);
    assert.ok(packets[0].setup.tools);
  }
});

test('Live uses one approved named press, waits for the stream and refuses a stale second click', async () => {
  const actions = [];
  const { live, packets, receive } = harness({
    currentApp: () => 'at.studio.AsideBrowser',
    useTool: async (id, args) => {
      actions.push([id, args]);
      return { verified: true };
    },
  });
  const click = { name: 'astra_press_button', id: '1', args: { label: 'Show more', app: 'Google' } };
  const stale = { name: 'astra_desktop', id: '2', args: { action: 'click', x: 100, y: 100 } };
  receive({ toolCall: { functionCalls: [click, stale] } });
  await tick();
  assert.deepEqual(actions, [
    ['astra.desktop', { action: 'pressControl', label: 'Show more', app: 'Aside', webOnly: true }],
  ]);
  assert.equal(packets.length, 1);
  // A second packet can arrive while the first command is awaiting a frame.
  receive({ toolCall: { functionCalls: [{ ...stale, id: '3' }] } });
  await new Promise((resolve) => setTimeout(resolve, 160));
  live.input('video', [1, 2, 3], Date.now() - 800);
  await tick();
  assert.ok(packets[1].realtimeInput.video);
  assert.equal(packets.length, 2, 'An older frame cannot acknowledge a new press');
  live.input('video', [1, 2, 3], Date.now());
  await tick();
  const responses = packets[3].toolResponse.functionResponses;
  assert.match(responses[0].response.view, /later display frame/);
  assert.match(responses[1].response.error, /Not performed/);
  assert.match(packets[4].toolResponse.functionResponses[0].response.error, /Not performed/);
  assert.equal(actions.length, 1);
  live.stop();
});
test('Guide mode cannot invoke named button commands, even as a direct function', async () => {
  const { live, packets, receive } = harness({ control: false, useTool: assert.fail });
  assert.ok(!packets[0].setup.tools[0].functionDeclarations.some((d) => d.name === 'astra_press_button'));
  receive({
    toolCall: { functionCalls: [{ name: 'astra_press_button', id: 'a', args: { label: 'Example' } }] },
  });
  await tick();
  assert.match(packets[1].toolResponse.functionResponses[0].response.error, /unavailable/);
  live.stop();
});

test('Live protects the next tab after an uncertain close until a new turn', async () => {
  const actions = [];
  const { live, packets, receive } = harness({
    currentApp: () => 'at.studio.AsideBrowser',
    useTool: async (_, args) => {
      actions.push(args);
      throw Error('Unconfirmed');
    },
  });
  const close = { action: 'closeTab' };
  const invoke = async (id, args) => {
    receive({ toolCall: { functionCalls: [{ name: 'astra_desktop', id, args }] } });
    await tick();
    return packets.at(-1).toolResponse.functionResponses[0].response.error;
  };
  assert.match(await invoke('1', close), /Unconfirmed/);
  assert.match(await invoke('2', { action: 'key', key: 'w', modifiers: ['cmd'] }), /already attempted/);
  assert.deepEqual(actions, [{ action: 'closeTab', app: 'Aside' }]);
  receive({ serverContent: { turnComplete: true } });
  assert.match(await invoke('3', close), /Unconfirmed/);
  assert.equal(actions.length, 2);
  live.stop();
});

test('A failed named control stops guessed Live coordinates and repeat presses for that turn', async () => {
  const actions = [];
  const { live, packets, receive } = harness({
    currentApp: () => 'com.google.Chrome',
    useTool: async (_, args) => {
      actions.push(args);
      if (args.action === 'inspect') return { controls: [] };
      throw Error('Could not confirm the target');
    },
  });
  const invoke = async (id, name, args) => {
    receive({ toolCall: { functionCalls: [{ name, id, args }] } });
    await tick();
    return packets.at(-1).toolResponse.functionResponses[0].response;
  };
  assert.match((await invoke('a', 'astra_press_button', { label: 'Images' })).error, /confirm/);
  assert.match((await invoke('b', 'astra_desktop', { action: 'click', x: 198, y: 142 })).error, /guessed/);
  assert.match((await invoke('c', 'astra_press_button', { label: 'images' })).error, /Already/);
  await invoke('d', 'astra_desktop', { action: 'inspect' });
  assert.deepEqual(actions, [
    { action: 'pressControl', label: 'Images', app: 'Google Chrome' },
    { action: 'inspect', app: 'Google Chrome' },
  ]);
  receive({ serverContent: { turnComplete: true } });
  assert.match((await invoke('e', 'astra_press_button', { label: 'Images' })).error, /confirm/);
  assert.equal(actions.length, 3);
  live.stop();
});

test('No audio or desktop input from a cancelled Live packet', async () => {
  const { live, events, receive } = harness({ useTool: assert.fail });
  receive({
    serverContent: {
      interrupted: true,
      modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm', data: 'AA==' } }] },
    },
    toolCall: {
      functionCalls: [{ id: 'late', name: 'astra_desktop', args: { action: 'newTab', app: 'Aside' } }],
    },
  });
  await tick();
  assert.equal(events.at(-1).type, 'interrupt');
  live.stop();
});

test('Live scopes a named action and passes only this turn to the local ranker', async () => {
  const calls = [];
  const { live, receive } = harness({
    currentApp: () => 'at.studio.AsideBrowser',
    useTool: async (_, args, signal, intent) => {
      calls.push({ args, intent });
      return {};
    },
  });
  receive({ serverContent: { inputTranscription: { text: 'Previous command' } } });
  receive({ serverContent: { turnComplete: true } });
  receive({ serverContent: { inputTranscription: { text: 'Click Show more under Summary' } } });
  receive({
    toolCall: {
      functionCalls: [
        {
          name: 'astra_press_button',
          id: 'one',
          args: { label: 'Show more', context: 'Summary', webOnly: true },
        },
      ],
    },
  });
  await tick();
  assert.deepEqual(calls, [
    {
      args: { action: 'pressControl', label: 'Show more', context: 'Summary', app: 'Aside', webOnly: true },
      intent: 'Click Show more under Summary',
    },
  ]);
  live.stop();
});

test('A new frame does not authorize duplicate Live typing, but a new user turn can', async () => {
  const calls = [];
  const { live, packets, receive } = harness({
    useTool: async (_, args) => {
      calls.push(args);
      return { verified: false };
    },
  });
  const type = (id) =>
    receive({
      toolCall: {
        functionCalls: [{ name: 'astra_desktop', id, args: { action: 'type', app: 'Pages', text: 'Hello' } }],
      },
    });
  type('input');
  await tick();
  await new Promise((resolve) => setTimeout(resolve, 170));
  live.input('video', [1, 2, 3]);
  await tick();
  type('duplicate');
  await tick();
  assert.match(packets.at(-1).toolResponse.functionResponses[0].response.error, /Already sent/);
  assert.equal(calls.length, 1);
  receive({ serverContent: { turnComplete: true } });
  type('next');
  await tick();
  assert.equal(calls.length, 2);
  live.stop();
});

test('Live reuses the frame streamed during context verification without waiting for a second frame', async () => {
  let release;
  const checking = new Promise((r) => {
    release = r;
  });
  const { live, packets, receive } = harness({
    useTool: async (_id, _action, _signal, _intent, done) => {
      done();
      await checking;
      return { verified: true, context: { controls: [] } };
    },
  });
  live.input('text', 'Open a new tab in Aside');
  receive({
    toolCall: {
      functionCalls: [{ name: 'astra_desktop', id: 'a', args: { action: 'newTab', app: 'Aside' } }],
    },
  });
  await tick();
  await new Promise((r) => setTimeout(r, 160));
  live.input('video', [1, 2, 3], Date.now());
  release();
  await tick();
  assert.match(packets.at(-1).toolResponse.functionResponses[0].response.view, /later display frame/);
  live.stop();
});
