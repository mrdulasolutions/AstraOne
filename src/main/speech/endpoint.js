'use strict';
const { plan, continuation, launchRequest } = require('../../shared/commands');
const { intent } = require('./intent');

// Additional time after Silero's first quiet boundary. Tentative plans stay in
// the speech worker. They can only adjust timing and the listening indicator.
function prepareIntent(text, mode, shortName) {
  const candidate = intent(text, mode, shortName);
  if (candidate?.type === 'stop' || candidate?.type === 'cancel') return { holdMs: 0 };
  if (mode === 'dictate') return { holdMs: 576 };
  if (!candidate) return { holdMs: 256 };
  const hearing = mode === 'standby';
  if (candidate.type === 'wake' || candidate.type === 'idle') return { holdMs: 64, hearing };

  const request = candidate.text;
  // A correction is only actionable later against a still-pinned window.
  // Never send its tentative target out of the speech worker.
  if (continuation(request)) return { holdMs: 192, hearing };
  const action = plan(request)?.action;
  if (action === 'selectTab') return { holdMs: 192, hearing };
  if (['activateApp', 'openFolder', 'newTab'].includes(action)) return { holdMs: 64, hearing };
  if (action === 'quitApp') return { holdMs: 256, hearing };
  // The worker does not receive the Mac's app index. Recognize a complete
  // spoken app suffix for timing only. Main resolves the final name.
  if (!action && launchRequest(request)?.explicit && / (?:app|application)[.?!]*$/i.test(request))
    return { holdMs: 64, hearing };
  // Keep pauses in text entry, multi-step commands and unfinished phrases.
  if (
    action ||
    /^(?:please\s+)?(?:write|type|fill|dictate|enter|send|replace|compose)\b/i.test(request) ||
    /\b(?:and|then|or|with|for|in|on|into|to|the|a|an|from|by|using)[,.!?]*$/i.test(request) ||
    request.split(/\s+/).length > 10
  )
    return { holdMs: 512, hearing };
  return { holdMs: 256, hearing };
}
module.exports = { prepareIntent };
