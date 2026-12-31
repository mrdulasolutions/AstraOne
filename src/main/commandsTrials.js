'use strict';

// Exercise the local parser only. No windows, model calls or desktop events.
// Exact target, payload, scope, and refusal matter as much as the action name.
const assert = require('node:assert/strict');
const commands = require('../shared/commands');
const { validate } = require('./tools/builtins/desktop');

function run() {
  const phrases = new Set();
  const groups = {};
  function check(group, app, phrase, expected) {
    const id = commands.resolve(app)?.id;
    assert.ok(id);
    assert.ok(!phrases.has(phrase), 'Duplicate utterance: ' + phrase);
    phrases.add(phrase);
    assert.equal(commands.continuation(phrase), undefined, phrase);
    const result = commands.planSequence(phrase, id) || commands.plan(phrase, id);
    assert.deepEqual(result, expected, phrase);
    if (result) validate('astra.desktop', result);
    groups[group] = (groups[group] || 0) + 1;
  }
  const names = { Aside: 'Aside', Chrome: 'Google Chrome', Edge: 'Microsoft Edge', Brave: 'Brave Browser' };
  for (const [alias, app] of Object.entries(names)) {
    for (const [number, ordinal, tab] of [
      ['one', 'first', '1'],
      ['two', 'second', '2'],
      ['three', 'third', '3'],
      ['four', 'fourth', '4'],
      ['five', 'fifth', '5'],
      ['six', 'sixth', '6'],
      ['seven', 'seventh', '7'],
      ['eight', 'eighth', '8'],
      ['nine', 'ninth', '9'],
      ['ten', 'tenth', '10'],
      ['twelve', 'twelfth', '12'],
      ['twenty', 'twentieth', '20'],
    ]) {
      const select = { action: 'selectTab', app, tab };
      const named = { ...select, tab: ordinal === 'first' ? 'first' : tab };
      check('tabs', 'Pages', 'Switch ' + alias + ' to tab ' + number, select);
      check('tabs', 'Pages', 'In ' + alias + ', jump to the ' + ordinal + ' tab', named);
      check('tabs', 'Pages', 'Hey Astra, show me tab #' + tab + ' in ' + alias, select);
      check('background', 'Pages', 'Switch ' + alias + ' to tab ' + number + ' and keep me in Pages', {
        ...select,
        background: true,
      });
      check(
        'background',
        'Word',
        'Change ' + alias + ' to the ' + ordinal + ' tab while I keep typing in Word',
        { ...named, background: true },
      );
      check(
        'background',
        'Finder',
        'Select tab number ' + number + ' in ' + alias + ' without taking focus',
        { ...select, background: true },
      );
      check('refusals', 'Mail', 'Switch ' + alias + ' to tab ' + number + ' while I stay in Pages', null);
      check('refusals', 'Pages', 'Switch ' + alias + ' to tab ' + number + ' and close it', null);
    }
    for (const label of ['Show more', 'See more', 'Read more', 'Show less']) {
      for (const section of ['AI Overview', 'Reviews', 'Summary', 'Product details', 'Related results']) {
        check('disclosures', 'Pages', 'Click ' + label + ' in the ' + section + ' section in ' + alias, {
          action: 'pressControl',
          label: label.toLowerCase(),
          context: section.toLowerCase(),
          app,
          webOnly: true,
        });
      }
    }
    for (const [verb, amount, key] of [
      ['Scroll down', 'a little', 'down'],
      ['Scroll up', 'slightly', 'up'],
      ['Scroll up', 'one page', 'pageup'],
      ['Scroll down', 'a page', 'pagedown'],
      ['Jump to', 'the bottom', 'end'],
      ['Scroll to', 'the top', 'home'],
      ['Go to', 'the top of this page', 'home'],
      ['Scroll down to', 'the bottom of the page', 'end'],
    ])
      check('navigation', 'Pages', verb + ' ' + amount + ' in ' + alias, {
        action: 'key',
        app,
        key,
        modifiers: [],
      });
  }
  for (const base of ['Desktop', 'Downloads', 'Documents', 'Pictures', 'Movies']) {
    for (const name of ['Legacy Lane', 'Blue Ridge', 'Project 23', 'My-Folder', 'Café', 'Archive 2026']) {
      const path = '~/' + base + '/' + name;
      check('finder', 'Finder', 'On my ' + base + ', open ' + name, { action: 'openFolder', path });
      check('finder', 'Pages', 'In the ' + base + ' folder go to the ' + name + ' directory', {
        action: 'openFolder',
        path,
      });
      check('finder', 'Finder', 'From ' + base + ', reveal “' + name + '” in Finder', {
        action: 'revealItem',
        path,
      });
      check('refusals', 'Finder', 'In ' + base + ', open ' + name + ' then delete it', null);
    }
  }
  for (const name of ['Pages', 'Word', 'Notes', 'TextEdit']) {
    const app = commands.resolve(name).name;
    for (const [style, key] of [
      ['bold', 'b'],
      ['italic', 'i'],
      ['underline', 'u'],
    ]) {
      check('format', 'Finder', 'Toggle ' + style + ' formatting on the selected text in ' + name, {
        action: 'key',
        app,
        key,
        modifiers: ['cmd'],
      });
      check('refusals', name, 'Apply ' + style + ' formatting to the selection in ' + name, null);
      check('refusals', name, 'Toggle ' + style + ' twice in ' + name, null);
    }
  }
  assert.ok(phrases.size >= 500);
  return { cases: phrases.size, groups };
}
module.exports = { run };
