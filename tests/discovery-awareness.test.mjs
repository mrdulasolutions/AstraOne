import test from 'node:test';
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { createIndex } from '../src/main/appIndex.js';
import { createAwareness, key } from '../src/main/awareness.js';
import { planDisplayPress, pinFor } from '../src/main/displayPress.js';

test('incremental discovery refreshes only affected bundles and merges running apps', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'astra-catalog-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  let changed,
    closed = false,
    rows = [],
    running = [],
    reads = [];
  const index = createIndex({
    roots: [root],
    debounce: 5,
    watch: (_, opts, callback) => {
      assert.ok(opts.recursive);
      changed = callback;
      return {
        on() {},
        close() {
          closed = true;
        },
      };
    },
    native: {
      runningApps: () => running,
      bundleInfo: (p) => {
        const name = path.basename(p, '.app');
        reads.push(name);
        return { name, id: 'test.' + name };
      },
    },
    publish: (value) => {
      rows = value.map((r) => r.name);
    },
  });
  t.after(() => index.stop());
  const make = (dir) => fs.mkdir(path.join(root, dir), { recursive: true });
  for (const dir of ['One.app/Inside.app', '.hidden/Private.app', 'Helper.xpc/Agent.app', 'Tools/Two.app'])
    await make(dir);
  await fs.symlink(path.join(root, 'One.app'), path.join(root, 'Link.app'));
  await index.start();
  assert.deepEqual(rows, ['One', 'Two']);
  assert.equal(index.status().watching, 1);
  assert.ok(index.status().lastScan);
  reads = [];
  await make('Tools/Three.app');
  for (const p of [
    'Tools/Three.app/Contents/Info.plist',
    'Tools/Three.app',
    '.hidden/Private.app',
    'Helper.xpc/Agent.app',
    '../Outside.app',
  ])
    changed('rename', p);
  async function waitFor(predicate) {
    for (let i = 0; i < 100 && !predicate(); i++) await delay(10);
    assert.ok(predicate());
  }
  await waitFor(() => rows.includes('Three'));
  assert.deepEqual(reads, ['Three']);
  await fs.rm(path.join(root, 'Tools'), { recursive: true });
  changed('rename', 'Tools');
  await waitFor(() => rows.length === 1);
  running = [
    { id: 'test.Open', name: 'Open' },
    { id: 'test.One', name: 'One' },
  ];
  index.live();
  assert.deepEqual(rows, ['One', 'Open']);
  running = [];
  index.live();
  await make('New.app');
  await index.refresh();
  assert.deepEqual(rows, ['New', 'One']);
  index.stop();
  assert.ok(closed);
  changed('rename', 'One.app');
  await index.refresh();
  assert.deepEqual(rows, ['New', 'One']);
});

const screens = [
  { id: 1, bounds: { x: -3440, y: 20, width: 3440, height: 1440 } },
  { id: 2, bounds: { x: 0, y: 0, width: 1728, height: 1117 } },
];
test(
  'macOS detects an app install and removal without a full rescan',
  { skip: process.platform !== 'darwin' || !existsSync(new URL('../src/main/access.node', import.meta.url)) },
  async (t) => {
    const require = createRequire(import.meta.url);
    const native = require('../src/main/access.node');
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'astra-index-'));
    const root = await fs.realpath(dir);
    let current = [];
    const index = createIndex({
      roots: [root],
      native: { bundleInfo: native.bundleInfo },
      publish: (apps) => {
        current = apps;
      },
    });
    t.after(async () => {
      index.stop();
      await fs.rm(root, { recursive: true, force: true });
    });
    const bundle = path.join(root, 'Tools', 'DiscoveryExample.app');
    async function expect(present) {
      for (let i = 0; i < 80; i++) {
        if (current.some((x) => x.id === 'test.astra.discovery' && x.name === 'DiscoveryExample') === present)
          return;
        await delay(100);
      }
      assert.fail('No change from macOS file events');
    }
    await index.start();
    assert.equal(index.status().watching, 1);
    await fs.mkdir(path.join(bundle, 'Contents'), { recursive: true });
    await fs.writeFile(
      path.join(bundle, 'Contents', 'Info.plist'),
      '<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>test.astra.discovery</string></dict></plist>',
    );
    await expect(true);
    await fs.rm(bundle, { recursive: true });
    await expect(false);
  },
);
const bounds = { displays: screens.map(({ id, bounds }) => ({ id, ...bounds })) };
const native = {
  displayWindow: (area) => ({ identity: area.x ? 'left' : 'right', bundle: area.x ? 'test.A' : 'test.B' }),
};
test('an unqualified request selects only the unique match, pinned to an unchanged shared window', async () => {
  let now = 1,
    duplicate = false,
    partial = false;
  const scope = { bounds, owner: {} };
  const awareness = createAwareness({
    now: () => now,
    read: async (areas, salt) =>
      areas.map((area) => ({
        area,
        identity: native.displayWindow(area).identity,
        partial,
        labels: area.id === 1 || duplicate ? [key('View   Report', salt)] : [],
      })),
  });
  const find = () => awareness.find('view report', scope, native);
  await awareness.tick(scope);
  const args = planDisplayPress(
    { label: 'view report', frontId: 'test.B' },
    { screens: () => screens, getScope: () => scope, native, currentApp: () => 'test.B', awareness },
  );
  const pin = pinFor(args);
  assert.equal(pin.displayId, 1);
  pin.assertTarget();
  assert.throws(() => awareness.find('view report', scope, { displayWindow: () => null }), /display changed/);
  assert.equal(awareness.find('view report', { bounds, owner: {} }, native), undefined);
  now += 1700;
  duplicate = true;
  await awareness.tick(scope);
  assert.throws(find, /multiple displays/);
  now += 1700;
  partial = true;
  await awareness.tick(scope);
  assert.equal(find(), undefined);
  now += 1700;
  partial = duplicate = false;
  await awareness.tick(scope);
  assert.equal(find().id, 1);
  now += 3500;
  assert.equal(find(), undefined);
  scope.owner = {};
  assert.throws(() => pin.assertTarget(), /selection changed/);
});
test('cancelled or view-only sessions cannot repopulate awareness', async () => {
  let finish,
    calls = 0;
  const scope = { owner: {}, bounds };
  const a = createAwareness({
    read: (areas, salt) =>
      new Promise((resolve) => {
        calls++;
        finish = () => resolve(areas.map((area) => ({ area, labels: [key('Open', salt)] })));
      }),
  });
  const pending = a.tick(scope);
  a.clear();
  finish();
  await pending;
  assert.equal(a.find('Open', scope, native), undefined);
  await a.tick({ owner: { viewOnly: true }, bounds });
  assert.equal(calls, 1);
});
