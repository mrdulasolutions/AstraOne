'use strict';
const { once, EventEmitter } = require('node:events');

// A session is bound to one provider. Drop frames when no turn is waiting.
// A tool result must be followed by a new frame, never a cached pre-action view.
function createScreen(id, provider, display) {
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
    push(data) {
      if (signal.aborted || !(data instanceof ArrayBuffer) || data.byteLength > 3 * 1024 * 1024) return;
      const bytes = Buffer.from(data);
      if (bytes.length < 4 || bytes[0] !== 255 || bytes[1] !== 216) return;
      frames.emit('frame', bytes);
    },
    async next(abort) {
      const combined = AbortSignal.any([signal, AbortSignal.timeout(3500), ...(abort ? [abort] : [])]);
      try {
        const [data] = await once(frames, 'frame', { signal: combined });
        combined.throwIfAborted();
        return data.toString('base64');
      } catch {
        if (signal.aborted || abort?.aborted) throw new Error('Screen session stopped.');
        throw new Error('No live frame received. Restart screen sharing and check Screen Recording access.');
      }
    },
  };
}
module.exports = { createScreen };
