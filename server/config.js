// Central configuration (env vars + optional .env file).
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');

(function loadDotEnv() {
  const f = path.join(ROOT, '.env');
  if (!fs.existsSync(f)) return;
  for (const line of fs.readFileSync(f, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !line.trim().startsWith('#') && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
  }
})();

const env = process.env;

module.exports = {
  ROOT,
  PUBLIC: path.join(ROOT, 'public'),
  DATA: path.join(ROOT, 'data'),
  PORT: Number(env.PORT || 3000),
  DEMO: env.DEMO === '1',

  // provider: auto | anthropic | local | offline
  PROVIDER: env.CONVERGENCE_PROVIDER || 'auto',

  ANTHROPIC_API_KEY: env.ANTHROPIC_API_KEY || '',
  MODEL: env.CONVERGENCE_MODEL || 'claude-sonnet-5-5',
  MODERATOR_MODEL: env.CONVERGENCE_MODERATOR_MODEL || 'claude-haiku-5-5',

  // Any OpenAI-compatible local server: Ollama, LM Studio, llama.cpp, vLLM…
  LOCAL_LLM_URL: (env.LOCAL_LLM_URL || 'http://localhost:11434/v1').replace(/\/$/, ''),
  LOCAL_LLM_MODEL: env.LOCAL_LLM_MODEL || 'qwen3:8b',

  // LUMEN archive: a local clone (or the sparse copy made by `npm run sync:lumen`).
  LUMEN_REPO: env.LUMEN_REPO || 'https://github.com/CL-OPS-stack/LUMEN-LIBRARIES-ARCHIVE.git',
  LUMEN_DIR: path.resolve(ROOT, env.LUMEN_DIR || 'data/lumen'),
  // Only files inside a folder whose name contains this word are visible.
  LUMEN_FOLDER_WORD: (env.LUMEN_FOLDER_WORD || 'mathematics').toLowerCase(),
};
