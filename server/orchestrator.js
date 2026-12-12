// Classroom orchestration: a moderator picks speakers (SimClass-style "class control"),
// then each agent speaks in turn, seeing what the others said.
const cfg = require('./config');
const { AGENTS, MODES } = require('./agents');
const providers = require('./providers');
const OfflineTutor = require('../public/js/offline-tutor');
const { demoReply } = require('./demo');

function transcriptText(history) {
  return history.slice(-24).map((m) => {
    const who = m.agent ? `${AGENTS[m.agent]?.name || m.agent} (${AGENTS[m.agent]?.role || 'agent'})` : 'STUDENT';
    return `### ${who}\n${m.content}`;
  }).join('\n\n');
}

function passagesText(passages) {
  return passages.map((p, i) => `[S${i + 1}] from "${p.title}"${p.page ? `, p.${p.page}` : ''}:\n${p.text}`).join('\n\n');
}

function notesText(notes) {
  return notes.map((n) => `- (${n.title}, p.${n.page}) ${n.text ? `“${n.text}” ` : ''}${n.note ? `— note: ${n.note}` : ''}${n.tags?.length ? ` [${n.tags.join(', ')}]` : ''}`).join('\n');
}

function systemFor(agentId, ctx) {
  const a = AGENTS[agentId];
  return `You are ${a.name}, the ${a.role} in "Convergence", a live multi-agent classroom for mathematics and theoretical physics.
${a.persona}

Classroom context:
- Field: ${ctx.field || 'general mathematics & theoretical physics'}
- Mode: ${MODES[ctx.mode]?.name || 'Lecture'}: ${MODES[ctx.mode]?.brief || ''}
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

function clean(arr, n, fields) {
  return (Array.isArray(arr) ? arr : []).slice(0, n).map((x) => Object.fromEntries(fields.map(([k, len]) => [k, typeof x[k] === 'string' ? x[k].slice(0, len) : x[k]])));
}

async function plan({ provider, history, ctx }) {
  const allowed = ctx.agents;
  let order = (MODES[ctx.mode]?.defaultOrder || ['professor']).filter((a) => allowed.includes(a));
  if (!order.length) order = allowed.slice(0, 2);
  if (ctx.passages.length && allowed.includes('librarian') && !order.includes('librarian')) order.unshift('librarian');
  const fallback = order.slice(0, 3).map((agent) => ({ agent, directive: '' }));
  if (provider.id === 'demo') return fallback;
  if (provider.id === 'offline') return [{ agent: 'librarian', directive: '' }];
  try {
    const roster = allowed.map((id) => `- ${id}: ${AGENTS[id].role}`).join('\n');
    const out = await providers.chat(provider, {
      model: provider.id === 'anthropic' ? cfg.MODERATOR_MODEL : undefined,
      localModel: ctx.localModel,
      maxTokens: 400,
      system: `You moderate a multi-agent math/physics classroom. Choose who speaks next (1-3 speakers, in order) and give each a one-sentence directive. Mode: ${MODES[ctx.mode]?.name}. ${ctx.passages.length ? 'Library passages ARE available; include librarian when the question concerns the reading.' : 'No library passages.'} A classmate may ask a clarifying question the student might be too shy to ask.
Roster:\n${roster}
Reply with ONLY JSON: {"speakers":[{"agent":"<id>","directive":"..."}]}`,
      messages: [{ role: 'user', content: transcriptText(history) || '(empty)' }],
    });
    const json = JSON.parse(out.slice(out.indexOf('{'), out.lastIndexOf('}') + 1));
    const speakers = (json.speakers || []).filter((s) => allowed.includes(s.agent)).slice(0, 3);
    return speakers.length ? speakers : fallback;
  } catch {
    return fallback;
  }
}

async function runClass(body, key, emit, signal) {
  const ctx = {
    mode: MODES[body.mode] ? body.mode : 'lecture',
    field: String(body.field || '').slice(0, 200),
    level: String(body.level || '').slice(0, 100),
    agents: (Array.isArray(body.agents) ? body.agents : Object.keys(AGENTS)).filter((a) => AGENTS[a]),
    passages: clean(body.passages, 8, [['title', 200], ['page'], ['text', 2500]]),
    notes: clean(body.notes, 12, [['title', 200], ['page'], ['text', 400], ['note', 400], ['tags']]),
    localModel: body.localModel ? String(body.localModel).slice(0, 100) : undefined,
  };
  const history = clean(body.history, 40, [['agent', 40], ['content', 12000]]).map((m) => ({ agent: AGENTS[m.agent] ? m.agent : null, content: m.content || '' }));
  const lastUser = [...history].reverse().find((m) => !m.agent)?.content || '';

  const provider = await providers.resolve({ requested: body.provider, key });
  emit('provider', { id: provider.id, label: provider.label, reason: provider.reason });

  const speakers = body.only && AGENTS[body.only] && provider.id !== 'offline'
    ? [{ agent: body.only, directive: body.directive || '' }]
    : await plan({ provider, history, ctx });
  emit('plan', { speakers });

  for (const sp of speakers) {
    if (signal.aborted) break;
    emit('agent_start', { agent: sp.agent, directive: sp.directive });
    let text = '';
    try {
      if (provider.id === 'demo' || provider.id === 'offline') {
        text = provider.id === 'demo' ? demoReply(sp.agent, ctx, lastUser) : OfflineTutor.answer({ question: lastUser, passages: ctx.passages, notes: ctx.notes });
        for (const piece of text.match(/[\s\S]{1,40}/g) || []) emit('delta', { agent: sp.agent, text: piece });
      } else {
        const user = `Transcript so far:\n\n${transcriptText(history)}\n\n`
          + (ctx.passages.length ? `Library passages from the student's books/papers:\n\n${passagesText(ctx.passages)}\n\n` : '')
          + (ctx.notes.length ? `The student's own highlights & notes in these books:\n${notesText(ctx.notes)}\n\n` : '')
          + `Moderator's directive for you: ${sp.directive || 'Respond in your role to the latest message.'}\n\nNow speak as ${AGENTS[sp.agent].name}.`;
        text = await providers.chat(provider, {
          model: body.model || cfg.MODEL, localModel: ctx.localModel, maxTokens: 2048, signal,
          system: systemFor(sp.agent, ctx), messages: [{ role: 'user', content: user }],
          onText: (t) => emit('delta', { agent: sp.agent, text: t }),
        });
      }
    } catch (e) {
      if (!signal.aborted) emit('error', { agent: sp.agent, message: e.message });
    }
    history.push({ agent: sp.agent, content: text });
    emit('agent_end', { agent: sp.agent });
  }
  emit('done', {});
}

module.exports = { runClass };
