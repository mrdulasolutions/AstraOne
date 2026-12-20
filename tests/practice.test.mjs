import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { runPractice, resolveControl } from '../src/main/practice.js';

const bounds = { x: 0, y: 0, width: 800, height: 600 };
const press = { action: 'pressControl', label: 'Show more' };
const reviews = {
  role: 'button',
  label: 'Show more',
  context: 'Reviews',
  enabled: true,
  position: [50, 50],
  size: [90, 25],
  backendNodeId: 2,
};
const summary = { ...reviews, context: 'Summary', position: [50, 100], backendNodeId: 3 };

test('Practice resolves the unique accessible control regardless of display order and refuses ambiguous input', () => {
  for (const nodes of [
    [reviews, summary],
    [summary, reviews],
  ]) {
    assert.equal(resolveControl(nodes, press, bounds).block, 'duplicate');
    assert.equal(resolveControl(nodes, { ...press, context: 'reviews' }, bounds), reviews);
  }
  assert.equal(resolveControl([{ ...reviews, enabled: false }], press, bounds).block, 'disabled');
  assert.equal(resolveControl([{ ...reviews, position: [-600, -400] }], press, bounds).block, 'rank');
  assert.equal(resolveControl([reviews], { ...press, action: 'fillField' }, bounds).block, 'missing');
});

test('Practice tab selection uses the tab role and position, never a button with a matching name', () => {
  const tab = { ...reviews, role: 'tab' };
  assert.equal(resolveControl([reviews, summary, tab], { action: 'selectTab', tab: '1' }, bounds), tab);
  assert.equal(resolveControl([tab], { action: 'selectTab', tab: '2' }, bounds).block, 'missing');
});

function fixture() {
  const owner = new EventEmitter();
  const loading = Promise.withResolvers();
  let destroyed = 0,
    options,
    policy;
  class PracticeWindow extends EventEmitter {
    static getFocusedWindow() {
      return owner;
    }
    constructor(input) {
      super();
      options = input;
      this.webContents = Object.assign(new EventEmitter(), {
        setWindowOpenHandler(fn) {
          policy = fn;
        },
        loadURL(source) {
          loading.resolve(source);
          return new Promise((_, reject) => this.once('closed', () => reject(Error('Closed'))));
        },
      });
    }
    isDestroyed() {
      return destroyed > 0;
    }
    destroy() {
      destroyed++;
      this.webContents.emit('closed');
    }
  }
  return {
    owner,
    PracticeWindow,
    loading: loading.promise,
    get options() {
      return options;
    },
    get destroyed() {
      return destroyed;
    },
    get popupPolicy() {
      return policy?.();
    },
  };
}

test('Practice creates a private hidden sandbox with a fixed document and cleans up on cancellation', async () => {
  const f = fixture();
  const controller = new AbortController();
  const pending = runPractice({ signal: controller.signal }, f.PracticeWindow);
  const url = await f.loading;
  assert.ok(url.startsWith('data:text/html;charset=utf-8,'));
  const markup = decodeURIComponent(url);
  assert.match(markup, /default-src 'none'/);
  assert.doesNotMatch(markup, /https?:|file:|<script|<iframe/);
  assert.equal(f.options.show, false);
  assert.equal(f.options.focusable, false);
  const web = f.options.webPreferences;
  assert.equal(web.nodeIntegration, false);
  assert.equal(web.contextIsolation, true);
  assert.equal(web.sandbox, true);
  assert.equal(web.preload, undefined);
  assert.match(web.partition, /^practice-/);
  assert.deepEqual(f.popupPolicy, { action: 'deny' });
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(f.destroyed, 1);
  assert.equal(f.owner.listenerCount('blur'), 0);
});

test('Losing focus stops practice immediately, and an already cancelled request creates no window', async () => {
  const f = fixture();
  await assert.rejects(runPractice({ signal: AbortSignal.abort() }, f.PracticeWindow), { name: 'AbortError' });
  assert.equal(f.options, undefined);
  const pending = runPractice({}, f.PracticeWindow);
  await f.loading;
  f.owner.emit('blur');
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(f.destroyed, 1);
  assert.equal(f.owner.listenerCount('blur'), 0);
});
