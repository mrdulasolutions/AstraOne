import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import * as threads from 'node:worker_threads';

// Real worker and shared cancellation flags, with a simulated native endpoint.
// Never load the desktop integration or touch the foreground application.
function fixture(t, timeout) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'astra-choices-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const file = path.join(tmp, 'fixture.cjs');
  fs.writeFileSync(
    file,
    `
    exports.warmUp = bundle => bundle === 'com.google.Chrome';
    exports.control = (bundle, action, label, text, flag, animate, area, context, webOnly, choose) => {
      if (action !== 'pressControl') return !choose;
      if (label === 'uncertain') {
        animate(10,20);
        return false;
      }
      if (!choose) throw Error('Multiple controls match.');
      const options = [
        { number: 1, x: 331, y: 210, context: 'Reviews' },
        { number: 2, x: -452, y: 100, context: 'Summary' },
      ];
      if (label === 'malformed') options[0].number = 9;
      const picked = choose(JSON.stringify(options));
      if (Atomics.load(flag,0) || ![1,2].includes(picked)) throw Error('No selection.');
      if (label === 'stale') throw Error('The control changed. No press was sent.');
      const { x,y } = options[picked-1];
      return animate ? animate(x,y) : true;
    };
  `,
  );
  const code = fs.readFileSync(new URL('../src/main/tools/builtins/controls.js', import.meta.url), 'utf8');
  const module = {};
  const require = (id) => {
    assert.equal(id, 'node:worker_threads');
    return threads;
  };
  require.resolve = () => file;
  vm.runInNewContext(code, {
    module,
    require,
    process: { platform: 'darwin' },
    AbortController,
    AbortSignal: {
      any: (signals) => AbortSignal.any(signals),
      timeout: (ms) => AbortSignal.timeout(ms === 15000 && timeout ? timeout : ms),
    },
  });
  return module.exports;
}
const press = { action: 'pressControl', label: 'Show more', webOnly: true };
const front = 'com.google.Chrome';

test('Warm-up forwards only the foreground bundle and observes cancellation', async (t) => {
  const { warmUp } = fixture(t);
  assert.equal(await warmUp(front), true);
  assert.equal(await warmUp(''), false);
  assert.equal(await warmUp(front, AbortSignal.abort()), false);
});

test('A number resolves only inside its original worker and precedes cursor animation', async (t) => {
  const { control } = fixture(t);
  const order = [];
  const result = await control(
    press,
    front,
    new AbortController().signal,
    (point) => order.push(point),
    undefined,
    async (choices, signal) => {
      assert.ok(!signal.aborted);
      assert.deepEqual(
        choices.map((c) => c.context),
        ['Reviews', 'Summary'],
      );
      order.push('chose 2');
      return 2;
    },
  );
  assert.equal(result.verified, true);
  assert.deepEqual(order, ['chose 2', { x: -452, y: 100 }]);
});

test('Unapproved, invalid, cancelled or stale choices cannot reach the pointer', async (t) => {
  const { control } = fixture(t);
  const signal = new AbortController().signal;
  const send = (choose, label) =>
    control({ ...press, label: label || press.label }, front, signal, assert.fail, undefined, choose);
  await assert.rejects(send(), /Multiple controls/);
  for (const choice of [null, 3, 1.5, '2'])
    await assert.rejects(
      send(() => choice),
      /cancelled/,
    );
  await assert.rejects(
    send(() => 2, 'stale'),
    /changed/,
  );
  await assert.rejects(send(assert.fail, 'malformed'), /Invalid/);
  const result = await control(
    { action: 'fillField', label: 'Project', text: 'A' },
    front,
    signal,
    undefined,
    undefined,
    assert.fail,
  );
  assert.equal(result.verified, true);
});

test('Stop and selection timeout release a suspended worker even when the chooser ignores cancellation', async (t) => {
  const { control } = fixture(t, 100);
  for (const cancel of [true, false]) {
    const stop = new AbortController();
    let decision;
    const result = control(press, front, stop.signal, assert.fail, undefined, (_choices, signal) => {
      decision = signal;
      if (cancel) stop.abort();
      return new Promise(() => {});
    });
    await assert.rejects(result, cancel ? /abort/i : /expired/);
    assert.equal(decision.aborted, true);
  }
});

test('Unverified presses are reported once and never replayed by the worker bridge', async (t) => {
  const { control } = fixture(t);
  let presses = 0;
  const result = await control({ ...press, label: 'uncertain' }, front, new AbortController().signal, () => {
    presses++;
  });
  assert.equal(presses, 1);
  assert.equal(result.verified, false);
  assert.match(result.message, /could not be verified/);
});
