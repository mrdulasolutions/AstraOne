import test from 'node:test';
import assert from 'node:assert/strict';
import { numberRequest, showNumbers } from '../src/main/numbers.js';
import { createRouter } from '../src/main/agents/router.js';
import { resolveChoice } from '../src/main/controlChoices.js';

import { fixture, run as checkControls } from '../src/main/controlTrials.js';
test('150 AX-shaped interaction cases confirm identity or stop before input', async () => {
  assert.deepEqual(await checkControls(), { cases: 150, pressed: 15 });
});

test('a scoped ID expires, cannot cross into MCP, and must refer to a current read', async () => {
  const { state, call, prepare, inspect } = fixture();
  let args = await prepare();
  state.clock += 30000;
  await assert.rejects(call(args), /changed/);
  args = await prepare();
  await inspect();
  await assert.rejects(call(args), /changed/);
  args = await prepare();
  await assert.rejects(call({ ...args, label: 'Other' }), /changed/);
  args = await prepare();
  await assert.rejects(call(args, undefined, undefined, true), /no control observation/);
  const other = await call({ action: 'inspect', app: 'Aside' }, undefined, undefined, true);
  assert.equal(other.controls[0].controlId, undefined);
  const ranked = await call({ action: 'inspect', app: 'Aside', query: 'more' });
  assert.ok(ranked.controls[0].controlId);
  assert.equal(ranked.controls[0].position, undefined);
  assert.throws(() => validate('astra.desktop', { action: 'click', x: 1, y: 1, controlId: args.controlId }));
  assert.equal(state.pressed, 0);
});

test('Show numbers excludes hidden, unsafe, disabled, clipped and indistinguishable controls', async () => {
  const { state, run } = fixture();
  state.extras = [
    { label: 'off display', position: [234, 320] },
    { label: 'disabled', enabled: false },
    { label: 'secret', protected: true },
    { label: 'password', role: 'AXSecureTextField' },
    { label: 'hidden', hidden: true },
    { label: 'a'.repeat(100) },
    { label: 'dup' },
    { label: 'dup' },
    { label: 'bad\nlabel' },
    { label: 'invisible', visible: false },
  ].map((x) => ({ ...state.row, ...x }));
  const response = await run(async (items) => {
    assert.deepEqual(items, [{ number: 1, x: -3188, y: -74, context: '' }]);
    return resolveChoice('click one', items);
  });
  assert.equal(response.text, 'Pressed number 1.');
  assert.equal(state.pressed, 1);
  assert.equal(state.read, 2);
  assert.ok(!JSON.stringify(response).includes('Reviews'));
});

test('Numbers are bounded, local, cancellable and never replayed', async () => {
  const { state, run } = fixture();
  state.extras = Array.from({ length: 15 }, (_, i) => ({
    ...state.row,
    label: 'Next ' + i,
    position: [-3000, i * 25],
  }));
  await run(async (items) => {
    assert.equal(items.length, 9);
    return resolveChoice('Hide numbers.', items);
  });
  assert.equal(state.pressed, 0);
  await assert.rejects(
    run(async () => 10),
    /Invalid number/,
  );
  await assert.rejects(
    run(async () => {
      state.anchor.identity = 'new';
      return 1;
    }),
    /Focus one window/,
  );
  await assert.rejects(
    run(async () => {
      state.row.position[1]++;
      return 1;
    }),
    /changed/,
  );
  state.landing = { x: -3188, y: -68 };
  await assert.rejects(
    run(async () => 1),
    /moved/,
  );
  assert.equal(state.pressed, 0);
  state.row.position[1]--;
  delete state.landing;
  state.unverified = true;
  assert.ok((await run(async () => 1)).needsAttention);
  assert.equal(state.pressed, 1);
  state.onLanding = () => {
    state.scope.owner = {};
  };
  await assert.rejects(
    run(async () => 1),
    /Focus one window|changed/,
  );
  assert.equal(state.pressed, 1);
});

test('only explicit requests are recognized and stale number commands never reach a model', async () => {
  assert.equal(numberRequest('Hey Astra, show numbers!'), 'show');
  assert.equal(numberRequest('Please click number two.'), 'expired');
  for (const text of ['show numbers and press 1', 'open Numbers', 'click Show more', 'click 2 links'])
    assert.equal(numberRequest(text), undefined);
  const { run, registry, controlMap, state } = fixture();
  let resolveChoice;
  const waiting = new Promise((resolve) => {
    resolveChoice = resolve;
  });
  const router = createRouter({
    registry,
    permissions: {},
    providers: {},
    getProviderApiKey: () => undefined,
    plan: assert.fail,
    awaitApproval: assert.fail,
    clearControls: controlMap.clear,
    numbered: (request, signal) =>
      run(
        async () => {
          resolveChoice();
          return new Promise((resolve) => signal.addEventListener('abort', () => resolve(null)));
        },
        signal,
        request,
      ),
  });
  const prompt = 'show numbers';
  await assert.rejects(router.run({ prompt, control: false }), /Guide/);
  await assert.rejects(router.run({ prompt, screen: { viewOnly: true } }), /view-only/);
  await assert.rejects(router.run({ prompt: 'click two' }), /Show numbers/);
  const job = router.run({ prompt });
  await waiting;
  assert.ok(router.isRunning());
  assert.ok(router.cancel());
  await assert.rejects(job, /abort/i);
  assert.equal(router.isRunning(), false);
  assert.equal(state.pressed, 0);
});
