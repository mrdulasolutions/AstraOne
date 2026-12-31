import test from 'node:test';
import assert from 'node:assert/strict';
import { checkButton } from '../src/main/buttonCheck.js';
import { microphoneCheck } from '../src/renderer/deviceChecks.js';

test('Isolated AX check uses a disposable window, verifies state and never retries an uncertain press', async () => {
  for (const kind of [
    'ok',
    'inactive',
    'missing',
    'duplicate',
    'mislabel',
    'different window',
    'stale',
    'changed',
  ]) {
    const calls = [],
      support = [];
    let count = 0,
      destroyed = false,
      shown = false,
      verified = false;
    class Window {
      constructor(opts) {
        assert.ok(opts.webPreferences.sandbox);
        assert.equal(opts.webPreferences.nodeIntegration, false);
        assert.equal(opts.focusable, false);
        assert.equal(opts.show, false);
        this.webContents = {
          setWindowOpenHandler: (fn) => assert.equal(fn().action, 'deny'),
          executeJavaScript: async () => {
            const result = {
              title: kind === 'different window' ? 'Other window' : opts.title,
              label: kind === 'mislabel' ? 'Other button' : 'Astra test button',
              count: String(count),
              expanded: String(count === 1 && kind !== 'stale'),
            };
            if (kind === 'changed' && count === 1) count = 2;
            return result;
          },
        };
      }
      setIgnoreMouseEvents(flag) {
        assert.equal(flag, true);
      }
      setContentProtection(flag) {
        assert.equal(flag, true);
      }
      async loadURL(url) {
        assert.match(url, /^data:text\/html/);
      }
      isDestroyed() {
        return destroyed;
      }
      destroy() {
        destroyed = true;
      }
      showInactive() {
        shown = true;
      }
    }
    verified = await checkButton({
      BrowserWindow: Window,
      active: () => kind !== 'inactive',
      app: {
        isAccessibilitySupportEnabled: () => false,
        setAccessibilitySupportEnabled: (on) => support.push(on),
      },
      press: async (title, signal) => {
        calls.push(title);
        assert.match(title, /^AstraOne test [0-9a-f]{32}$/);
        assert.ok(!signal.aborted);
        count = kind === 'duplicate' ? 2 : 1;
        return kind !== 'missing';
      },
    });
    assert.equal(verified, kind === 'ok', kind);
    assert.equal(shown, kind !== 'inactive');
    assert.equal(destroyed, shown);
    assert.deepEqual(support, shown ? [true, false] : []);
    assert.equal(calls.length, ['inactive', 'mislabel', 'different window'].includes(kind) ? 0 : 1);
  }
});
test('Mic meter samples only audio, closes stream and context and clears volatile samples', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  for (const level of [0, 0.05]) {
    let last,
      values,
      stopped = false,
      closed = false;
    const meter = microphoneCheck({
      active: () => true,
      open: async (opts) => {
        assert.deepEqual(opts, { audio: true, video: false });
        return {
          active: true,
          getTracks: () => [
            {
              stop() {
                stopped = true;
              },
            },
          ],
        };
      },
      context: () => ({
        createAnalyser: () => ({
          getFloatTimeDomainData(samples) {
            samples.fill(level);
            values = samples;
          },
        }),
        createMediaStreamSource: () => ({ connect() {} }),
        resume: async () => {},
        close: async () => {
          closed = true;
        },
      }),
      message: (v) => (last = v),
      level: () => {},
    });
    assert.equal(meter.running, false);
    await meter.start();
    t.mock.timers.tick(3001);
    assert.ok(stopped && closed);
    assert.equal(meter.running, false);
    assert.ok(values.every((x) => x === 0));
    assert.match(last, level ? /Input detected/ : /No clear input/);
  }
});
test('A late microphone permission response cannot restart a cancelled check', async () => {
  const deferred = Promise.withResolvers();
  let stopped = 0;
  const meter = microphoneCheck({
    active: () => true,
    open: () => deferred.promise,
    context: assert.fail,
    message: () => {},
    level: () => {},
  });
  const ready = meter.start();
  meter.stop('Cancel');
  deferred.resolve({
    getTracks: () => [
      {
        stop() {
          stopped++;
        },
      },
    ],
  });
  await ready;
  assert.equal(stopped, 1);
  assert.equal(meter.running, false);
});
