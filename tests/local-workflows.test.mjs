import test from 'node:test';
import assert from 'node:assert/strict';
import commands from '../src/shared/commands.js';
import { validate } from '../src/main/tools/builtins/desktop.js';

const { plan, planSequence, resolve } = commands;
const aside = resolve('Aside').id;
const reveal = {
  action: 'pressControl',
  app: 'Aside',
  label: 'Show more',
  context: 'Summary',
  webOnly: true,
};
const fill = { action: 'fillField', app: 'Aside', label: 'Project name', text: 'Blue Ridge', webOnly: true };
const diagnostic =
  'Expand Summary using its Show more button, then fill the Project name field with Blue Ridge. Leave Reviews closed.';

test('A disclosure and one replacement stay in the same browser without acting on excluded sections', () => {
  for (const text of [
    diagnostic,
    'Click Show more under Summary in Aside then fill the Project name field with Blue Ridge',
    'Hey Astra, click the Show more button under the Summary section in Aside, and then fill the Project name field with “Blue Ridge”.',
    'Expand the Summary section with its “Show more” button and fill the “Project name” box with Blue Ridge. Keep the Reviews section collapsed.',
    'Press Show more beneath Summary, then fill in the Project name field in Aside with Blue Ridge.',
  ]) {
    assert.equal(plan(text, aside), null, text);
    const sequence = planSequence(text, aside);
    assert.deepEqual(sequence, [reveal, fill], text);
    for (const action of sequence) validate('astra.desktop', action);
  }
  assert.equal(planSequence(diagnostic), null);
  assert.equal(planSequence(diagnostic, resolve('Pages').id), null);
  assert.deepEqual(planSequence(diagnostic, resolve('Chrome').id), [
    { ...reveal, app: 'Google Chrome' },
    { ...fill, app: 'Google Chrome' },
  ]);
});

test('Only explicit field names in a known front browser support implicit replacement', () => {
  const prompt = 'Fill the Project name field with Blue Ridge';
  assert.deepEqual(plan(prompt, aside), fill);
  assert.deepEqual(plan('Fill in the “Project name” box with "Blue Ridge".', resolve('Safari').id), {
    ...fill,
    app: 'Safari',
  });
  assert.equal(planSequence(prompt, aside), null);
  for (const id of [undefined, resolve('Word').id, 'unknown.browser']) assert.equal(plan(prompt, id), null);
  for (const text of [
    'Fill the second box with Blue Ridge',
    'Fill this field with Blue Ridge',
    'Fill the API key field with Blue Ridge',
    'Fill Project name field with Blue Ridge and submit',
    'Fill Project name field in Chrome with Blue Ridge, then click Save',
    'Fill Project name field with Blue Ridge in Chrome',
    'Fill Project name field with Blue Ridge if it is empty',
    'Fill Project name field with Blue Ridge. Click Save.',
    'Fill Project name field with ""',
    'Fill ' + 'x'.repeat(121) + ' field with OK',
    'Fill Project name field with ' + 'x'.repeat(301),
  ])
    assert.equal(plan(text, aside), null, text);
});

test('Neither parser accepts ambiguous, conditional, cross-app or additional workflow steps', () => {
  for (const text of [
    diagnostic.replace('Reviews', 'Summary'),
    diagnostic.replace('Summary', 'Summary and Reviews'),
    diagnostic.replace('Summary', 'the first section'),
    diagnostic.replace('Summary', 'this'),
    diagnostic.replace('Show more', 'Delete'),
    diagnostic.replace('Project name', 'Password'),
    diagnostic.replace('Project name', 'Project name and Email'),
    diagnostic.replace('Blue Ridge', 'Blue Ridge if empty'),
    diagnostic.replace('Blue Ridge', 'Blue Ridge and click Submit'),
    diagnostic.replace('Blue Ridge', 'Blue Ridge then fill Project ID field with 3'),
    diagnostic.replace('closed', 'open'),
    diagnostic.replace('then', '\nthen'),
    'Do not ' + diagnostic,
    'Click Show more under Summary in Aside then fill the Project name field in Safari with Blue Ridge',
    'Click Show more under Summary in Mail then fill the Project name field with Blue Ridge',
    'Click Show more then fill Project name field with Blue Ridge',
    'Click the second Show more button under Summary then fill Project name field with Blue Ridge',
    'Click Show more under Summary and Reviews then fill Project name field with Blue Ridge',
    'Click Show more under Summary then fill Project name field with Blue Ridge; send',
  ]) {
    assert.equal(planSequence(text, aside), null, text);
    assert.equal(plan(text, aside), null, text);
  }
});

test('Short navigation uses explicit tab identity, never ordinal control guesses', () => {
  for (const [line, tab] of [
    ['Next tab', 'next'],
    ['Previous tab in Aside', 'previous'],
    ['Move to tab number 3', '3'],
  ])
    assert.deepEqual(plan(line, aside), { action: 'selectTab', app: 'Aside', tab });
  for (const line of [
    'Click the 2nd Show more button',
    'Click the second button in Aside',
    'Next tab and close it',
    'Go back and close the tab',
  ])
    assert.equal(plan(line, aside), null);
  for (const front of [undefined, 'unknown.browser', resolve('Finder').id, resolve('Safari').id])
    assert.equal(plan('Go back', front), null);
  assert.deepEqual(plan('Go back', aside), { action: 'key', app: 'Aside', key: '[', modifiers: ['cmd'] });
  assert.equal(plan('Next tab', resolve('Finder').id), null);
  assert.equal(plan('Click Next', aside).label, 'next');
});

test('Other explicit disclosure and edit controls retain their real labels and sections', () => {
  for (const label of ['Show details', 'Edit', 'Customize', 'More options']) {
    const input = 'Click ' + label + ' under Contact details then fill the City field with Asheville';
    const steps = planSequence(input, aside);
    assert.equal(steps[0].label, label);
    assert.equal(steps[0].context, 'Contact details');
    assert.equal(steps[1].label, 'City');
    assert.equal(steps[1].text, 'Asheville');
  }
  assert.equal(planSequence('Click Pay under Billing then fill the City field with Asheville', aside), null);
});
