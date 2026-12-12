// Local, fully offline LLM through any OpenAI-compatible server
// (Ollama: http://localhost:11434/v1, LM Studio: http://localhost:1234/v1, llama.cpp server: http://localhost:8080/v1).
const cfg = require('../config');
const { readSSE } = require('./sse');

async function chat({ model, system, messages, maxTokens = 2048, onText, signal, baseUrl }) {
  const url = `${(baseUrl || cfg.LOCAL_LLM_URL).replace(/\/$/, '')}/chat/completions`;
  const r = await fetch(url, {
    method: 'POST',
    signal,
    headers: { 'content-type': 'application/json', authorization: 'Bearer local' },
    body: JSON.stringify({ model: model || cfg.LOCAL_LLM_MODEL, messages: [{ role: 'system', content: system }, ...messages], max_tokens: maxTokens, stream: !!onText, temperature: 0.4 }),
  });
  if (!r.ok) throw new Error(`Local model ${r.status}: ${(await r.text()).slice(0, 300)}`);
  if (!onText) {
    const j = await r.json();
    return stripThinking(j.choices?.[0]?.message?.content || '');
  }
  let full = ''; let inThink = false;
  await readSSE(r.body, (ev) => {
    let t = ev.choices?.[0]?.delta?.content || '';
    if (!t) return;
    // hide <think>…</think> blocks emitted by reasoning models (qwen3, deepseek-r1)
    if (t.includes('<think>')) { inThink = true; t = t.split('<think>')[0]; }
    if (inThink) { if (!t.includes('</think>')) return; inThink = false; t = t.split('</think>').pop(); }
    if (t) { full += t; onText(t); }
  });
  return full;
}

function stripThinking(s) { return s.replace(/<think>[\s\S]*?<\/think>/g, '').trim(); }

let reach = { t: 0, ok: false, models: [] };
async function reachable(baseUrl) {
  if (Date.now() - reach.t < 15000 && !baseUrl) return reach.ok;
  try {
    const r = await fetch(`${(baseUrl || cfg.LOCAL_LLM_URL)}/models`, { signal: AbortSignal.timeout(1500) });
    const j = r.ok ? await r.json() : null;
    reach = { t: Date.now(), ok: r.ok, models: (j?.data || []).map((m) => m.id) };
  } catch { reach = { t: Date.now(), ok: false, models: [] }; }
  return reach.ok;
}
function models() { return reach.models; }

module.exports = { id: 'local', label: 'Local model (offline)', chat, reachable, models };
