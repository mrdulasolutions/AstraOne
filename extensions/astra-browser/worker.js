'use strict';
let active;
function stop(session = active) {
  if (!session || session !== active) return;
  active = null;
  clearInterval(session.heartbeat);
  session.socket.close();
  chrome.action.setBadgeText({ text: '' }).catch(() => {});
}
async function target(tabId) {
  const windows = await chrome.windows.getAll({ windowTypes: ['normal'] });
  if (windows.length !== 1) throw Error();
  const w = windows[0];
  const [tab] = await chrome.tabs.query({ active: true, windowId: w.id });
  if (
    !tab ||
    tab.incognito ||
    tab.discarded ||
    tab.status !== 'complete' ||
    !tab.url?.startsWith('https://') ||
    (tabId !== undefined && tab.id !== tabId) ||
    w.state === 'minimized' ||
    w.incognito
  )
    throw Error();
  return { tabId: tab.id, winId: w.id, rect: [w.left, w.top, w.width, w.height] };
}
function same(a, b) {
  return a.tabId === b.tabId && a.winId === b.winId && a.rect.every((v, i) => v === b.rect[i]);
}
async function pair(code) {
  if (active || !/^\d{4,5}\.[a-f0-9]{48}$/.test(code)) return false;
  const [port, secret] = code.split('.');
  if (Number(port) < 1024 || Number(port) > 65535) return false;
  // Authenticate the app before accepting any requests. The code never
  // enters the page or traverses the local socket.
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sign = async (message) =>
    Array.from(new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(message))), (b) =>
      b.toString(16).padStart(2, '0'),
    ).join('');
  const hello = crypto.randomUUID();
  const tab = await target();
  const [injected] = await chrome.scripting.executeScript({
    target: { tabId: tab.tabId },
    world: 'ISOLATED',
    files: ['page.js'],
  });
  if (!injected?.documentId || active || !same(tab, await target(tab.tabId))) return false;
  const socket = new WebSocket('ws://127.0.0.1:' + port + '/paired-page');
  const session = (active = { ...tab, socket, doc: injected.documentId });
  const send = (packet) => socket.send(JSON.stringify(packet));
  const tell = (req) => chrome.tabs.sendMessage(tab.tabId, req, { documentId: session.doc });
  return new Promise((resolve) => {
    const timeout = setTimeout(() => {
      stop(session);
      resolve(false);
    }, 4500);
    socket.onopen = () => send({ hello });
    socket.onclose = socket.onerror = () => {
      clearTimeout(timeout);
      stop(session);
      resolve(false);
    };
    socket.onmessage = async (event) => {
      try {
        const req = JSON.parse(event.data);
        if (session !== active) return;
        if (req.step === 'hello' && !session.authorized) {
          if (!/^[0-9a-f-]{36}$/.test(req.nonce) || req.proof !== (await sign('host:' + hello)))
            throw Error();
          session.authorized = true;
          send({ proof: await sign('page:' + req.nonce), rect: tab.rect });
          return;
        }
        if (req.step === 'paired' && session.authorized && !session.connected) {
          clearTimeout(timeout);
          session.connected = true;
          session.heartbeat = setInterval(() => {
            if (socket.readyState === 1) send({ heartbeat: true });
          }, 18000);
          await chrome.action.setBadgeText({ text: 'ON' });
          resolve(true);
          return;
        }
        if (
          !session.connected ||
          !['prepare', 'commit', 'inspect'].includes(req.step) ||
          typeof req.id !== 'string' ||
          !same(tab, await target(tab.tabId)) ||
          active !== session ||
          socket.readyState !== 1 ||
          Date.now() > req.expires
        )
          throw Error();
        const result = await tell(req);
        if (active !== session || !same(tab, await target(tab.tabId))) throw Error();
        send({
          id: req.id,
          rect: tab.rect,
          status: result.status,
          buttons: result.buttons,
          fields: result.fields,
        });
      } catch {
        stop(session);
      }
    };
  });
}
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.url !== chrome.runtime.getURL('popup.html') || sender.id !== chrome.runtime.id) return;
  if (message.action === 'stop') stop();
  if (message.action !== 'pair') {
    reply({ connected: !!active?.connected });
    return;
  }
  pair(message.code).then(
    (connected) => reply({ connected }),
    () => reply({ connected: false }),
  );
  return true;
});
chrome.tabs.onRemoved.addListener((id) => {
  if (id === active?.tabId) stop();
});
chrome.tabs.onActivated.addListener((info) => {
  if (active && info.windowId === active.winId && info.tabId !== active.tabId) stop();
});
chrome.tabs.onUpdated.addListener((id, changes) => {
  if (id === active?.tabId && (changes.url || changes.status === 'loading' || changes.discarded)) stop();
});
chrome.tabs.onDetached.addListener((id) => {
  if (id === active?.tabId) stop();
});
