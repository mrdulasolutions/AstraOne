'use strict';

const { WebSocketServer, WebSocket } = require('ws');
const { randomBytes, randomUUID, createHmac, timingSafeEqual } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const commands = require('../shared/commands');

const browsers = ['Aside', 'Google Chrome', 'Brave Browser', 'Microsoft Edge'];
const request = (prompt) => typeof prompt === 'string' && /\bpaired (?:page|tab)\b/i.test(prompt);
const changed = () => Error('The paired page, window or display changed. Check the page and pair again.');
const uncertain = () => Error('Could not verify the paired page action. Check the page before repeating.');
const validRect = (rect) =>
  Array.isArray(rect) && rect.length === 4 && rect.every(Number.isSafeInteger) && rect[2] > 0 && rect[3] > 0;
const allowed = (s) => s && s.length <= 100 && !/[\x00-\x1f\x7f\u2028\u2029]/.test(s);

function parse(prompt, app) {
  const raw = commands.requestText(prompt).trim();
  if (/^inspect (?:the )?paired (?:page|tab)$/i.test(raw)) return { action: 'inspect', app, webOnly: true };
  const base = raw.replace(/ on (?:the )?paired (?:page|tab)$/i, '');
  if (base !== raw && !/\b(?:then|and (?:click|press|type|fill))\b/i.test(base)) {
    const fill = base.match(/^fill (?:the )?(.+?) field with (.+)$/i);
    if (fill && allowed(fill[1]) && fill[2].length <= 300 && fill[2].trim())
      return { action: 'fillField', app, label: fill[1], text: fill[2], webOnly: true };
    const press = base.match(/^(?:click|press) (.+)$/i);
    if (press && allowed(press[1])) return { action: 'pressControl', app, label: press[1], webOnly: true };
  }
  throw Error(
    'Try “Inspect the paired page”, “Click Show more on the paired page” or “Fill the Project name field with Blue Ridge on the paired page”.',
  );
}

function createBrowserBridge({ getScope, currentApp, windowInfo, canControl, actionPointer }) {
  let active;
  const status = () => ({ enabled: !!active, connected: !!active?.client, app: active?.app || 'Aside' });
  function stop(s = active) {
    if (!s || s !== active) return;
    active = null;
    clearTimeout(s.expiry);
    s.pending?.fail();
    for (const client of s.server.clients) client.terminate();
    s.server.close();
  }
  function assertWindow(s) {
    if (!s || active !== s || !canControl()) throw changed();
    const scope = getScope(),
      pin = windowInfo(s.bundle);
    if (
      !scope?.bounds ||
      !pin?.identity ||
      !Number.isFinite(pin.x) ||
      !Number.isFinite(pin.y) ||
      !validRect(s.rect)
    )
      throw changed();
    const [x, y, w, h] = s.rect;
    const bounds = (scope.bounds.displays || [scope.bounds]).find(
      (d) => x >= d.x && y >= d.y && x + w <= d.x + d.width && y + h <= d.y + d.height,
    );
    if (!bounds || Math.abs(pin.x - (x + w / 2)) > 1 || Math.abs(pin.y - (y + Math.min(h / 2, 26))) > 1)
      throw changed();
    if (
      s.identity &&
      (pin.identity !== s.identity || scope.owner !== s.owner || !isDeepStrictEqual(bounds, s.bounds))
    )
      throw changed();
    return { identity: pin.identity, owner: scope.owner, bounds: structuredClone(bounds) };
  }
  async function start(app = 'Aside') {
    if (!browsers.includes(app) || commands.resolve(app)?.browser !== 'chromium')
      throw Error('Choose a supported Chromium browser.');
    stop();
    const server = new WebSocketServer({
      host: '127.0.0.1',
      port: 0,
      path: '/paired-page',
      maxPayload: 2048,
      perMessageDeflate: false,
      verifyClient: ({ origin, req }) =>
        /^chrome-extension:\/\/[a-p]{32}$/.test(origin) &&
        req.headers.host === '127.0.0.1:' + req.socket.localPort,
    });
    const s = (active = { app, bundle: commands.resolve(app).id, server });
    let secret = randomBytes(24).toString('hex');
    s.expiry = setTimeout(() => stop(s), 120000);
    server.on('connection', (client) => {
      if (s !== active || s.client || server.clients.size > 4) return client.terminate();
      const timer = setTimeout(() => client.terminate(), 5000);
      let nonce;
      const proof = (message) => createHmac('sha256', secret).update(message).digest();
      client.on('close', () => {
        clearTimeout(timer);
        if (client === s.client) stop(s);
      });
      client.on('error', () => client.terminate());
      client.on('message', (data, binary) => {
        try {
          if (binary || active !== s) throw changed();
          const msg = JSON.parse(data.toString());
          if (!s.client) {
            if (!secret) throw changed();
            if (!nonce) {
              if (typeof msg.hello !== 'string' || !/^[0-9a-f-]{36}$/.test(msg.hello)) throw changed();
              nonce = randomUUID();
              client.send(
                JSON.stringify({ step: 'hello', nonce, proof: proof('host:' + msg.hello).toString('hex') }),
              );
              return;
            }
            if (
              typeof msg.proof !== 'string' ||
              !/^[0-9a-f]{64}$/.test(msg.proof) ||
              !timingSafeEqual(proof('page:' + nonce), Buffer.from(msg.proof, 'hex'))
            )
              throw changed();
            s.rect = msg.rect;
            Object.assign(s, assertWindow(s));
            s.client = client;
            secret = null;
            clearTimeout(timer);
            clearTimeout(s.expiry);
            s.expiry = setTimeout(() => stop(s), 30 * 60 * 1000);
            client.send(JSON.stringify({ step: 'paired' }));
          } else {
            if (s.client !== client) throw changed();
            if (msg.heartbeat === true) return;
            if (!s.pending || msg.id !== s.pending.id || !isDeepStrictEqual(msg.rect, s.rect))
              throw changed();
            s.pending.accept(msg);
          }
        } catch {
          client.terminate();
        }
      });
    });
    await new Promise((resolve, reject) => {
      server.once('listening', resolve);
      server.on('error', () => {
        stop(s);
        reject(Error('Unable to start local page pairing.'));
      });
    });
    if (active !== s) throw changed();
    return { ...status(), code: server.address().port + '.' + secret };
  }

  function exchange(s, payload, signal) {
    signal.throwIfAborted();
    assertWindow(s);
    if (s.client?.readyState !== WebSocket.OPEN || s.pending) throw changed();
    return new Promise((resolve, reject) => {
      const abort = () => stop(s);
      const timer = setTimeout(abort, 4000);
      function finish(message) {
        clearTimeout(timer);
        signal.removeEventListener('abort', abort);
        s.pending = null;
        if (message) resolve(message);
        else reject(payload.step === 'commit' ? uncertain() : changed());
      }
      s.pending = { id: payload.id, accept: finish, fail: () => finish() };
      signal.addEventListener('abort', abort, { once: true });
      s.client.send(JSON.stringify({ ...payload, expires: Date.now() + 2000 }), (err) => {
        if (err) abort();
      });
    });
  }

  // Pin the exact session before asking for approval. A re-pair must never
  // redirect an approved operation, even within the same browser window.
  function prepare(prompt) {
    const s = active;
    if (!s?.client) throw Error('Pair a browser page in Settings → Connections first.');
    const args = parse(prompt, s.app);
    assertWindow(s);
    const front = currentApp();
    const assertTarget = () => {
      if (front !== currentApp()) throw changed();
      assertWindow(s);
    };
    return {
      args,
      async perform(signal) {
        signal.throwIfAborted();
        assertTarget();
        if (s.busy) throw Error('Another paired page command is running.');
        s.busy = true;
        const id = randomUUID();
        let visual;
        try {
          const inspect = args.action === 'inspect';
          const role = args.action === 'fillField' ? 'field' : 'button';
          const found = await exchange(
            s,
            inspect ? { step: 'inspect', id } : { step: 'prepare', role, label: args.label, id },
            signal,
          );
          signal.throwIfAborted();
          assertTarget();
          if (
            inspect &&
            found.status === 'inspected' &&
            [found.buttons, found.fields].every((n) => Number.isSafeInteger(n) && n >= 0 && n <= 600)
          )
            return {
              message:
                'Paired page in ' +
                s.app +
                ' · ' +
                found.buttons +
                ' buttons and ' +
                found.fields +
                ' editable fields.',
            };
          if (found.status !== 'ready' || inspect)
            throw Error(
              found.status === 'ambiguous'
                ? 'Multiple controls match on the paired page. No input sent.'
                : 'No safe visible match on the paired page. No input sent.',
            );
          visual = actionPointer?.begin({ action: args.action, app: s.app }, signal);
          const result = await exchange(
            s,
            { id, step: 'commit', ...(role === 'field' ? { text: args.text } : {}) },
            signal,
          );
          signal.throwIfAborted();
          try {
            assertTarget();
          } catch {
            throw uncertain();
          }
          if (result.status !== 'verified' && result.status !== 'sent') throw uncertain();
          const verified = result.status === 'verified';
          visual?.finish(verified ? 'verified' : 'sent');
          return {
            verified,
            message: verified
              ? role === 'field'
                ? 'Updated the paired field.'
                : 'The paired control changed.'
              : 'Input sent to the paired page. Check the result before repeating.',
          };
        } catch (error) {
          visual?.finish('failed');
          throw error;
        } finally {
          s.busy = false;
        }
      },
    };
  }
  return { start, stop: () => stop(), status, prepare };
}

module.exports = { createBrowserBridge, pairedRequest: request, parse };
