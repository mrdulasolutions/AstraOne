'use strict';
// Isolated, display-only overlay. Its sole reply is an animation sequence ID.
const { ipcRenderer } = require('electron');
let current;
const reduce = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const translate = (x, y) => 'translate3d(' + x + 'px,' + y + 'px,0)';
function caption({ action, app, direction }, phase) {
  const labels = {
    click: ['Clicking', 'Click sent'],
    doubleClick: ['Double-clicking', 'Double-click sent'],
    rightClick: ['Right-clicking', 'Right-click sent'],
    scroll: ['Scrolling ' + direction, 'Scroll sent'],
    move: ['Moving', 'Pointer moved'],
    type: ['Typing', 'Text sent'],
    key: ['Pressing keys', 'Keys sent'],
    inspect: ['Inspecting', 'Inspected'],
    newDocument: ['Creating document', 'Document created'],
    selectTab: ['Switching tabs', 'Tab selected'],
    closeTab: ['Closing tab', 'Tab closed'],
    newTab: ['Opening tab', 'Tab opened'],
    activateApp: ['Switching apps', 'In front'],
    quitApp: ['Quitting app', 'App quit'],
    fillField: ['Filling field', 'Text sent'],
    pressControl: ['Pressing control', 'Press sent'],
    openFolder: ['Opening folder', 'Folder opened'],
    revealItem: ['Showing item', 'Revealed'],
    findFiles: ['Searching', 'Search started'],
  };
  const verified = {
    click: 'Click verified',
    doubleClick: 'Double-click verified',
    rightClick: 'Right-click verified',
    key: 'Shortcut verified',
    scroll: 'Scrolled ' + direction,
    pressControl: 'Pressed',
    fillField: 'Field updated',
    type: 'Text inserted',
  };
  if (phase === 'verified' && Object.hasOwn(verified, action))
    return verified[action] + (app ? ' · ' + app : '');
  // Never present an unconfirmed operation as a completed one.
  if (
    phase === 'sent' &&
    ['newDocument', 'selectTab', 'closeTab', 'newTab', 'activateApp', 'quitApp', 'openFolder', 'revealItem'].includes(
      action,
    )
  )
    return 'Check result' + (app ? ' · ' + app : '');
  const text =
    phase === 'failed'
      ? 'Couldn’t confirm'
      : (labels[action] || ['Working', 'Input sent'])[phase === 'acting' ? 0 : 1];
  return text + (app ? ' · ' + app : '');
}
function draw(data, phase, from, duration) {
  const root = document.getElementById('target');
  const label = document.getElementById('label');
  const { x, y } = data;
  root.getAnimations({ subtree: true }).forEach((a) => a.cancel());
  root.className = data.action + (data.spatial ? ' spatial' : '');
  root.dataset.phase = phase;
  document.getElementById('name').textContent = caption(data, phase);
  const left = x + label.offsetWidth + 50 > innerWidth;
  const above = y + 76 > innerHeight;
  root.style.setProperty('--sign-x', left ? -1 : 1);
  root.style.setProperty('--sign-y', above ? -1 : 1);
  root.style.setProperty('--dy', ((data.direction === 'up') !== above ? -10 : 10) + 'px');
  const offset = data.spatial ? 39 : 30;
  label.style.left = (left ? -offset - label.offsetWidth : offset) + 'px';
  label.style.top = (above ? -53 : 19) + 'px';
  root.style.transform = translate(x, y);
  const motion = duration && !reduce();
  if (phase !== 'acting' && !reduce())
    label.animate([{ opacity: 1 }, { opacity: 0 }], {
      duration: 160,
      delay: phase === 'failed' ? 1350 : data.spatial ? 390 : 720,
      fill: 'forwards',
    });
  if (!motion) return Promise.resolve();
  const start = translate(from.x, from.y);
  return root.animate([{ transform: start }, { transform: translate(x, y) }], {
    duration,
    easing: 'cubic-bezier(.34,0,.22,1)',
  }).finished;
}
ipcRenderer.on('action', async (_, data) => {
  current = data;
  try {
    await draw(data, 'acting', { x: data.startX, y: data.startY }, data.duration);
    if (current === data) ipcRenderer.send('landed', data.id);
  } catch {
    /* A newer action replaced the motion. */
  }
});
ipcRenderer.on('outcome', (_, result) => {
  if (current?.id !== result.id) return;
  const old = current;
  current = { ...old, ...result };
  draw(current, result.phase, current, 0).catch(() => {});
});
