'use strict';
const { ipcRenderer } = require('electron');
const labels = {
  listening: 'Listening',
  dictating: 'Dictating',
  working: 'Working',
  responding: 'Responding',
  choose: 'Choose a number',
  review: 'Review action',
  check: 'Check Astra',
  missing: 'No match found',
  speaking: 'Speaking',
};
let last, timer;
ipcRenderer.on('pointer-state', (_, { state, pulse, left }) => {
  const root = document.body;
  root.classList.toggle('left', !!left);
  const key = state + ':' + pulse;
  if (key === last) return;
  last = key;
  clearTimeout(timer);
  const label = Object.hasOwn(labels, state) ? labels[state] : '';
  document.getElementById('caption').textContent = label;
  root.dataset.state = label ? state : '';
  root.classList.toggle('show', !!label);
  if (['listening', 'check', 'missing'].includes(state)) {
    const badge = document.getElementById('badge');
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches)
      badge.animate(
        [
          { opacity: 0, transform: 'scale(.88)' },
          { opacity: 1, transform: 'scale(1)' },
        ],
        { duration: 145, easing: 'ease-out' },
      );
    timer = setTimeout(() => root.classList.remove('show'), 3200);
  }
});
