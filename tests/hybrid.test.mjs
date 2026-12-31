import test from 'node:test';
import assert from 'node:assert/strict';
import { match, surface, locate } from '../src/main/hybrid.js';

const row = { role: 'AXButton', label: '', enabled: true, position: [-930, 110], size: [100, 30] };
const item = {
  label: '  Review File ',
  confidence: 0.96,
  displayId: 3,
  position: [-920, 117],
  size: [75, 16],
};
const display = { id: 3, x: -1000, y: 50 };
const expected = { x: -930, y: 110, width: 100, height: 30 };
function fixture() {
  const width = 250,
    height = 100;
  const pixels = new Uint8Array(width * height * 4).fill(255);
  for (let y = 20; y < 80; y++) pixels.fill(0, (y * width + 20) * 4, (y * width + 220) * 4);
  return { width, height, x: 120, y: 100, scaleX: 0.5, scaleY: 0.5, pixels: pixels.buffer };
}
test('visual edges map through scaled crops on a negative-origin display', () => {
  const frame = fixture();
  assert.ok(surface(frame, display, row));
  assert.equal(surface({ ...frame, x: 140 }, display, row), false);
  new Uint8Array(frame.pixels).fill(255);
  assert.equal(surface(frame, display, row), false);
});
test('hybrid evidence must be fresh, visible, unique, confident and enabled', () => {
  function check(control = {}, text = {}, snapshot = {}, vision = {}, edge = true) {
    const c = { ...row, ...control };
    return match(
      { controls: [c], ...snapshot },
      { items: [{ ...item, ...text }], ...vision },
      3,
      'review file',
      new Set(edge ? [c] : []),
    );
  }
  assert.deepEqual(check(), expected);
  for (const c of [
    { role: 'AXTextField' },
    { enabled: false },
    { label: 'Cancel' },
    { protected: true },
    { hidden: true },
  ])
    assert.equal(check(c), undefined);
  for (const t of [
    { confidence: NaN },
    { confidence: 0.8 },
    { displayId: 2 },
    { label: 'Review' },
    { position: [-990, 115] },
  ])
    assert.equal(check({}, t), undefined);
  for (const v of [{ truncated: true }, { caution: 'old video' }, { items: [item, item] }])
    assert.equal(check({}, {}, {}, v), undefined);
  assert.equal(check({}, {}, { partial: true }), undefined);
  assert.equal(
    match({ controls: [row, row] }, { items: [item] }, 3, 'review file', new Set([row])),
    undefined,
  );
  assert.equal(check({}, {}, {}, {}, false), undefined);
});
test('revalidate after OCR and reject a changed target before input', async () => {
  let changed = false;
  const args = {
    label: 'Review File',
    signal: new AbortController().signal,
    pin: {
      app: { id: 'test.App' },
      area: display,
      displayId: 3,
      assertTarget() {
        if (changed) throw Error('Changed');
      },
    },
    inspect: async () => ({ controls: [row] }),
    read: async (options, signal, analyze) => {
      analyze(fixture(), display);
      return { items: [item] };
    },
  };
  assert.deepEqual(await locate(args), expected);
  await assert.rejects(
    locate({
      ...args,
      read: async (...params) => {
        changed = true;
        return args.read(...params);
      },
    }),
    /Changed/,
  );
});
