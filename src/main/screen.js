'use strict';
const { EventEmitter } = require('node:events');

// A session is bound to one provider. Drop frames when no turn is waiting.
// A tool result must be followed by a new frame, never a cached pre-action view.
function createScreen(id, provider, display, refresh) {
  const controller = new AbortController();
  const frames = new EventEmitter();
  const { signal } = controller;
  return {
    id,
    provider,
    display,
    signal,
    stop() {
      controller.abort();
    },
    push(data, capturedAt) {
      // A pending JPEG can arrive after a tool even if encoding began before it.
      if (refresh && (!Number.isSafeInteger(capturedAt) || capturedAt > Date.now())) return;
      if (signal.aborted || !(data instanceof ArrayBuffer) || data.byteLength > 3 * 1024 * 1024) return;
      const bytes = Buffer.from(data);
      if (bytes.length < 4 || bytes[0] !== 255 || bytes[1] !== 216) return;
      this.lastReceived = Date.now();
      frames.emit('frame', bytes, capturedAt);
    },
    async next(abort) {
      const combined = AbortSignal.any([signal, AbortSignal.timeout(3500), ...(abort ? [abort] : [])]);
      let ready, cancel;
      try {
        combined.throwIfAborted();
        const requestedAt = Date.now();
        const data = await new Promise((resolve, reject) => {
          ready = (bytes, capturedAt) => {
            if (!refresh || capturedAt >= requestedAt) resolve(bytes);
          };
          cancel = () => reject(combined.reason);
          combined.addEventListener('abort', cancel, { once: true });
          frames.on('frame', ready);
          refresh?.();
        });
        combined.throwIfAborted();
        return data.toString('base64');
      } catch {
        if (signal.aborted || abort?.aborted) throw new Error('Screen session stopped.');
        throw new Error('No live frame received. Restart screen sharing and check Screen Recording access.');
      } finally {
        if (ready) frames.removeListener('frame', ready);
        if (cancel) combined.removeEventListener('abort', cancel);
      }
    },
  };
}
module.exports = { createScreen };
