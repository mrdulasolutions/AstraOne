'use strict';
const { Worker } = require('node:worker_threads');
const { randomBytes } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');

function sample(title) {
  return `<!doctype html><html lang="en"><meta charset="utf-8">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-astra-test'">
    <title>${title}</title>
    <style>body{margin:0;color:#262737;background:#f6f7fc;font:14px -apple-system;text-align:center}
    h3{margin:21px 0 12px}button{font:600 14px -apple-system;padding:10px 16px;background:#5248db;border:0;color:white;border-radius:10px}
    [aria-expanded=true]{background:#087866}</style>
    <h3>Checking Accessibility…</h3>
    <button type="button" aria-expanded="false" tabindex="-1" data-count="0">Astra test button</button>
    <script nonce="astra-test">
      const button=document.querySelector('button');
      button.onclick=()=>{button.dataset.count=String(Number(button.dataset.count)+1);button.setAttribute('aria-expanded','true');}
    </script></html>`;
}

function nativePress(title, signal) {
  const flag = new Int32Array(new SharedArrayBuffer(4));
  const worker = new Worker(
    `const {workerData:w,parentPort}=require('node:worker_threads');
     parentPort.postMessage(require(w.path).checkOwnButton(w.title,w.flag));`,
    {
      eval: true,
      workerData: {
        title,
        flag,
        path: require.resolve('./access.node').replace('/app.asar/', '/app.asar.unpacked/'),
      },
    },
  );
  return new Promise((resolve) => {
    function finish(value) {
      signal.removeEventListener('abort', stop);
      Atomics.store(flag, 0, 1);
      resolve(value === true);
      void worker.terminate();
    }
    function stop() {
      finish(false);
    }
    worker.once('message', finish);
    worker.once('exit', stop);
    worker.once('error', stop);
    signal.addEventListener('abort', stop, { once: true });
    if (signal.aborted) stop();
  });
}

let busy = false;
async function checkButton({ app, BrowserWindow, parent, active, press = nativePress }) {
  if (busy || !active()) return false;
  busy = true;
  const controller = new AbortController();
  let win,
    restore = false;
  const title = 'AstraOne test ' + randomBytes(16).toString('hex');
  const close = () => {
    controller.abort();
    if (win && !win.isDestroyed()) win.destroy();
  };
  const timer = setTimeout(close, 4700);
  const watch = setInterval(() => {
    if (!active()) close();
  }, 100);
  try {
    if (!app.isAccessibilitySupportEnabled()) {
      app.setAccessibilitySupportEnabled(true);
      restore = true;
    }
    win = new BrowserWindow({
      title,
      parent,
      width: 282,
      height: 112,
      show: false,
      frame: false,
      resizable: false,
      focusable: false,
      skipTaskbar: true,
      webPreferences: {
        sandbox: true,
        nodeIntegration: false,
        contextIsolation: true,
        backgroundThrottling: false,
      },
    });
    win.setIgnoreMouseEvents(true);
    win.setContentProtection(true);
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(sample(title)));
    if (!active() || controller.signal.aborted) return false;
    win.showInactive();
    const state = () =>
      win.webContents.executeJavaScript(`(() => {
      const button=document.querySelector('button');
      return {title:document.title,label:button.textContent,count:button.dataset.count,expanded:button.getAttribute('aria-expanded')};
    })()`);
    const expected = (result, count) =>
      result.title === title &&
      result.label === 'Astra test button' &&
      result.count === String(count) &&
      result.expanded === String(count === 1);
    if (
      !expected(await state(), 0) ||
      !active() ||
      controller.signal.aborted ||
      !(await press(title, controller.signal))
    )
      return false;
    for (let i = 0; i < 10 && active() && !controller.signal.aborted; i++) {
      const result = await state();
      if (expected(result, 1)) {
        await delay(70);
        return active() && !controller.signal.aborted && expected(await state(), 1);
      }
      if (!expected(result, 0)) return false;
      await delay(45);
    }
    return false;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
    clearInterval(watch);
    close();
    busy = false;
    if (restore) app.setAccessibilitySupportEnabled(false);
  }
}
module.exports = { checkButton };
