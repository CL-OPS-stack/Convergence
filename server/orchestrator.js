// Server side of a class turn. The logic itself is shared with the browser: public/js/classroom-core.js
const cfg = require('./config');
const providers = require('./providers');
const { runClass: coreRun } = require('../public/js/classroom-core');
const { demoReply } = require('./demo');

async function runClass(body, key, emit, signal) {
  const provider = await providers.resolve({ requested: body.provider, key });
  if (provider.id === 'local' && body.localModel) provider.localModel = String(body.localModel).slice(0, 100);
  // Claude's moderator uses the fast model; a local model moderates itself.
  const moderatorModel = provider.id === 'anthropic' ? cfg.MODERATOR_MODEL : undefined;
  const model = provider.id === 'anthropic' ? (body.model || cfg.MODEL) : undefined;
  const { localContextSize } = require('../public/js/classroom-core');
  const contextTokens = provider.id === 'local' ? ((await localContextSize(cfg.LOCAL_LLM_URL)) || Number(process.env.LOCAL_LLM_CONTEXT || 4096)) : undefined;
  await coreRun(body, { provider, chat: providers.chat, emit, signal, model, moderatorModel, demoReply, contextTokens });
}

module.exports = { runClass };
