// Classroom core, shared by the Node server and the browser (serverless / GitHub Pages mode).
// Contains: model clients (Claude, OpenAI-compatible local models), the moderator, and the turn loop.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./agents.js'), require('./offline-tutor.js'));
  else root.ClassroomCore = factory(root.ConvergenceAgents, root.OfflineTutor);
})(typeof self !== 'undefined' ? self : this, function (Agents, OfflineTutor) {
  const { AGENTS, MODES } = Agents;

  // ---------- streaming ----------
  async function readSSE(body, onEvent) {
    const reader = body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let m;
      while ((m = buf.match(/\r?\n\r?\n/))) {
        const block = buf.slice(0, m.index);
        buf = buf.slice(m.index + m[0].length);
        for (const line of block.split(/\r?\n/)) {
          if (!line.startsWith('data:')) continue;
          const data = line.slice(5).trim();
          if (!data || data === '[DONE]') continue;
          let ev; try { ev = JSON.parse(data); } catch (e) { continue; }
          onEvent(ev);
        }
      }
    }
  }

  // ---------- model clients ----------
  async function anthropicChat({ key, model, system, messages, maxTokens = 2048, onText, signal }) {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST', signal,
      headers: {
        'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true', // allows the serverless (browser) mode
      },
      body: JSON.stringify({ model, system, messages, max_tokens: maxTokens, stream: !!onText }),
    });
    if (!r.ok) throw new Error(`Claude API ${r.status}: ${(await r.text()).slice(0, 300)}`);
    if (!onText) { const j = await r.json(); return j.content.filter((b) => b.type === 'text').map((b) => b.text).join(''); }
    let full = '';
    await readSSE(r.body, (ev) => {
      if (ev.type === 'content_block_delta' && ev.delta && ev.delta.type === 'text_delta') { full += ev.delta.text; onText(ev.delta.text); }
      if (ev.type === 'error') throw new Error((ev.error && ev.error.message) || 'stream error');
    });
    return full;
  }

  // Ollama (http://localhost:11434/v1), LM Studio, llama.cpp, vLLM … any OpenAI-compatible server.
  async function openaiChat({ baseUrl, model, system, messages, maxTokens = 2048, onText, signal }) {
    const r = await fetch(`${baseUrl.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST', signal,
      headers: { 'content-type': 'application/json', authorization: 'Bearer local' },
      body: JSON.stringify({ model, messages: [{ role: 'system', content: system }].concat(messages), max_tokens: maxTokens, stream: !!onText, temperature: 0.4 }),
    });
    if (!r.ok) throw new Error(`Local model ${r.status}: ${(await r.text()).slice(0, 300)}`);
    if (!onText) { const j = await r.json(); return ((j.choices && j.choices[0].message.content) || '').replace(/<think>[\s\S]*?<\/think>/g, '').trim(); }
    let full = ''; let inThink = false;
    await readSSE(r.body, (ev) => {
      let t = (ev.choices && ev.choices[0] && ev.choices[0].delta && ev.choices[0].delta.content) || '';
      if (!t) return;
      if (t.includes('<think>')) { inThink = true; t = t.split('<think>')[0]; }
      if (inThink) { if (!t.includes('</think>')) return; inThink = false; t = t.split('</think>').pop(); }
      if (t) { full += t; onText(t); }
    });
    return full;
  }

  async function localModels(baseUrl, timeoutMs = 1500) {
    const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const r = await fetch(`${baseUrl.replace(/\/$/, '')}/models`, { signal: ctl.signal });
      if (!r.ok) return null;
      const j = await r.json();
      return (j.data || []).map((m) => m.id);
    } catch (e) { return null; } finally { clearTimeout(tm); }
  }

  // llama.cpp's server reports its context window at /props (Ollama and others: unknown → null).
  async function localContextSize(baseUrl) {
    const root = baseUrl.replace(/\/v1\/?$/, '');
    const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), 2000);
    try {
      const r = await fetch(`${root}/props`, { signal: ctl.signal });
      if (!r.ok) return null;
      const j = await r.json();
      return (j.default_generation_settings && j.default_generation_settings.n_ctx) || j.n_ctx || null;
    } catch (e) { return null; } finally { clearTimeout(tm); }
  }

  // ---------- prompts ----------
  const transcriptText = (history) => history.slice(-24).map((m) => {
    const who = m.agent ? `${(AGENTS[m.agent] || {}).name || m.agent} (${(AGENTS[m.agent] || {}).role || 'agent'})` : 'STUDENT';
    return `### ${who}\n${m.content}`;
  }).join('\n\n');
  const passagesText = (ps) => ps.map((p, i) => `[S${i + 1}] from "${p.title}"${p.page ? `, p.${p.page}` : ''}:\n${p.text}`).join('\n\n');
  const notesText = (ns) => ns.map((n) => `- (${n.title}, p.${n.page}) ${n.text ? `“${n.text}” ` : ''}${n.note ? `— note: ${n.note}` : ''}${n.tags && n.tags.length ? ` [${n.tags.join(', ')}]` : ''}`).join('\n');

  function systemFor(agentId, ctx) {
    const a = AGENTS[agentId];
    return `You are ${a.name}, the ${a.role} in "Convergence", a live multi-agent classroom for mathematics and theoretical physics.
${a.persona}

Classroom context:
- Field: ${ctx.field || 'general mathematics & theoretical physics'}
- Mode: ${(MODES[ctx.mode] || {}).name || 'Lecture'}: ${(MODES[ctx.mode] || {}).brief || ''}
- Student level: ${ctx.level || 'advanced undergraduate'}
- Others present: ${ctx.agents.filter((x) => x !== agentId).map((x) => AGENTS[x].name).join(', ') || 'none'}

Rules:
- Math in LaTeX: inline $...$, display $$...$$. Markdown otherwise.
- Do not repeat another agent; build on it, or disagree explicitly and say why.
- Be concise unless asked for depth (aim < 350 words).
- Be honest about open problems (the Riemann Hypothesis is unproven) and about uncertainty.
- When library passages are provided, ground claims in them and cite [S#]; never fabricate citations, page numbers or quotes.
- The student's own highlights/notes, if given, show what they care about; connect to them when relevant.`;
  }

  // Rough token estimate (≈3.2 characters per token for mixed English and maths).
  const est = (str) => Math.ceil(String(str).length / 3.2);

  function buildUser(hist, passages, notes, directive, name) {
    return `Transcript so far:\n\n${transcriptText(hist)}\n\n`
      + (passages.length ? `Library passages from the student's books/papers:\n\n${passagesText(passages)}\n\n` : '')
      + (notes.length ? `The student's own highlights & notes in these books:\n${notesText(notes)}\n\n` : '')
      + `Moderator's directive for you: ${directive || 'Respond in your role to the latest message.'}\n\nNow speak as ${name}.`;
  }

  // Shrinks the prompt until it fits a small local model: older turns go first, then pages are shortened.
  function fitUser(system, history, ctx, directive, name, budget) {
    let hist = history.slice(-10).map((m) => ({ agent: m.agent, content: m.content.slice(0, 3000) }));
    let passages = ctx.passages.map((p) => Object.assign({}, p));
    let notes = ctx.notes.slice();
    let user = buildUser(hist, passages, notes, directive, name);
    for (let guard = 0; budget && est(system) + est(user) > budget && guard < 60; guard++) {
      if (hist.length > 2) hist = hist.slice(1);
      else if (notes.length > 3) notes = notes.slice(0, 3);
      else if (passages.some((p) => p.text.length > 500)) passages = passages.map((p) => Object.assign({}, p, { text: p.text.slice(0, Math.max(300, Math.floor(p.text.length * 0.8))) }));
      else if (passages.length > 1) passages = passages.slice(0, -1);
      else if (notes.length) notes = [];
      else hist = hist.map((m) => ({ agent: m.agent, content: m.content.slice(0, Math.floor(m.content.length * 0.7)) }));
      user = buildUser(hist, passages, notes, directive, name);
    }
    return user;
  }

  function clean(arr, n, fields) {
    return (Array.isArray(arr) ? arr : []).slice(0, n).map((x) => {
      const o = {}; fields.forEach(([k, len]) => { o[k] = typeof x[k] === 'string' && len ? x[k].slice(0, len) : x[k]; }); return o;
    });
  }

  function contextFrom(body) {
    return {
      mode: MODES[body.mode] ? body.mode : 'lecture',
      field: String(body.field || '').slice(0, 200),
      level: String(body.level || '').slice(0, 100),
      agents: (() => {
        const list = (Array.isArray(body.agents) ? body.agents : Object.keys(AGENTS)).filter((a) => AGENTS[a]);
        return list.length ? list : ['professor', 'librarian']; // nobody ticked: keep the class running
      })(),
      passages: clean(body.passages, 8, [['title', 200], ['page'], ['text', 2500], ['requested']]),
      notes: clean(body.notes, 12, [['title', 200], ['page'], ['text', 400], ['note', 400], ['tags']]),
    };
  }

  // ---------- moderator (SimClass-style class control) ----------
  async function plan({ provider, chat, history, ctx, moderatorModel }) {
    const allowed = ctx.agents;
    let order = ((MODES[ctx.mode] || {}).defaultOrder || ['professor']).filter((a) => allowed.includes(a));
    if (!order.length) order = allowed.slice(0, 2);
    if (ctx.passages.length && allowed.includes('librarian') && !order.includes('librarian')) order.unshift('librarian');
    const fallback = order.slice(0, 3).map((agent) => ({ agent, directive: '' }));
    if (provider.id === 'demo') return fallback;
    if (provider.id === 'offline') return [{ agent: 'librarian', directive: '' }];
    try {
      const roster = allowed.map((id) => `- ${id}: ${AGENTS[id].role}`).join('\n');
      const out = await chat(provider, {
        model: moderatorModel, maxTokens: 400,
        system: `You moderate a multi-agent math/physics classroom. Choose who speaks next (1-3 speakers, in order) and give each a one-sentence directive. Mode: ${(MODES[ctx.mode] || {}).name}. ${ctx.passages.length ? 'Library passages ARE available; include librarian when the question concerns the reading.' : 'No library passages.'} A classmate may ask a clarifying question the student might be too shy to ask.
Roster:\n${roster}
Reply with ONLY JSON: {"speakers":[{"agent":"<id>","directive":"..."}]}`,
        messages: [{ role: 'user', content: transcriptText(history.slice(-6).map((m) => ({ agent: m.agent, content: m.content.slice(0, 700) }))) || '(empty)' }],
      });
      const json = JSON.parse(out.slice(out.indexOf('{'), out.lastIndexOf('}') + 1));
      const speakers = (json.speakers || []).filter((s) => allowed.includes(s.agent)).slice(0, 3);
      return speakers.length ? speakers : fallback;
    } catch (e) { return fallback; }
  }

  // ---------- one class turn ----------
  // deps: { provider, chat(provider, opts), emit(event, data), signal, model, moderatorModel, demoReply? }
  async function runClass(body, deps) {
    const { provider, chat, emit, signal } = deps;
    const ctx = contextFrom(body);
    const history = clean(body.history, 40, [['agent', 40], ['content', 12000]]).map((m) => ({ agent: AGENTS[m.agent] ? m.agent : null, content: m.content || '' }));
    const lastUser = (history.slice().reverse().find((m) => !m.agent) || {}).content || '';
    emit('provider', { id: provider.id, label: provider.label, reason: provider.reason });

    const speakers = body.only && AGENTS[body.only] && provider.id !== 'offline'
      ? [{ agent: body.only, directive: body.directive || '' }]
      : await plan({ provider, chat, history, ctx, moderatorModel: deps.moderatorModel });
    emit('plan', { speakers });

    for (const sp of speakers) {
      if (signal && signal.aborted) break;
      emit('agent_start', { agent: sp.agent, directive: sp.directive });
      let text = '';
      try {
        if (provider.id === 'demo' || provider.id === 'offline') {
          text = provider.id === 'demo' ? deps.demoReply(sp.agent, ctx, lastUser) : OfflineTutor.answer({ question: lastUser, passages: ctx.passages, notes: ctx.notes });
          for (const piece of text.match(/[\s\S]{1,40}/g) || []) emit('delta', { agent: sp.agent, text: piece });
        } else {
          const system = systemFor(sp.agent, ctx);
          const maxTokens = deps.contextTokens ? 1024 : 2048;
          const call = (ctxTokens) => chat(provider, {
            model: deps.model, maxTokens, signal, system,
            messages: [{ role: 'user', content: fitUser(system, history, ctx, sp.directive, AGENTS[sp.agent].name, ctxTokens ? ctxTokens - maxTokens - 96 : 0) }],
            onText: (t) => emit('delta', { agent: sp.agent, text: t }),
          });
          try {
            text = await call(deps.contextTokens);
          } catch (e) {
            // A local model with a smaller window than expected: retry once, sized to what it reported.
            const m = /n_ctx"?\s*[:=]\s*(\d+)/.exec(e.message) || /context (?:size|length)[^\d]*(\d{3,6})/i.exec(e.message);
            if (!m) throw e;
            deps.contextTokens = Number(m[1]);
            text = await call(deps.contextTokens);
          }
        }
      } catch (e) {
        if (!(signal && signal.aborted)) emit('error', { agent: sp.agent, message: e.message });
      }
      history.push({ agent: sp.agent, content: text });
      emit('agent_end', { agent: sp.agent });
    }
    emit('done', {});
  }

  return { readSSE, anthropicChat, openaiChat, localModels, localContextSize, runClass, systemFor, transcriptText, fitUser, est };
});
