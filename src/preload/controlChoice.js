'use strict';
const { ipcRenderer } = require('electron');
window.addEventListener('DOMContentLoaded', () => {
  const number = new URLSearchParams(location.search).get('n');
  if (!/^[1-9]$/.test(number)) return;
  const button = document.querySelector('button');
  button.textContent = number;
  button.addEventListener('click', (e) => {
    if (e.isTrusted) ipcRenderer.send('choice:pick');
  });
});
