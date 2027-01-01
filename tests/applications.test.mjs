import test from 'node:test';
import assert from 'node:assert/strict';
import commands from '../src/shared/commands.js';
import { createApplications, tabScript } from '../src/main/tools/builtins/applications.js';
import { register, execute, preview } from '../src/main/tools/builtins/desktop.js';
import { createRouter } from '../src/main/agents/router.js';
import { createRegistry } from '../src/main/tools/registry.js';

const prompt = 'Open a new tab in Aside';
const command = { action: 'newTab', app: 'Aside' };
const signal = new AbortController().signal;
const aside = 'at.studio.AsideBrowser';

test('Explicit whole commands work with dictation variants and browser aliases', () => {
  for (const phrase of [
    prompt,
    'Hey Astra, open a new tab in a side.',
    'Could you please open a tab in Aside Browser?',
    'In Aside, open a new tab',
    'Aside open a tab',
    'New tab in Aside!',
  ])
    assert.deepEqual(commands.plan(phrase), command);
  assert.deepEqual(commands.plan('Switch to Chrome'), { action: 'activateApp', app: 'Google Chrome' });
  for (const phrase of [
    'How do I open a new tab in Aside?',
    "Don't open a tab in Aside",
    prompt + ' and type',
    prompt + '\nOpen Mail',
    'open a tab in Finder',
    'open something',
    'open a tab in Aside.com',
    'open /tmp/evil.app',
  ])
    assert.equal(commands.plan(phrase), null, phrase);
});

test('Only catalog targets can generate a script, which reads no page data', () => {
  for (const app of ['Aside', 'Chrome', 'Safari', 'Edge', 'Brave']) {
    const script = tabScript(app);
    assert.match(script, /oldCount \+ 1/);
    assert.match(script, /originalWindow/);
    assert.doesNotMatch(script, /URL|title|javascript|do shell script/i);
    assert.equal(script.match(/make new tab/g).length, 1);
  }
  for (const app of ['Aside"\nend tell', 'Terminal', '__proto__', '', 123]) {
    assert.throws(() => tabScript(app));
    assert.throws(() => preview({ ...command, app }));
  }
});

function fixture({
  approve = async () => 'approve',
  bypass,
  grantSignal,
  run = async () => ({ stdout: 'verified\n' }),
} = {}) {
  const audit = [],
    calls = [],
    registry = createRegistry();
  register(registry, {
    grantSignal,
    access: () => false,
    driver: assert.fail,
    applications: createApplications({}, async (...args) => {
      calls.push(args);
      return run(...args);
    }),
  });
  const router = createRouter({
    registry,
    plan: commands.plan,
    providers: {},
    permissions: { evaluate: assert.fail },
    getProviderApiKey: assert.fail,
    awaitApproval: approve,
    bypass,
    auditLog: { record: (item) => audit.push(item) },
  });
  return { router, calls, audit };
}

test('Approved tab goes directly to Aside without frame, model, raw input or key', async () => {
  let previewText;
  const { router, calls, audit } = fixture({
    approve: async (d) => {
      previewText = d.previewText;
      return 'approve';
    },
  });
  const out = await router.run({ prompt, screen: { next: assert.fail } });
  assert.match(previewText, /verify a new tab in Aside/);
  assert.equal(out.text, 'Opened a new tab in Aside.');
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], '/usr/bin/osascript');
  assert.equal(calls[0][1][1], tabScript('Aside'));
  assert.equal(audit[0].verified, true);
  assert.equal(audit[0].approver, 'user');
});

test('Denial, guide mode and view-only sharing cannot trigger automation', async () => {
  const { router, calls, audit } = fixture({ approve: async () => 'deny' });
  await assert.rejects(router.run({ prompt }), /declined/);
  await assert.rejects(router.run({ prompt, control: false }), /Guide/);
  await assert.rejects(router.run({ prompt, screen: { viewOnly: true } }), /view-only/);
  assert.equal(calls.length, 0);
  assert.equal(audit[0].status, 'denied');
});

test('Full Bypass checks confirmation once and never retries an uncertain outcome', async () => {
  for (const [run, expected] of [
    [async () => ({ stdout: 'unconfirmed' }), /Could not verify/],
    [
      async () => {
        throw { stderr: 'private data (-1743)' };
      },
      /Automation/,
    ],
    [
      async () => {
        throw { stderr: 'private data (-10814)' };
      },
      /installed/,
    ],
    [
      async () => {
        throw Error('private data');
      },
      /Could not verify/,
    ],
  ]) {
    const { router, calls, audit } = fixture({ bypass: () => true, approve: assert.fail, run });
    await assert.rejects(router.run({ prompt }), expected);
    assert.equal(calls.length, 1);
    assert.equal(audit[0].status, 'error');
    assert.equal(audit[0].approver, 'session-bypass');
    assert.doesNotMatch(audit[0].error, /private data/);
  }
});

test('Stop and grant revocation cancel pending browser calls without reporting success', async () => {
  for (const revoke of [true, false]) {
    const grant = new AbortController();
    const { router, calls, audit } = fixture({
      bypass: () => true,
      grantSignal: () => grant.signal,
      run: async (_exe, _args, { signal }) => {
        revoke ? grant.abort() : router.cancel();
        assert.equal(signal.aborted, true);
        return { stdout: 'verified' };
      },
    });
    await assert.rejects(router.run({ prompt }), /abort/i);
    assert.equal(calls.length, 1);
    assert.equal(audit[0].status, 'error');
    assert.equal(router.isRunning(), false);
  }
});

test('Named activation checks exact foreground bundle and stops on focus loss', async () => {
  let front = 'com.apple.finder';
  const applications = createApplications({ frontBundle: () => front }, async (exe, args) => {
    assert.equal(exe, '/usr/bin/open');
    assert.deepEqual(args, ['-b', aside]);
    front = aside;
  });
  assert.equal((await applications.activate('Aside', signal)).verified, true);
  const env = {
    access: () => true,
    focused: () => false,
    applications,
    driver: () => {
      front = 'com.apple.finder';
      return { keyTap: assert.fail };
    },
  };
  await assert.rejects(execute({ action: 'key', key: 'r', app: 'Aside' }, env, signal), /lost focus/);
  await assert.rejects(applications.activate('../Aside.app', signal), /Unsupported/);
});

test('A stale launch observation gets a fresh exact bundle check, never a second open', async () => {
  const calls = [];
  const applications = createApplications({ frontBundle: () => 'com.apple.finder' }, async (exe, args) => {
    calls.push(exe);
    if (exe === '/usr/bin/open') return assert.deepEqual(args, ['-b', aside]);
    assert.equal(exe, '/usr/bin/osascript');
    assert.deepEqual(args.slice(0, 3), ['-l', 'JavaScript', '-e']);
    assert.doesNotMatch(args[3], /activate|Application\(|\.windows|\.title/);
    return { stdout: aside + '\n' };
  });
  assert.equal((await applications.activate('Aside', signal)).verified, true);
  assert.deepEqual(calls, ['/usr/bin/open', '/usr/bin/osascript']);
  assert.equal(applications.isFront('Aside'), false, 'launch proof must not authorize later input');
});

test('Foreground verification rejects a different bundle and respects stop', async () => {
  const controller = new AbortController();
  const applications = createApplications({ frontBundle: () => 'com.apple.finder' }, async (exe) => {
    if (exe === '/usr/bin/open') return;
    setTimeout(() => controller.abort(), 20);
    return { stdout: aside + '.helper' };
  });
  await assert.rejects(applications.activate('Aside', controller.signal), { name: 'AbortError' });
});

test('Named Cmd+T uses verified browser action, blind clicks are blocked', async () => {
  const applications = createApplications({}, async () => ({ stdout: 'verified' }));
  const args = { action: 'key', modifiers: ['cmd'], key: 't', app: 'Aside' };
  assert.equal((await execute(args, { applications }, signal)).verified, true);
  const registry = createRegistry();
  register(registry, { driver: assert.fail });
  await assert.rejects(
    async () =>
      registry.get('astra.desktop').handler({ action: 'click', x: 2, y: 3 }, { signal, hasScreen: false }),
    /screen sharing/,
  );
});

test('A model cannot claim a blind pointer action succeeded, even in bypass', async () => {
  const registry = createRegistry();
  register(registry, { driver: assert.fail });
  let attempts = 0;
  const router = createRouter({
    registry,
    bypass: () => true,
    providers: {
      fake: {
        requiresKey: false,
        chat: async () =>
          ++attempts === 1
            ? {
                toolCalls: [
                  { name: 'astra_desktop', id: 'click', arguments: { action: 'click', x: 12, y: 30 } },
                ],
              }
            : { text: 'Done' },
      },
    },
    permissions: {},
    awaitApproval: assert.fail,
    getProviderApiKey: () => null,
  });
  await assert.rejects(router.run({ providerId: 'fake', model: 'm', prompt: 'Click it' }), /screen sharing/);
  assert.equal(attempts, 1);
});

test('Blank → Create in Pages is one verified action, never a guessed second click', async () => {
  const blank = { action: 'newDocument', app: 'Pages' };
  for (const text of [
    'clicking on blank template in pages and then clicking create',
    'Hey Astra, in Pages, select the Blank template, then click Create.',
    'Create a blank document in Pages',
    'Open a new blank Pages document',
    'Click Blank and then click the Create button in Pages',
  ])
    assert.deepEqual(commands.plan(text), blank, text);
  for (const text of [
    "Don't create a blank document in Pages",
    'Select Blank in Pages',
    'Create a blank document in Pages and send it',
    'Create a blank document in Word',
    'How do I create a blank document in Pages?',
  ])
    assert.equal(commands.plan(text), null, text);
  assert.throws(() => preview({ ...blank, app: 'Word' }));
  assert.throws(() => preview({ ...blank, text: 'private' }));
  const prompt = 'Click the blank template in Pages and then click Create';
  const { router, calls } = fixture();
  await assert.rejects(router.run({ prompt, control: false }), /Guide/);
  await assert.rejects(router.run({ prompt, screen: { viewOnly: true } }), /view-only/);
  assert.equal(calls.length, 0);
  assert.match((await router.run({ prompt })).text, /Opened a blank document/);
  assert.equal(calls.length, 1);
  const script = calls[0][1][1];
  assert.equal(script.match(/make new document/g).length, 1);
  assert.match(script, /name is "Blank"/);
  assert.match(script, /id of document template of front document/);
  assert.doesNotMatch(script, /save|body text|do shell script/i);
  const fail = fixture({ run: async () => ({ stdout: 'unconfirmed' }) });
  await assert.rejects(fail.router.run({ prompt }), /Could not verify/);
  assert.equal(fail.calls.length, 1);
});

import { closeTabScript } from '../src/main/tools/builtins/applications.js';
test('Named controls resolve against the browser actually displaying Google', () => {
  for (const app of ['Aside', 'Google Chrome', 'Safari']) {
    const id = commands.resolve(app).id;
    for (const phrase of [
      'Click Show more',
      'Click on the Show more button in Google',
      'Tap the Show more button on Google Search',
    ]) {
      assert.deepEqual(commands.plan(phrase, id), { action: 'pressControl', app, label: 'show more' });
    }
  }
  assert.equal(commands.plan('Click Show more on Google', 'com.apple.Notes'), null);
  assert.equal(commands.plan('Click the Delete button and then close the tab', aside), null);
  assert.equal(commands.plan('Click the Next button', undefined), null);
});
test('Aside closes one active tab by ID and verifies surviving IDs without inspecting page content', async () => {
  for (const prompt of [
    'Close a tab in Aside',
    'Close the active tab in a side',
    'In Aside, close the current tab',
    'Close this tab',
  ]) {
    assert.deepEqual(commands.plan(prompt, aside), { action: 'closeTab', app: 'Aside' });
  }
  for (const phrase of [
    'Close all tabs in Aside',
    'Close the previous tab in Aside',
    'Do not close this tab',
    'Close this tab and open Mail',
    'Close this tab in Safari',
  ])
    assert.equal(commands.plan(phrase, aside), null);
  assert.throws(() => closeTabScript('TextEdit'));
  assert.throws(() => preview({ action: 'closeTab', app: 'Aside', text: 'other' }));
  const script = closeTabScript('Aside');
  assert.match(script, /close candidate/);
  assert.match(script, /activeID is not in remainingIDs/);
  assert.doesNotMatch(script, /close (win|front)|javascript|URL|title/i);
  const prompt = 'Close the current tab in Aside';
  const { router, calls } = fixture();
  await assert.rejects(router.run({ prompt, control: false }), /Guide/);
  assert.equal(calls.length, 0);
  assert.match((await router.run({ prompt })).text, /Closed the active tab/);
  assert.equal(calls[0][1][1], script);
  for (const [stdout, reason] of [
    ['last', /only tab/],
    ['changed', /changed/],
    ['unconfirmed', /verify/],
    ['empty', /No open/],
  ]) {
    const attempt = fixture({ run: async () => ({ stdout }) });
    await assert.rejects(attempt.router.run({ prompt }), reason);
    assert.equal(attempt.calls.length, 1);
  }
});

test('Model context follows a verified app activation only with shared local bypass and focus', async () => {
  const registry = createRegistry();
  let reads = 0,
    active = true;
  register(registry, {
    access: () => true,
    applications: { activate: async () => ({ verified: true }), isFront: () => active },
    bounds: () => ({ x: 0, y: 0, width: 1000, height: 1000 }),
    readControls: async (_, id) => {
      assert.equal(id, aside);
      if (++reads === 2) active = false;
      return {
        controls: [
          {
            role: 'AXButton',
            label: 'Tools',
            position: [100, 200],
            size: [80, 30],
            enabled: true,
            expanded: false,
            value: 'ignored',
          },
          { role: 'AXLink', label: 'Off-display', position: [1200, 100], size: [200, 50] },
          { role: 'AXLink', label: 'Clipped', position: [130, 200], size: [200, 1] },
        ],
      };
    },
  });
  const activate = (opts = {}) =>
    registry.get('astra.desktop').handler(
      { action: 'activateApp', app: 'Aside' },
      {
        signal,
        hasScreen: true,
        bypass: true,
        contextual: true,
        ...opts,
      },
    );
  for (const opts of [{ bypass: false }, { hasScreen: false }, { contextual: false }])
    assert.deepEqual(await activate(opts), { verified: true });
  assert.equal(reads, 0);
  const result = await activate();
  assert.equal(result.context.app, 'Aside');
  assert.equal(result.context.controls.length, 1);
  const control = result.context.controls[0];
  assert.equal(control.label, 'Tools');
  assert.equal(control.expanded, false);
  assert.equal(control.enabled, true);
  assert.equal(control.value, undefined);
  assert.ok(control.target);
  assert.deepEqual(await activate(), { verified: true });
  assert.equal(reads, 2);
});
