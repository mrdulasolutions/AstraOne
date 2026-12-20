import test from 'node:test';
import assert from 'node:assert/strict';
import { timeline } from '../src/main/latency.js';
import { resolveChoice, layout } from '../src/main/controlChoices.js';
import commands from '../src/shared/commands.js';
const { planRoutine, routineSettings, routineRequest } = commands;

test('A choice needs one exact name or number, never an instruction or a guess', () => {
  const items = ['Summary', 'Side panel', 'Summary'].map((context, i) => ({ context, number: i + 1 }));
  for (const value of ['two', '2', 'number two', 'click number two.', 'Click the second one', 'Side panel'])
    assert.equal(resolveChoice(value, items), 2);
  for (const value of ['Summary', 'one and two', '10', 'click two then type', '', null, 'another one'])
    assert.equal(resolveChoice(value, items), undefined);
  assert.equal(resolveChoice('cancel', items), null);
});
test('Overlapping marks stay inside a secondary display at negative coordinates', () => {
  const area = { x: -1800, y: -200, width: 1800, height: 1120 };
  const used = [];
  for (let i = 0; i < 9; i++) {
    const p = layout({ x: -1800, y: -200 }, area, used);
    assert.ok(p.x >= area.x && p.x <= -34 && p.y >= area.y && p.y <= 886);
    assert.ok(used.every((q) => Math.abs(q.x - p.x) >= 34 || Math.abs(q.y - p.y) >= 34));
    used.push(p);
  }
});
test('Latency includes speech finalization and excludes approval time, preserving uncertain results', () => {
  let time = 1030;
  const t = timeline(1000, () => time);
  t.routed(true);
  t.pause();
  time += 3400;
  t.resume();
  time += 32;
  t.action(false);
  time += 12;
  t.action(true);
  assert.deepEqual(t.finish(true), {
    route: 'Local',
    outcome: 'Unverified',
    approvalMs: 3400,
    stages: { Recognized: 30, Routed: 30, Sent: 62, Verified: 74, Reply: 74 },
  });
});
test('Aside routines store two labels only, never send or submit, and require their intended app', () => {
  const front = 'at.studio.AsideBrowser';
  const config = { section: 'Summary', field: 'Project name' };
  const prompt = 'Hey Astra, run routine with Blue Ridge.';
  assert.deepEqual(routineSettings({ ...config, value: 'omit' }), config);
  assert.equal(routineRequest(prompt), true);
  const actions = planRoutine(prompt, front, config);
  assert.deepEqual(
    actions.map((a) => a.action),
    ['pressControl', 'fillField'],
  );
  assert.equal(actions[0].context, config.section);
  assert.equal(actions[1].text, 'Blue Ridge');
  assert.ok(actions.every((a) => a.app === 'Aside' && a.webOnly));
  assert.equal(planRoutine(prompt, 'com.apple.finder', config), null);
  for (const field of ['Password', 'secret', 'Token', 'Send', 'Delete', 'PIN', 'Email then press enter'])
    assert.equal(routineSettings({ ...config, field }), null);
  for (const text of [
    'run routine',
    'run routine with Blue then submit',
    'run routine with Blue and click Send',
    'run routine with Blue\nsubmit',
  ])
    assert.equal(planRoutine(text, front, config), null);
});
