import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { runInNewContext } from 'node:vm';
import { setImmediate as tick, setTimeout as delay } from 'node:timers/promises';
import commands from '../src/shared/commands.js';
import { startLive } from '../src/main/providers/live.js';
import { createApplications } from '../src/main/tools/builtins/applications.js';
import { execute, validate, preview, register } from '../src/main/tools/builtins/desktop.js';
import { createRegistry } from '../src/main/tools/registry.js';
import { createRouter } from '../src/main/agents/router.js';

const id = 'example.legacy';
commands.setInstalledApps([{ name: 'Legacy Lane', id }]);
const finder = { action: 'activateApp', app: 'Finder' };
const launch = { action: 'activateApp', app: 'Legacy Lane' };
const quit = { action: 'quitApp', app: 'Legacy Lane' };
const signal = new AbortController().signal;
function session(options = {}) {
  let ws;
  const calls = [],
    messages = [],
    events = [];
  class Socket extends EventEmitter {
    constructor() {
      super();
      ws = this;
      this.readyState = 1;
    }
    send(value) {
      messages.push(JSON.parse(value));
    }
    terminate() {}
  }
  const live = startLive({
    Socket,
    apiKey: 'test',
    model: 'test',
    control: true,
    share: true,
    currentApp: () => id,
    emit: (e) => events.push(e),
    useTool: async (tool, args, signal) => {
      signal.throwIfAborted();
      assert.equal(tool, 'astra.desktop');
      validate(tool, args);
      calls.push(args);
      return { verified: true, message: 'Verified' };
    },
    ...options,
  });
  const receive = (packet) => ws.emit('message', Buffer.from(JSON.stringify(packet)));
  const text = (t) => receive({ serverContent: { inputTranscription: { text: t } } });
  const tool = (args) => receive({ toolCall: { functionCalls: [{ name: 'astra_desktop', args, id: '1' }] } });
  const end = () => receive({ serverContent: { turnComplete: true } });
  ws.emit('open');
  receive({ setupComplete: {} });
  return { live, calls, messages, events, receive, text, tool, end };
}
test('Finder is an app and named Finder destinations are still folders', () => {
  for (const t of [
    'Hey Astra open Finder',
    'Hey, Astra, open the Finder.',
    'Show Finder',
    'Go to the finder',
    'Open a Finder window',
  ]) {
    assert.deepEqual(commands.plan(t, id), finder, t);
  }
  assert.equal(commands.plan('open downloads in Finder', id).action, 'openFolder');
  assert.equal(commands.plan('close the current tab in Aside', id).action, 'closeTab');
});
test('Finder needs a visible window even if it already owns the desktop and AX is stale', async () => {
  const native = { frontBundle: () => 'com.apple.finder', windowAnchor: () => null };
  const calls = [];
  const applications = createApplications(native, async (exe, args) => {
    calls.push(exe);
    if (exe === '/usr/bin/open') return assert.deepEqual(args, ['-b', 'com.apple.finder']);
    const frontmostApplication = { bundleIdentifier: 'com.apple.finder', processIdentifier: 87 };
    const $ = {
      NSWorkspace: { sharedWorkspace: { frontmostApplication } },
      kCGWindowListOptionOnScreenOnly: 1,
      kCGWindowListExcludeDesktopElements: 16,
    };
    const ObjC = { import() {}, unwrap: (x) => x, deepUnwrap: (x) => x, castRefToObject: (x) => x };
    const probe = (pid, layer, alpha) => {
      const row = {
        kCGWindowOwnerPID: { intValue: pid },
        kCGWindowLayer: { intValue: layer },
        kCGWindowAlpha: { doubleValue: alpha },
        kCGWindowBounds: { Width: 500, Height: 300 },
      };
      $.CGWindowListCopyWindowInfo = (flags) => {
        assert.equal(flags, 17);
        return { count: '1', objectAtIndex: () => ({ objectForKey: (key) => row[key] }) };
      };
      return runInNewContext(args[3] + '\nrun()', { $, ObjC });
    };
    assert.equal(probe(99, 0, 1), '');
    assert.equal(probe(87, -1, 1), '');
    assert.equal(probe(87, 0, 0), '');
    return { stdout: probe(87, 0, 1) };
  });
  assert.equal((await applications.activate('Finder', signal)).verified, true);
  assert.deepEqual(calls, ['/usr/bin/open', '/usr/bin/osascript']);
});
test('Only a local close command can quit the named process, never an untrusted object', async () => {
  for (const text of [
    'close the Legacy Lane app',
    'quit Legacy Lane',
    'Hey Astra, close the app.',
    'exit this application',
  ]) {
    const op = commands.plan(text, id);
    assert.deepEqual(op, quit);
    assert.match(preview(op), /Quit Legacy Lane/);
    assert.throws(() => validate('astra.desktop', { ...op }), /exact local/);
    const applications = createApplications({}, async (exe, args) => {
      assert.equal(exe, '/usr/bin/osascript');
      assert.equal(args[4], id);
      assert.equal(args[5], /Legacy/.test(text) ? 'named' : 'current');
      assert.doesNotMatch(args[3], /forceTerminate|keystroke|kill/);
      return { stdout: 'closed' };
    });
    assert.ok((await execute(op, { applications }, signal)).verified);
  }
  for (const text of [
    'quit Finder',
    'force quit Legacy Lane',
    'close all apps',
    'close it',
    'quit Legacy Lane and open Notes',
  ])
    assert.notEqual(commands.plan(text, id)?.action, 'quitApp');
});
test('Standard voice commands also go through the local approval and audit path without a model', async () => {
  const registry = createRegistry(),
    previews = [],
    audit = [];
  let front = 'com.apple.finder';
  const applications = createApplications({ frontBundle: () => front }, async (exe, args) => {
    if (exe === '/usr/bin/open') {
      assert.deepEqual(args, ['-b', front === id ? 'com.apple.finder' : id]);
      front = args[1];
      return {};
    }
    assert.equal(exe, '/usr/bin/osascript');
    assert.deepEqual(args.slice(4), [id, 'current']);
    front = 'com.apple.finder';
    return { stdout: 'closed' };
  });
  register(registry, { applications, access: () => false, driver: assert.fail });
  const router = createRouter({
    registry,
    plan: (prompt) => commands.plan(prompt, front),
    providers: {},
    getProviderApiKey: assert.fail,
    permissions: { evaluate: assert.fail },
    awaitApproval: async (descriptor) => {
      previews.push(descriptor.previewText);
      return 'approve';
    },
    auditLog: { record: (item) => audit.push(item) },
  });
  for (const prompt of ['Hey Astra, open the Legacy Lane app', 'Close this app', 'Show Finder']) {
    await router.run({ prompt, screen: { next: assert.fail } });
  }
  assert.equal(previews.length, 3);
  assert.match(previews[1], /Quit Legacy Lane/);
  assert.deepEqual(
    audit.map((x) => x.action),
    ['activateApp', 'quitApp', 'activateApp'],
  );
  assert.ok(audit.every((x) => x.verified));
});
test('The macOS quit script handles JXA string counts and activation policies', async () => {
  const op = commands.plan('close this app', id);
  let sent = 0;
  const app = {
    activationPolicy: '0',
    processIdentifier: 123,
    get terminate() {
      sent++;
      return true;
    },
  };
  const $ = {
    NSWorkspace: { sharedWorkspace: { frontmostApplication: app } },
    NSRunningApplication: {
      runningApplicationsWithBundleIdentifier: () => ({ count: sent ? '0' : '1', objectAtIndex: () => app }),
    },
  };
  const applications = createApplications({}, async (_, args) => ({
    stdout: runInNewContext(args[3] + '\nrun(argv)', {
      $,
      ObjC: { import() {} },
      delay() {},
      argv: args.slice(4),
    }),
  }));
  assert.equal((await applications.quit(op, signal)).verified, true);
  assert.equal(sent, 1);
});
test('A save prompt stays pending and changed focus or duplicate processes refuse to quit', async () => {
  const op = commands.plan('close this app', id);
  for (const stdout of ['changed', 'ambiguous', 'pending']) {
    const applications = createApplications({}, async () => ({ stdout }));
    const result = applications.quit(op, signal);
    if (stdout === 'pending') assert.equal((await result).verified, false);
    else await assert.rejects(result, /Focus changed|Multiple copies/);
  }
});
test('Live maps wrong tool guesses to the complete app request once per turn', async (t) => {
  for (const [prompt, guess, expected] of [
    ['Open the Finder.', { action: 'openFolder', path: '/Finder' }, finder],
    ['Open Legacy Lane', { action: 'key', key: 'space', modifiers: ['cmd'] }, launch],
    ['Hey Astra, close the app', { action: 'key', key: 'w', modifiers: ['cmd'] }, quit],
    ['Quit Legacy Lane', { action: 'key', key: 'q', modifiers: ['cmd'] }, quit],
  ]) {
    const s = session();
    t.after(() => s.live.stop());
    s.text(prompt.slice(0, 5));
    s.text(prompt.slice(5));
    s.tool(guess);
    await tick();
    assert.deepEqual(s.calls, [expected]);
    s.tool(guess);
    await delay(150);
    s.live.input('video', [1]);
    await tick();
    await tick();
    s.end();
    await tick();
    assert.deepEqual(s.calls, [expected]);
  }
});
test('Live app-only turn with no proposed tool runs after completion, never on partial audio', async (t) => {
  const s = session();
  t.after(() => s.live.stop());
  s.text('Hey Astra, open the Legacy Lane app');
  await tick();
  assert.equal(s.calls.length, 0);
  s.end();
  await tick();
  assert.deepEqual(s.calls, [launch]);
  s.text('Close the app');
  s.receive({ serverContent: { interrupted: true } });
  s.end();
  await tick();
  assert.deepEqual(s.calls, [launch]);
  s.text('open the finder');
  s.end();
  await tick();
  assert.deepEqual(s.calls, [launch, finder]);
});
test('A denial is final even if the turn ends before the proposed app tool runs', async (t) => {
  let attempts = 0;
  const s = session({
    useTool: async () => {
      attempts++;
      throw Error('Action denied');
    },
  });
  t.after(() => s.live.stop());
  s.text('Quit Legacy Lane');
  s.tool({ action: 'key', key: 'q', modifiers: ['cmd'] });
  s.end();
  await tick();
  assert.equal(attempts, 1);
});
test('Live holds a guessed Spotlight shortcut when only the wake word has arrived', async (t) => {
  const s = session();
  t.after(() => s.live.stop());
  s.text('Hey ');
  s.tool({ action: 'key', key: 'space', modifiers: ['cmd'] });
  await delay(35);
  assert.deepEqual(s.calls, []);
  s.text('Astra, open the Legacy Lane app');
  await delay(280);
  assert.deepEqual(s.calls, [launch]);
});
test('A late transcript can still resolve a discarded early tool at turn completion', async (t) => {
  const s = session();
  t.after(() => s.live.stop());
  s.text('Hey ');
  s.tool({ action: 'key', key: 'space', modifiers: ['cmd'] });
  await delay(300);
  assert.deepEqual(s.calls, []);
  s.text('Astra, open the Legacy Lane app');
  s.end();
  await tick();
  assert.deepEqual(s.calls, [launch]);
});
test('Live waits for a late Finder transcript before dispatching a proposed path', async (t) => {
  for (const prefix of ['', 'Open the ']) {
    const s = session();
    t.after(() => s.live.stop());
    if (prefix) s.text(prefix);
    s.tool({ action: 'openFolder', path: '/Finder' });
    await tick();
    s.text('Open the Finder'.slice(prefix.length));
    await delay(290);
    assert.deepEqual(s.calls, [finder]);
  }
});
test('No fallback in view-only, voice-only, guide mode or for unrelated requests', async (t) => {
  for (const options of [{ control: false }, { share: false }, { viewOnly: true }, {}]) {
    const s = session(options);
    t.after(() => s.live.stop());
    for (const text of Object.keys(options).length
      ? ['Open Finder', 'Quit Legacy Lane']
      : ['Where is Finder?', 'Open the Legacy Lane folder on the Desktop', 'Do not open Finder']) {
      s.text(text);
      s.end();
      await tick();
    }
    assert.deepEqual(s.calls, []);
  }
});
