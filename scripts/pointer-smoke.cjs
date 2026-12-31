// The real action window and animation, with no OS input or application control.
const { app, BrowserWindow, screen } = require('electron');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const root = process.env.ASTRA_ASAR || path.join(__dirname, '..');
const { createActionPointer } = require(path.join(root, 'src/main/actionPointer.js'));
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'astra-cursor-'));
app.setPath('userData', temp);
if (process.platform === 'darwin') app.setActivationPolicy('prohibited');
app.commandLine.appendSwitch('disable-background-networking');
let view;
app.on('window-all-closed', () => {});
app.on('browser-window-created', (_, w) => {
  view = w;
  w.once('show', () => assert.fail('Test window was shown'));
  w.once('focus', () => assert.fail('Test window took focus'));
  w.showInactive = () => {}; // keep synthetic clicks off the user's desktop
});
app
  .whenReady()
  .then(async () => {
    const b = screen.getPrimaryDisplay().bounds;
    const center = { x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) };
    const signal = new AbortController();
    const options = { pointer: true, speed: 'normal' };
    let acting;
    const { companion } = require(path.join(root, 'src/main/menu.js'));
    const buddy = companion();
    const style = { ...options, follow: false };
    const poll = async (test) => {
      for (let i = 0; i < 150; i++) {
        if (await test()) return;
        await wait(18);
      }
      throw Error('Pointer state timeout');
    };
    buddy.update({ wakeReady: true }, style);
    await poll(() => !view.webContents.isLoading() && view.webContents.getURL().endsWith('/pointer.html'));
    const statusLabel = () =>
      view.webContents.executeJavaScript('document.querySelector("#caption").textContent');
    const before = buddy.point();
    assert.ok(before);
    for (const [status, expected] of [
      [{ listening: true, wakePulse: 1 }, 'Listening'],
      [{ listening: true, working: true }, 'Working'],
      [{ working: true, choosing: 2 }, 'Choose a number'],
      [{ working: true, approval: true }, 'Review action'],
      [{ live: true, liveBusy: true, liveHearing: true }, 'Listening'],
      [{ live: true, liveBusy: true }, 'Responding'],
      [{ attention: true }, 'Check Astra'],
      [{ attention: true, missing: true }, 'No match found'],
      [{ speaking: true, listening: true }, 'Speaking'],
      [{ wakeReady: true }, ''],
    ]) {
      buddy.update(status, style);
      await poll(async () => (await statusLabel()) === expected);
      assert.deepEqual(buddy.point(), before);
      if (expected === 'Listening' && process.env.ASTRA_PREVIEW) {
        await wait(200);
        const image = await view.webContents.capturePage({ stayHidden: true });
        fs.writeFileSync(path.join(process.env.ASTRA_PREVIEW, 'listening.png'), image.toPNG());
      }
    }
    buddy.destroy();
    const pointer = createActionPointer({
      getOptions: () => options,
      idleChanged: (v) => (acting = v),
      origin: () => before,
    });
    const state = () =>
      view.webContents.executeJavaScript(`(()=>{
 const el=document.querySelector('#target'),r=document.querySelector('#label').getBoundingClientRect();
 return {phase:el.dataset.phase,label:document.querySelector('#name').textContent,x:el.getBoundingClientRect().x,
 visible:r.left>=0&&r.top>=0&&r.right<=innerWidth&&r.bottom<=innerHeight}
 })()`);
    async function shot(id) {
      if (!process.env.ASTRA_PREVIEW) return;
      const image = await view.webContents.capturePage(
        { x: center.x - b.x - 65, y: center.y - b.y - 62, width: 405, height: 160 },
        { stayHidden: true },
      );
      fs.writeFileSync(path.join(process.env.ASTRA_PREVIEW, id + '.png'), image.toPNG());
    }
    pointer.prepare();
    const folder = pointer.begin({ action: 'openFolder', app: 'Finder' }, signal.signal);
    await folder.landed;
    assert.equal((await state()).x + view.getBounds().x, before.x);
    folder.finish('verified');
    await wait(50);
    assert.equal((await state()).x + view.getBounds().x, before.x);
    const click = pointer.begin({ action: 'click', point: center }, signal.signal);
    await click.landed;
    assert.ok(acting && !view.isDestroyed() && !view.isFocusable());
    assert.equal((await state()).phase, 'acting');
    assert.equal((await state()).x + view.getBounds().x, center.x);
    await shot('acting');
    click.finish('sent');
    await wait(140);
    assert.equal((await state()).label, 'Click sent');
    await shot('sent');
    for (const [action, expected] of [
      ['click', 'Click verified'],
      ['fillField', 'Field updated'],
      ['key', 'Shortcut verified'],
    ]) {
      const operation = pointer.begin({ action, point: center }, signal.signal);
      await operation.landed;
      operation.finish('verified');
      await poll(async () => (await state()).label === expected);
    }
    const tab = pointer.begin({ action: 'newTab', app: 'Aside' }, signal.signal);
    await tab.landed;
    tab.finish('verified');
    await wait(200);
    assert.equal((await state()).label, 'Tab opened · Aside');
    await shot('verified');
    const fast = pointer.begin({ action: 'selectTab', app: 'Aside' }, signal.signal);
    fast.finish('verified');
    await fast.landed;
    await wait(90);
    assert.equal((await state()).label, 'Tab selected · Aside');
    assert.ok(acting);
    for (const x of [b.x, b.x + b.width - 1])
      for (const y of [b.y + 35, b.y + b.height - 1]) {
        const step = pointer.begin({ action: 'scroll', direction: 'up', point: { x, y } }, signal.signal);
        await step.landed;
        assert.ok((await state()).visible);
        step.finish('sent');
      }
    const half = pointer.begin(
      { action: 'pressControl', point: { x: center.x + 0.5, y: center.y + 0.5 } },
      signal.signal,
    );
    await half.landed;
    assert.equal((await state()).x + view.getBounds().x, center.x + 0.5);
    half.finish('verified');
    const last = pointer.begin({ action: 'key' }, signal.signal);
    await last.landed;
    last.finish('failed');
    await wait(120);
    assert.equal((await state()).phase, 'failed');
    await shot('failed');
    signal.abort();
    assert.ok(view.isDestroyed() && !acting);
    options.pointer = false;
    assert.equal(pointer.begin({ action: 'type' }, new AbortController().signal), undefined);
    assert.equal(BrowserWindow.getAllWindows().length, 0);
    const decisions = [];
    const choices = require(path.join(root, 'src/main/controlChoices.js')).createChoices((v) =>
      decisions.push(v),
    );
    const items = [
      { ...center, number: 1, context: 'Summary' },
      { ...center, number: 2, context: 'Projects' },
    ];
    const pick = new AbortController();
    const waitForBadges = async () => {
      for (let i = 0; i < 100 && !decisions.at(-1); i++) await wait(30);
      assert.equal(decisions.at(-1)?.count, 2);
      const badges = BrowserWindow.getAllWindows();
      assert.equal(badges.length, 2);
      assert.ok(badges.every((w) => !w.isFocusable()));
      assert.notDeepEqual(badges[0].getPosition(), badges[1].getPosition());
      return decisions.at(-1).id;
    };
    const first = choices.chooseControl(items, pick.signal);
    const id = await waitForBadges();
    assert.equal(choices.pick(id, 'both'), false);
    assert.ok(choices.pick(id, 'number two'));
    assert.equal(await first, 2);
    const second = choices.chooseControl(items, pick.signal);
    await waitForBadges();
    assert.equal(choices.pick(id, 'Summary'), false);
    const badge = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith('n=1'));
    assert.equal(
      await badge.webContents.executeJavaScript('document.querySelector("button").textContent'),
      '1',
    );
    for (const type of ['mouseDown', 'mouseUp'])
      badge.webContents.sendInputEvent({ type, x: 16, y: 16, button: 'left', clickCount: 1 });
    assert.equal(await second, 1);
    const pending = choices.chooseControl(items, pick.signal);
    await waitForBadges();
    pick.abort();
    assert.equal(await pending, null);
    assert.equal(BrowserWindow.getAllWindows().length, 0);
    console.log('Pointer motion, labels, display edges and cancellation passed.');
  })
  .then(() => app.exit(0))
  .catch((err) => {
    console.error(err);
    app.exit(1);
  });
app.on('quit', () => fs.rmSync(temp, { recursive: true, force: true }));
