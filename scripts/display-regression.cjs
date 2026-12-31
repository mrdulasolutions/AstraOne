'use strict';
// Run from mac-regression.cjs so that focus is restored even on failure.
const { execFileSync, spawn } = require('node:child_process');
const assert = require('node:assert/strict');
const { setTimeout: wait } = require('node:timers/promises');
const fs = require('node:fs/promises');
const path = require('node:path');
const native = require('../src/main/access.node');
const commands = require('../src/shared/commands');
const { createAwareness } = require('../src/main/awareness');
const { displayLayout } = require('../src/main/displayLayout');
const { planDisplayPress, pinFor } = require('../src/main/displayPress');
const { execute } = require('../src/main/tools/builtins/desktop');
const { createApplications } = require('../src/main/tools/builtins/applications');
async function until(check, label) {
  for (let i = 0; i < 65; i++) {
    if (check()) return;
    await wait(100);
  }
  throw Error('Could not confirm ' + label);
}
async function run() {
  const screens = JSON.parse(
    execFileSync(require('electron'), [path.join(__dirname, 'browser-actions-smoke.cjs'), '--displays'], {
      encoding: 'utf8',
      timeout: 10000,
    }),
  ).sort((a, b) => a.bounds.x - b.bounds.x);
  if (screens.length !== 2 || screens[0].bounds.x === screens[1].bounds.x)
    throw Error('Connect two side-by-side displays for this regression.');
  const dir = await fs.mkdtemp(path.join(require('node:os').tmpdir(), 'astra-fixture-'));
  const fixtures = [],
    awareness = createAwareness();
  const owner = { signal: AbortSignal.timeout(40000) };
  const scope = {
    owner,
    bounds: displayLayout(
      screens.map((d) => d.id),
      screens,
    ),
  };
  try {
    const binary = path.join(dir, 'fixture');
    execFileSync('xcrun', ['swiftc', path.join(__dirname, 'display-fixture.swift'), '-o', binary], {
      timeout: 30000,
    });
    for (const [i, display] of screens.entries()) {
      const name = 'AstraTest' + i,
        id = 'local.astra.test' + process.pid + '.screen' + i;
      const contents = path.join(dir, name + '.app', 'Contents');
      const file = path.join(contents, 'MacOS', 'fixture');
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.copyFile(binary, file);
      await fs.writeFile(
        path.join(contents, 'Info.plist'),
        '<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>' +
          id +
          '</string><key>CFBundleName</key><string>' +
          name +
          '</string><key>CFBundleExecutable</key><string>fixture</string><key>CFBundlePackageType</key><string>APPL</string></dict></plist>',
      );
      execFileSync('codesign', ['--force', '--sign', '-', path.dirname(contents)], { stdio: 'pipe' });
      const child = spawn(file, [String(display.id), i ? 'Save Changes' : 'Copy Link'], {
        stdio: ['ignore', 'pipe', 'inherit'],
      });
      const fixture = {
        child,
        id,
        name,
        display,
        events: '',
        exit: new Promise((resolve) => child.once('exit', resolve)),
      };
      child.stdout.on('data', (b) => (fixture.events += b));
      fixtures.push(fixture);
      await wait(700);
      await until(
        () => native.displayWindow(display.bounds)?.identity.startsWith(child.pid + ':'),
        'fixture on display ' + display.id,
      );
      console.log('Ready', display.bounds.width, 'scale', display.scaleFactor);
    }
    commands.setInstalledApps(fixtures.map(({ id, name }) => ({ id, name })));
    const check = () => {
      for (const { id, child, display } of fixtures) {
        const win = native.displayWindow(display.bounds);
        assert.ok(win?.identity.startsWith(child.pid + ':') && win.bundle === id, 'The test window changed');
      }
    };
    const deps = {
      screens: () => screens,
      getScope: () => scope,
      currentApp: native.frontBundle,
      native,
      awareness,
    };
    const plan = (text) => planDisplayPress(commands.displayPress(text, native.frontBundle()), deps);
    const env = {
      applications: createApplications(native, () => assert.fail('Unexpected app launch')),
      access: () => native.canPost(),
      focused: () => false,
      bounds: () => scope.bounds,
      windowAnchor: native.windowAnchor,
      assertTarget: check,
    };
    async function press(text, i, label, verified) {
      check();
      const args = plan(text),
        pin = pinFor(args);
      assert.equal(pin.app.id, fixtures[i].id);
      assert.equal(pin.displayId, screens[i].id);
      const events = fixtures.map((f) => f.events);
      const result = await execute(args, env, AbortSignal.timeout(9000), true);
      await wait(130);
      events[i] += label + '\n';
      assert.deepEqual(
        fixtures.map((f) => f.events),
        events,
      );
      assert.equal(!!result.verified, verified);
      console.log('PASS', text, verified ? 'verified' : 'outcome unconfirmed');
    }
    await wait(400);
    check();
    await awareness.tick(scope);
    assert.throws(() => plan('click show more'), /multiple displays/);
    console.log('PASS duplicate across displays refused');
    await press('click copy link', 0, 'Copy Link', true);
    await press('click show more on the right screen', 1, 'Show More', true);
    await press('click show more on the left screen', 0, 'Show More', true);
    scope.bounds = screens[1].bounds;
    await press('click save changes', 1, 'Save Changes', true);
    await press('click begin review', 1, 'Begin Review', false);
  } finally {
    awareness.clear();
    for (const f of fixtures) {
      if (f.child.exitCode === null && !f.child.signalCode) f.child.kill();
      await f.exit;
    }
    await fs.rm(dir, { recursive: true, force: true });
  }
}
run().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
