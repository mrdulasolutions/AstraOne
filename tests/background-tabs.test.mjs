import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createApplications,
  tabScript,
  selectTabScript,
  closeTabScript,
} from '../src/main/tools/builtins/applications.js';
import { execute, preview, register, validate } from '../src/main/tools/builtins/desktop.js';
import { createRegistry } from '../src/main/tools/registry.js';

const signal = new AbortController().signal;
const area = { x: -1600, y: 0, width: 1600, height: 900 };
const other = { x: 0, y: -200, width: 1500, height: 900 };
const background = { app: 'Aside', background: true };
const open = { action: 'newTab', ...background };
const select = { action: 'selectTab', tab: '2', ...background };
const close = { action: 'closeTab', ...background };
const aside = 'at.studio.AsideBrowser';

function fixture(run = async () => ({ stdout: 'verified' })) {
  const state = { front: 'com.apple.Notes', scope: { owner: {}, bounds: { ...area } }, calls: [] };
  const current = () => state.front;
  state.env = {
    currentApp: current,
    tabScope: () => state.scope,
    windowAnchor: () => ({ x: -400, y: 50 }),
    driver: assert.fail,
    access: () => true,
    readControls: assert.fail,
    applications: createApplications({ frontBundle: current }, async (exe, args, opts) => {
      assert.equal(exe, '/usr/bin/osascript');
      state.calls.push(args[1]);
      return run(state, opts.signal);
    }),
  };
  return state;
}

test('Background scripts pin the only existing window and check the exact ID transition without activation', () => {
  for (const app of ['Aside', 'Google Chrome', 'Brave', 'Edge']) {
    const layout = { displays: [area, other] };
    for (const [script, operation] of [
      [tabScript(app, layout, true), /make new tab/g],
      [selectTabScript(app, 'next', layout, true), /set active tab index of win to/g],
      [closeTabScript(app, layout, true), /close candidate/g],
    ]) {
      assert.doesNotMatch(script, /activate|make new window|keystroke|title|URL|javascript|do shell script/i);
      assert.match(script, /is not running then return "empty"/);
      assert.match(script, /frontmost is not false/);
      assert.match(script, /window id originalWindow/);
      assert.match(script, /minimized of win/);
      assert.match(script, /visible of win is false/);
      assert.match(script, /count of windows\) is not 1/);
      assert.match(script, /bounds of win is not originalBounds/);
      assert.match(script, /leftX < -1600/);
      assert.match(script, /rightX > 1500/);
      assert.match(script, /id of every tab of win/);
      assert.equal(script.match(operation).length, 1);
      const verification = script.slice(script.indexOf('repeat with attempt'));
      assert.match(verification, /remainingIDs/);
      assert.doesNotMatch(verification, operation);
    }
  }
  assert.throws(() => tabScript('Safari', area, true));
  assert.throws(() => selectTabScript('Chrome', '3', { displays: [] }, true));
  assert.throws(() => closeTabScript('Aside', undefined, true));
});

test('Only named Chromium tab requests accept explicit background scope', async () => {
  for (const args of [open, select, close]) {
    assert.match(preview(args), /background/);
    const state = fixture();
    const result = await execute(args, state.env, signal);
    assert.equal(result.verified, true);
    assert.equal(result.background, true);
    assert.equal(state.calls.length, 1);
    assert.doesNotMatch(state.calls[0], /activate|make new window/);
  }
  for (const args of [
    { ...select, app: undefined },
    { ...open, app: 'Safari' },
    { ...open, background: 'true' },
    { ...close, tab: '1' },
    { ...open, text: 'ignored' },
    { action: 'key', key: 't', ...background },
    { action: 'activateApp', ...background },
  ])
    assert.throws(() => validate('astra.desktop', args));
});

test('A background target cannot be the active app behind the menu and cannot use unverifiable scope', async () => {
  for (const prepare of [
    (state) => {
      state.front = aside;
    },
    (state) => {
      state.env.currentApp = () => aside;
    },
    (state) => {
      state.scope = null;
    },
    (state) => {
      state.scope.owner.signal = AbortSignal.abort();
    },
    (state) => {
      state.scope.bounds = { ...area, width: 0 };
    },
    (state) => {
      state.front = '';
    },
  ]) {
    const state = fixture();
    prepare(state);
    await assert.rejects(execute(open, state.env, signal));
    assert.equal(state.calls.length, 0);
  }
});

test('Focus shifts, scope replacement and layout drift invalidate a late success', async () => {
  for (const change of [
    (state) => {
      state.front = 'com.apple.finder';
    },
    (state) => {
      state.scope.owner = {};
    },
    (state) => {
      state.scope.bounds.height--;
    },
    (state) => {
      state.scope = null;
    },
  ]) {
    const state = fixture(async (state) => {
      change(state);
      return { stdout: 'verified' };
    });
    const result = await execute(select, state.env, signal);
    assert.equal(result.verified, false);
    assert.match(result.message, /changed/);
    assert.equal(state.calls.length, 1);
  }
});

test('Losing focus interrupts a pending call and a concurrent relative action is never queued', async () => {
  const state = fixture(
    (_state, stop) =>
      new Promise((resolve, reject) => {
        stop.addEventListener('abort', () => reject(stop.reason), { once: true });
      }),
  );
  const pending = execute(select, state.env, AbortSignal.timeout(2000));
  await assert.rejects(execute(close, state.env, signal), /already running/);
  state.front = 'com.apple.finder';
  assert.equal((await pending).verified, false);
  assert.equal(state.calls.length, 1);
});

test('No retry or AX inspection follows an unconfirmed result, including a timed-out close', async () => {
  for (const action of [open, select, close]) {
    for (const stdout of ['uncertain', 'unverified']) {
      const state = fixture(async () => ({ stdout }));
      const registry = createRegistry();
      register(registry, state.env);
      const result = await registry
        .get('astra.desktop')
        .handler(action, { signal, hasScreen: true, bypass: true, contextual: true });
      assert.equal(result.verified, false);
      assert.equal(result.dispatched, stdout === 'unverified' ? action.action : undefined);
      assert.doesNotMatch(result.message, /Selected|Opened|Closed/);
      assert.equal(state.calls.length, 1);
    }
  }
});

test('An automatic background operation remains independent, while an active browser keeps foreground semantics', async () => {
  const state = fixture();
  const args = { action: 'newTab', app: 'Aside' };
  assert.equal((await execute(args, state.env, signal)).background, true);
  state.front = aside;
  const result = await execute(args, state.env, signal);
  assert.equal(result.verified, true);
  assert.equal(result.background, undefined);
  assert.match(state.calls[1], /frontmost is not true/);
});

test('Pinned targets are rechecked after app activation and before the AX press lands', async () => {
  for (const args of [
    { action: 'key', app: 'Aside', key: 'b', modifiers: ['cmd'] },
    { action: 'fillField', app: 'Aside', label: 'Name', text: 'Example' },
    { action: 'pressControl', app: 'Aside', label: 'More' },
    select,
  ]) {
    const registry = createRegistry();
    let stale = false;
    const env = {
      focused: () => false,
      access: () => true,
      driver: assert.fail,
      applications: {
        isFront: () => true,
        activate: async () => {
          if (args.action !== 'pressControl') stale = true;
        },
        control: async (_args, _signal, beforePress) => {
          if (!beforePress) assert.fail();
          await beforePress({ x: 200, y: 60 });
          assert.fail();
        },
        selectTab: assert.fail,
      },
      actionPointer: {
        begin: () => {
          if (args === select || args.action === 'pressControl') stale = true;
          return { landed: Promise.resolve(), finish: () => {} };
        },
      },
    };
    register(registry, env);
    const assertTarget = () => {
      if (stale) throw Error('stale');
    };
    await assert.rejects(registry.get('astra.desktop').handler(args, { signal, assertTarget }), /stale/);
  }
});

test('A missing background AX window still requires in-browser scope verification', async () => {
  const state = fixture();
  state.env.windowAnchor = () => null;
  state.env.displayArea = () => area;
  await execute(select, state.env, signal);
  assert.match(state.calls[0], /leftX < -1600/);
  const safari = fixture();
  await assert.rejects(execute({ action: 'newTab', app: 'Safari' }, safari.env, signal), /front/);
  assert.equal(safari.calls.length, 0);
  const script = tabScript('Safari', area);
  assert.doesNotMatch(script, /activate|make new document/);
  assert.match(script, /miniaturized of win/);
});

test('Background tab commands pass from local parsing through the registered handler', async () => {
  const { default: commands } = await import('../src/shared/commands.js');
  for (const [prompt, expected] of [
    ['Open a new tab in Aside in the background', open],
    ['Select the second tab in Aside without switching apps', select],
    ['Close the current tab in Aside in the background', close],
  ]) {
    const args = commands.plan(prompt, 'com.apple.Notes');
    assert.deepEqual(args, expected);
    const state = fixture();
    const registry = createRegistry();
    register(registry, state.env);
    const result = await registry.get('astra.desktop').handler(args, { signal });
    assert.equal(result.verified, true);
    assert.equal(result.background, true);
  }
});

test('Stop takes precedence over any late browser reply', async () => {
  const user = new AbortController();
  const state = fixture(async (_, stop) => {
    user.abort();
    assert.equal(stop.aborted, true);
    return { stdout: 'verified' };
  });
  await assert.rejects(execute(close, state.env, user.signal), /abort/i);
  assert.equal(state.calls.length, 1);
});
