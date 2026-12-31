'use strict';
const pair = document.querySelector('#pair');
const disconnect = document.querySelector('#disconnect');
const result = document.querySelector('#result');
async function request(action, code) {
  pair.hidden = disconnect.hidden = true;
  const status = await chrome.runtime.sendMessage({ action, code }).catch(() => ({}));
  pair.hidden = !!status?.connected;
  disconnect.hidden = !pair.hidden;
  result.textContent = status?.connected
    ? 'Connected. Changing tabs or reloading ends this pairing.'
    : action === 'pair'
      ? 'Unable to pair. Use a fresh code and a normal HTTPS page in one browser window.'
      : '';
}
pair.onsubmit = (event) => {
  event.preventDefault();
  const input = document.querySelector('#code');
  const code = input.value.trim();
  input.value = '';
  void request('pair', code);
};
disconnect.onclick = () => request('stop');
void request('status');
