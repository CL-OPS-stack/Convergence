// Serverless "brain": runs the classroom entirely in the browser (GitHub Pages / no server).
// Claude is called directly with the user's own key; local models via an OpenAI-compatible URL
// (Ollama needs OLLAMA_ORIGINS=* to allow the browser); otherwise the offline librarian.
(function () {
  const Core = window.ClassroomCore;

  async function status(s) {
    const online = navigator.onLine;
    const models = s.localUrl ? await Core.localModels(s.localUrl) : null;
    return { online, hasKey: !!s.apiKey, local: !!models, localModels: models || [], localUrl: s.localUrl, localModel: s.localModel, serverless: true };
  }

  async function resolve(s) {
    const want = s.provider || 'auto';
    const st = await status(s);
    const claude = { id: 'anthropic', label: 'Claude (online, direct)' };
    const local = { id: 'local', label: 'Local model (offline)' };
    const off = (reason) => ({ id: 'offline', label: 'Offline librarian', reason });
    if (want === 'offline') return off();
    if (want === 'anthropic') return st.hasKey && st.online ? claude : off(st.hasKey ? 'no internet' : 'no API key');
    if (want === 'local') return st.local ? local : off('local model not reachable');
    if (st.hasKey && st.online) return claude;
    if (st.local) return local;
    return off(st.hasKey ? 'no internet and no local model' : 'no API key and no local model');
  }

  async function run(body, s, emit, signal) {
    const provider = await resolve(s);
    const chat = (p, opts) => p.id === 'anthropic'
      ? Core.anthropicChat({ ...opts, key: s.apiKey })
      : Core.openaiChat({ ...opts, baseUrl: s.localUrl, model: s.localModel || 'qwen3:8b' });
    const isClaude = provider.id === 'anthropic';
    const contextTokens = provider.id === 'local' ? ((await Core.localContextSize(s.localUrl)) || 4096) : undefined;
    await Core.runClass(body, { provider, chat, emit, signal, contextTokens, model: isClaude ? (s.model || 'claude-sonnet-5-5') : undefined, moderatorModel: isClaude ? 'claude-haiku-5-5' : undefined });
  }

  window.BrowserBrain = { status, run };
})();
