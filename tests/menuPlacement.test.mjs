import test from 'node:test';
import assert from 'node:assert/strict';
import { menuAnchor, menuBounds } from '../src/main/menuPlacement.js';
import { geometrySnapshot, captureChanged } from '../src/main/displayLayout.js';

const retina = {
  id: 1,
  scaleFactor: 2,
  bounds: { x: 0, y: 0, width: 1728, height: 1117 },
  workArea: { x: 0, y: 38, width: 1728, height: 1040 },
};
const wide = {
  id: 2,
  scaleFactor: 1,
  bounds: { x: -3440, y: -200, width: 3440, height: 1440 },
  workArea: { x: -3440, y: -176, width: 3440, height: 1400 },
};
const monitors = [retina, wide];
const staleTray = { x: 1200, y: 0, width: 130, height: 24 };
const panel = { width: 432, height: 420 };

test('Actual tray click wins over a stale status item on a different Space', () => {
  const pinned = menuAnchor(monitors, { x: -680, y: -190 }, staleTray, 1);
  assert.equal(pinned.id, 2);
  const bounds = menuBounds(wide, pinned, panel);
  assert.deepEqual(bounds, { x: -896, y: -166, ...panel });
  const settings = menuBounds(wide, pinned, { settings: true, width: 790, height: 634 });
  assert.equal(settings.x, -2115);
  assert.equal(menuBounds(wide, pinned, { ...panel, height: 900 }).x, bounds.x);
  const moved = { ...wide, bounds: { ...wide.bounds, x: 1728 }, workArea: { ...wide.workArea, x: 1728 } };
  assert.equal(menuBounds(moved, pinned, panel).x, bounds.x + 5168);
});

test('Panel honors a manual move, clamps at edges and falls back on disconnect', () => {
  const pin = menuAnchor([retina], { x: -680, y: -190 }, null, 2);
  assert.equal(pin.id, 1);
  const manual = menuBounds(retina, pin, panel, { x: 120, y: 220, width: 432 });
  assert.deepEqual(manual, { ...panel, x: 120, y: 220 });
  const edge = menuAnchor([retina], { x: 1720, y: 10 }, null, 1);
  assert.deepEqual(menuBounds(retina, edge, { width: 432, height: 1100 }), {
    x: 1296,
    y: 38,
    width: 432,
    height: 1040,
  });
});

test('Display id, bounds, rotation and density govern the active capture, independent of work area or order', () => {
  const initial = geometrySnapshot(monitors);
  const single = { scope: 'primary', displayId: 1 };
  const all = { scope: 'all' };
  const check = (screens, spec) => captureChanged(initial, geometrySnapshot(screens), spec);
  assert.equal(check([wide, { ...retina, workArea: retina.bounds }], all), false);
  assert.equal(check([retina], single), false);
  assert.equal(check([retina], all), true);
  assert.equal(check([wide], single), true);
  assert.equal(check([retina, { ...wide, id: 3 }], all), true);
  for (const patch of [
    { rotation: 90 },
    { scaleFactor: 1 },
    { bounds: { ...retina.bounds, x: 12 } },
    { bounds: { ...retina.bounds, width: 1512 } },
  ]) {
    const next = [{ ...retina, ...patch }, wide];
    assert.equal(check(next, all), true);
    assert.equal(check(next, single), true);
  }
});
