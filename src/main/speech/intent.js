'use strict';

// Match only at the beginning of a locally decoded utterance. Never forward
// text from an unrelated conversation in standby.
const wakePrefix = /^(?:(hey)[\s,!.?-]+)?astra\b[\s,!.?:-]*/i;
function intent(text, mode, shortName) {
  const line = text.trim();
  const match = wakePrefix.exec(line);
  const rest = match ? line.slice(match[0].length).trim() : line;
  if (match && /^stop[.?!]*$/i.test(rest)) return { type: 'stop' };
  if (mode === 'conversation' && match && /^(go to sleep|stand by|standby)[.?!]*$/i.test(rest))
    return { type: 'idle' };
  // A normal cancellation leaves hands-free listening enabled. A bare word
  // must never cancel from room speech, playback, or a dictated message.
  const addressed = match && (shortName || match[1]);
  if (
    mode !== 'dictate' &&
    (addressed || mode === 'once' || mode === 'conversation') &&
    /^(?:cancel|never ?mind|stop)[.?!]*$/i.test(rest)
  )
    return { type: 'cancel' };
  if (mode === 'stopOnly') return null;
  if (mode === 'dictate') return { type: 'dictation', text: line };
  if (mode === 'standby' && (!match || (!shortName && !match[1]))) return null;
  if (!rest) return match ? { type: 'wake' } : null;
  return { type: 'command', text: rest };
}
module.exports = { intent };
