'use strict';
// Deterministic perception tests. These exercise the real ranking and layout
// code with generated control metadata, without sending any desktop input.
const { performance } = require('node:perf_hooks');
const assert = require('node:assert/strict');
const { displayLayout, position } = require('./displayLayout');
const { shortlist } = require('./grounding');
function run() {
  const results = { cases: 0, first: 0, oldTop48: 0, currentTop48: 0, offScreen: 0, wrongPoint: 0 };
  const delays = [];
  const retina = { id: 1, bounds: { x: 0, y: 0, width: 1728, height: 1117 }, scaleFactor: 2 };
  const labels = [
    'Show more',
    'Read more',
    'Create',
    'Add to list',
    'New note',
    'Page setup',
    'Continue',
    'Next page',
  ];
  const sections = [
    'AI Overview',
    'Customer reviews',
    'Reading list',
    'Travel plans',
    'Project details',
    'Page options',
  ];
  const row = (label, context, x, y, width) => ({
    label,
    context,
    role: 'AXButton',
    enabled: true,
    position: [x, y],
    size: [width, 20],
  });
  for (const [x, y] of [
    [1728, 0],
    [-3440, -170],
    [-520, -1440],
  ]) {
    const wide = { id: 3, bounds: { x, y, width: 3440, height: 1440 }, scaleFactor: 1 };
    const all = displayLayout([1, 3], [retina, wide]);
    for (const d of [retina, wide]) {
      const other = d === retina ? wide : retina;
      for (const bounds of [d.bounds, all]) {
        for (const [i, label] of labels.entries()) {
          for (const [j, section] of sections.entries()) {
            const w = [8, 12, 19, 24][(i + j) % 4];
            const left = d.bounds.x + (i % 2 ? 1 : d.bounds.width - w - 1);
            const top = d.bounds.y + 40 + 63 * j;
            const controls = Array.from({ length: 96 }, (_, k) =>
              row(
                'Navigation ' + k,
                'Sidebar',
                d.bounds.x + 32 + (k % 8) * 60,
                d.bounds.y + 20 + Math.floor(k / 8) * 30,
                40,
              ),
            );
            controls.push(row(label, sections[(j + 1) % sections.length], d.bounds.x + 622, top, w));
            controls.push(row(label, 'Other display', other.bounds.x + 600, other.bounds.y + 230, w));
            const wanted = row(label, section, left, top, w);
            controls.splice((i * 17 + j * 13) % 99, 0, wanted);
            const eligible = controls.filter((c) => bounds === all || c.context !== 'Other display');
            results.oldTop48 += Number(eligible.slice(0, 48).includes(wanted));
            const start = performance.now();
            const ranked = shortlist({ controls }, bounds, 'Click ' + label + ' under ' + section);
            delays.push(performance.now() - start);
            const correct = (c) => c.label === label && c.context === section;
            results.cases++;
            results.first += Number(correct(ranked.controls[0]));
            results.currentTop48 += Number(ranked.controls.some(correct));
            if (bounds !== all && ranked.controls.some((c) => c.context === 'Other display'))
              results.offScreen++;
            const p = position(ranked.controls[0].target, bounds);
            if (p.x !== left + Math.floor(w / 2) || p.y !== top + 10) results.wrongPoint++;
          }
        }
      }
    }
  }
  delays.sort((a, b) => a - b);
  assert.equal(results.first, results.cases);
  assert.equal(results.wrongPoint, 0);
  assert.equal(results.offScreen, 0);
  return { ...results, p95RankingMs: +delays[Math.floor(delays.length * 0.95)].toFixed(3) };
}
module.exports = { run };
