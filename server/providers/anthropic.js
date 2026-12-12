// Anthropic Messages API (online).
const { readSSE } = require('./sse');

async function chat({ key, model, system, messages, maxTokens = 2048, onText, signal }) {
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    signal,
    headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model, system, messages, max_tokens: maxTokens, stream: !!onText }),
  });
  if (!r.ok) throw new Error(`Anthropic API ${r.status}: ${(await r.text()).slice(0, 400)}`);
  if (!onText) {
    const j = await r.json();
    return j.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  }
  let full = '';
  await readSSE(r.body, (ev) => {
    if (ev.type === 'content_block_delta' && ev.delta?.type === 'text_delta') { full += ev.delta.text; onText(ev.delta.text); }
    if (ev.type === 'error') throw new Error(ev.error?.message || 'stream error');
  });
  return full;
}

let reach = { t: 0, ok: false };
async function reachable() {
  if (Date.now() - reach.t < 30000) return reach.ok;
  try {
    await fetch('https://api.anthropic.com/v1/messages', { method: 'HEAD', signal: AbortSignal.timeout(2500) });
    reach = { t: Date.now(), ok: true };
  } catch { reach = { t: Date.now(), ok: false }; }
  return reach.ok;
}

module.exports = { id: 'anthropic', label: 'Claude (online)', chat, reachable };
