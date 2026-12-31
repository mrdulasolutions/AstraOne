import test from 'node:test';
import assert from 'node:assert/strict';
import { execute } from '../src/main/tools/builtins/desktop.js';

function target(verify) {
  const calls = [];
  const env = {
    access: () => true,
    focused: () => false,
    covered: () => false,
    bounds: () => ({ x: -1600, y: -200, width: 1600, height: 800 }),
    driver: () => ({ keyTap: () => calls.push('key') }),
    pointerEvent(x, y, pin, kind) {
      if (!pin) return 'window';
      assert.equal(pin, 'window');
      calls.push(kind);
    },
    async prepareReadback(request) {
      calls.push(request.action + ' baseline');
      assert.equal(request.text, undefined);
      return {
        async confirm() {
          calls.push('check');
          return verify;
        },
        close() {
          calls.push('close');
        },
      };
    },
  };
  return { env, calls };
}
const signal = () => new AbortController().signal;
const click = { action: 'click', x: 500, y: 500 };
test('Only positive target-specific readback confirms pointer actions and Select All', async () => {
  for (const args of [
    click,
    { ...click, action: 'scroll', amount: -3 },
    { action: 'key', key: 'a', modifiers: ['cmd'] },
  ]) {
    for (const proof of [false, true]) {
      const { env, calls } = target(proof);
      const result = await execute(args, env, signal(), true);
      assert.equal(result.verified, proof);
      assert.deepEqual(calls, [
        (args.action === 'key' ? 'selectAll' : args.action) + ' baseline',
        args.action,
        'check',
        'close',
      ]);
    }
  }
});
test('Unrelated shortcuts stay unverified and no verification attempt can repeat input', async () => {
  const { env, calls } = target(true);
  const result = await execute({ action: 'key', key: 'b', modifiers: ['cmd'] }, env, signal(), true);
  assert.equal(result.verified, false);
  assert.deepEqual(calls, ['key']);
  env.pointerEvent = (_x, _y, pin) => {
    if (!pin) return 'first';
    calls.push('attempt');
    throw Error('Window changed');
  };
  await assert.rejects(execute(click, env, signal()), /Window changed/);
  assert.deepEqual(calls.slice(1), ['click baseline', 'attempt', 'close']);
});
test('Changing display or cancelling during preparation prevents input and releases the observer', async () => {
  for (const cancel of [true, false]) {
    const { env, calls } = target(true);
    const controller = new AbortController();
    const prepare = env.prepareReadback;
    env.prepareReadback = async (request) => {
      if (cancel) controller.abort();
      else env.bounds = () => ({ x: 40, y: 0, width: 500, height: 300 });
      return prepare(request);
    };
    await assert.rejects(execute(click, env, controller.signal), /aborted|display changed/i);
    assert.deepEqual(calls, ['click baseline', 'close']);
  }
});
test('Numbered presses require exactly the approved center before animation', async () => {
  const { env } = target(true);
  let presses = 0;
  env.expectedCenter = { x: -133, y: -10 };
  env.applications = {
    control: async (_args, _signal, beforePress) => {
      await beforePress({ x: -133, y: -11 });
      presses++;
    },
  };
  await assert.rejects(
    execute({ action: 'pressControl', label: 'Add' }, env, signal(), true),
    /numbered control moved/,
  );
  assert.equal(presses, 0);
});
