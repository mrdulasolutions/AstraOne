'use strict';

// Never echo a provider's response body: credential errors can include the pasted key.
function providerError(name, status, body = '') {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  let help = 'Check the selected model and try again.';
  if (
    status === 401 ||
    /incorrect api key|invalid[ _-]?(?:api[ _-]?)?key|api.key.invalid|authentication.failed|unauthenticated/i.test(
      text,
    )
  )
    help = 'The provider rejected the key. Check the provider and replace its key in Models.';
  else if (
    status === 402 ||
    /insufficient.quota|insufficient.credit|out of credits|spending limit|billing/i.test(text)
  )
    help = 'Check the API account balance and spending limit.';
  else if (status === 403) help = 'Check permissions for this key, model and account.';
  else if (status === 429) help = 'Rate limit reached. Wait before trying again.';
  else if (status >= 500) help = 'The provider is temporarily unavailable. Try again later.';
  else if (/image|vision|multimodal|media type/i.test(text))
    help = 'The provider rejected screen input. Choose a vision model or stop sharing.';
  else if (/tool|function.call|json.schema/i.test(text))
    help = 'The provider rejected the tool request. Check model tool support and connected tools.';
  else if (
    status === 404 ||
    /model.*(not found|unknown|not exist|unavailable|unsupported|deprecated)/i.test(text)
  )
    help = 'Check the model ID and your account’s model access.';
  else if (status === 400 || status === 422)
    help = 'The provider rejected the request. Check the model ID, screen input and tool support.';
  return Object.assign(new Error(name + ' ' + status + ' · ' + help), { status });
}
const endpoints = {
  cerebras: 'https://api.cerebras.ai/v1/models',
  xai: 'https://api.x.ai/v1/models',
  openai: 'https://api.openai.com/v1/models',
  openrouter: 'https://openrouter.ai/api/v1/key',
  anthropic: 'https://api.anthropic.com/v1/models',
  gemini: 'https://generativelanguage.googleapis.com/v1beta/models',
};
async function checkConnection(id, name, key, request = fetch) {
  if (!Object.hasOwn(endpoints, id)) throw Error('Unknown API provider.');
  if (!key) throw Error('Enter a ' + name + ' API key first.');
  const headers =
    id === 'anthropic'
      ? { 'x-api-key': key, 'anthropic-version': '2023-06-01' }
      : id === 'gemini'
        ? { 'x-goog-api-key': key }
        : { authorization: 'Bearer ' + key };
  const res = await request(endpoints[id], {
    headers,
    redirect: 'error',
    signal: AbortSignal.timeout(9000),
  }).catch(() => {
    throw Error('Could not reach ' + name + '. Check your network.');
  });
  if (!res.ok) throw providerError(name, res.status, await res.text());
  const data = await res.json().catch(() => null);
  if (id === 'openrouter' && data?.data && !Array.isArray(data.data)) return [];
  const items = id === 'gemini' ? data?.models : data?.data;
  if (!Array.isArray(items)) throw Error('Unexpected model list from ' + name + '.');
  return items
    .map((m) => (id === 'gemini' ? m.name?.replace(/^models\//, '') : m.id))
    .filter((v) => typeof v === 'string' && v !== key && v.length <= 150)
    .filter((v) => id !== 'xai' || !/(imagine|multi-agent)/.test(v))
    .sort();
}
module.exports = { checkConnection, providerError };
