// One isolated-world listener per document. The page never receives a token,
// arbitrary source, global events or a path to the local app.
'use strict';
(() => {
  const key = Symbol.for('astraone.pairedPage');
  if (globalThis[key]) chrome.runtime.onMessage.removeListener(globalThis[key]);
  const pairedUrl = location.href;
  let planned;
  const normalize = (value) => (value || '').normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();
  const blocked =
    /cc-|password|passcode|secret|credential|one[- ]?time|verification code|security code|card number|credit|debit|payment|bank|cvv|cvc|ssn|social security|\b(pin|otp|2fa|login|sign in|api key|pay|delete|purchase|buy|checkout|transfer|submit|send)\b/i;
  const blockedFields =
    'input[type="password"],input[autocomplete*="password" i],input[autocomplete*="cc-" i],input[autocomplete*="one-time-code" i]';
  const controls =
    'button,input,textarea,[role="button"],[role="checkbox"],[role="switch"],[role="tab"],summary';
  function describe(node) {
    if (
      !node.isConnected ||
      node.closest('[hidden],[inert],[aria-hidden=true],[aria-disabled=true]') ||
      node.matches(':disabled,[disabled],[readonly]') ||
      node.form?.querySelector(blockedFields)
    )
      return;
    const field =
      node instanceof HTMLTextAreaElement ||
      (node instanceof HTMLInputElement && ['text', 'search'].includes(node.type));
    if (node instanceof HTMLInputElement && !field && !['checkbox', 'radio', 'button'].includes(node.type))
      return;
    if (
      (node instanceof HTMLButtonElement && node.form && node.type !== 'button') ||
      node.closest('a[href],[contenteditable=true]')
    )
      return;
    const role = field ? 'field' : 'button';
    const labels = node.labels ? Array.from(node.labels, (el) => el.innerText).join(' ') : '';
    const label = normalize(
      node.getAttribute('aria-label') ||
        labels ||
        (field ? node.placeholder : node instanceof HTMLInputElement ? '' : node.innerText),
    );
    if (
      !label ||
      label.length > 120 ||
      blocked.test(
        [label, node.id, node.getAttribute('name'), node.getAttribute('autocomplete'), node.placeholder].join(
          ' ',
        ),
      )
    )
      return;
    if (field && node.autocomplete && node.autocomplete !== 'off') return;
    const { left, top, width, height } = node.getBoundingClientRect();
    const x = left + width / 2,
      y = top + height / 2;
    if (
      width < 3 ||
      height < 3 ||
      x < 0 ||
      y < 0 ||
      x >= innerWidth ||
      y >= innerHeight ||
      !node.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) ||
      !node.contains(document.elementFromPoint(x, y))
    )
      return;
    const state = [
      node.getAttribute('aria-expanded'),
      node.getAttribute('aria-selected'),
      node.getAttribute('aria-checked'),
      node.getAttribute('aria-pressed'),
      node instanceof HTMLInputElement ? node.checked : null,
      node.parentElement instanceof HTMLDetailsElement ? node.parentElement.open : null,
    ];
    return {
      node,
      role,
      label,
      state,
      rect: [left, top, width, height],
      type: node.type,
      aria: node.getAttribute('role'),
    };
  }
  function read() {
    if (
      !/^https:$/.test(location.protocol) ||
      location.href !== pairedUrl ||
      document.visibilityState !== 'visible' ||
      window !== window.top ||
      document.querySelector(blockedFields)
    )
      throw Error();
    const all = document.querySelectorAll(controls);
    if (all.length > 600) throw Error();
    return Array.from(all, describe).filter(Boolean);
  }
  const stateOf = (item) => JSON.stringify(item.state);
  function same(a, b) {
    return (
      b &&
      a.node === b.node &&
      a.role === b.role &&
      a.label === b.label &&
      a.type === b.type &&
      a.aria === b.aria &&
      stateOf(a) === stateOf(b) &&
      a.rect.every((n, i) => n === b.rect[i])
    );
  }
  async function handle(req) {
    const previous = planned;
    planned = null;
    if (req.step === 'stop') return { status: 'stopped' };
    const items = read();
    if (req.step === 'inspect')
      return {
        status: 'inspected',
        buttons: items.filter((i) => i.role === 'button').length,
        fields: items.filter((i) => i.role === 'field').length,
      };
    if (req.step === 'prepare') {
      const matches = items.filter((i) => i.role === req.role && i.label === normalize(req.label));
      if (matches.length !== 1) return { status: matches.length ? 'ambiguous' : 'missing' };
      const item = matches[0];
      // A field changing under the user must never be overwritten by a stale operation.
      planned = {
        item,
        id: req.id,
        until: performance.now() + 2500,
        value: item.role === 'field' ? item.node.value : null,
      };
      return { status: 'ready' };
    }
    if (
      req.step !== 'commit' ||
      !previous ||
      previous.id !== req.id ||
      performance.now() > previous.until ||
      Date.now() > req.expires
    )
      return { status: 'changed' };
    const item = previous.item,
      node = item.node;
    const matches = items.filter((i) => i.role === item.role && i.label === item.label);
    if (matches.length !== 1 || !same(item, matches[0])) return { status: 'changed' };
    if (item.role === 'field') {
      if (
        node.value !== previous.value ||
        typeof req.text !== 'string' ||
        !req.text.trim() ||
        req.text.length > 300 ||
        /[\x00-\x1f\x7f]/.test(req.text)
      )
        return { status: 'changed' };
      const proto =
        node instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(node, req.text);
      node.dispatchEvent(new Event('input', { bubbles: true }));
    } else {
      node.click();
    }
    // Only read the same element. Never replay a click to obtain evidence.
    await new Promise((resolve) => setTimeout(resolve, 160));
    if (location.href !== pairedUrl || !node.isConnected) return { status: 'sent' };
    const after = describe(node);
    const verified =
      after &&
      after.role === item.role &&
      (item.role === 'field'
        ? after.label === item.label && node.value === req.text
        : item.state.some(
            (old, i) =>
              [true, false, 'true', 'false'].includes(old) &&
              String(after.state[i]) === String(old === 'false' || old === false),
          ));
    return { status: verified ? 'verified' : 'sent' };
  }
  globalThis[key] = (req, sender, reply) => {
    if (sender.id !== chrome.runtime.id || !req?.step) return;
    if (req.step === 'stop') {
      planned = null;
      return;
    }
    handle(req).then(reply, () => reply({ status: 'blocked' }));
    return true;
  };
  chrome.runtime.onMessage.addListener(globalThis[key]);
})();
