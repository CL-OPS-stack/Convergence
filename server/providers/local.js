// Local, fully offline model through any OpenAI-compatible server (Ollama, LM Studio, llama.cpp …).
// Client shared with the browser: public/js/classroom-core.js
const cfg = require('../config');
const { openaiChat, localModels } = require('../../public/js/classroom-core');

let reach = { t: 0, ok: false, models: [] };
async function reachable() {
  if (Date.now() - reach.t < 15000) return reach.ok;
  const models = await localModels(cfg.LOCAL_LLM_URL);
  reach = { t: Date.now(), ok: !!models, models: models || [] };
  return reach.ok;
}

function chat(opts) { return openaiChat({ ...opts, baseUrl: cfg.LOCAL_LLM_URL, model: opts.model || cfg.LOCAL_LLM_MODEL }); }

module.exports = { id: 'local', label: 'Local model (offline)', chat, reachable, models: () => reach.models };
