// Chooses the model provider for each class turn.
// auto: Claude when online with a key → local model (Ollama/LM Studio/llama.cpp) → offline librarian.
const cfg = require('../config');
const anthropic = require('./anthropic');
const local = require('./local');

async function resolve({ requested, key }) {
  const want = requested || cfg.PROVIDER;
  if (cfg.DEMO) return { id: 'demo', label: 'Demo' };
  if (want === 'offline') return { id: 'offline', label: 'Offline librarian' };
  if (want === 'anthropic') return key ? { id: 'anthropic', label: anthropic.label, key } : { id: 'offline', label: 'Offline librarian', reason: 'no API key' };
  if (want === 'local') return (await local.reachable()) ? { id: 'local', label: local.label } : { id: 'offline', label: 'Offline librarian', reason: 'local model not running' };
  // auto
  if (key && (await anthropic.reachable())) return { id: 'anthropic', label: anthropic.label, key };
  if (await local.reachable()) return { id: 'local', label: local.label };
  return { id: 'offline', label: 'Offline librarian', reason: key ? 'no internet and no local model' : 'no API key and no local model' };
}

async function status(key) {
  const [online, localUp] = await Promise.all([anthropic.reachable(), local.reachable()]);
  return { online, hasKey: !!key, local: localUp, localModels: local.models(), localUrl: cfg.LOCAL_LLM_URL, localModel: cfg.LOCAL_LLM_MODEL, provider: cfg.PROVIDER, demo: cfg.DEMO };
}

function chat(provider, opts) {
  if (provider.id === 'anthropic') return anthropic.chat({ ...opts, key: provider.key });
  if (provider.id === 'local') return local.chat({ ...opts, model: provider.localModel || cfg.LOCAL_LLM_MODEL });
  throw new Error(`Provider ${provider.id} cannot chat`);
}

module.exports = { resolve, status, chat };
