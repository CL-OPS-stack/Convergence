#!/usr/bin/env node
// Convergence — multi-agent classroom for mathematics & theoretical physics.
// Zero dependencies: Node 18+ only. Run: ANTHROPIC_API_KEY=sk-... node server.js

const http = require('http');
const fs = require('fs');
const path = require('path');
const { AGENTS, MODES, FIELDS } = require('./lib/agents');

loadDotEnv();
const PORT = Number(process.env.PORT || 3000);
const API_KEY = process.env.ANTHROPIC_API_KEY || '';
const MODEL = process.env.CONVERGENCE_MODEL || 'claude-sonnet-5-5';
const MODERATOR_MODEL = process.env.CONVERGENCE_MODERATOR_MODEL || 'claude-haiku-5-5';
const DEMO = process.env.DEMO === '1';
const PUBLIC = path.join(__dirname, 'public');
const MAX_BODY = 25 * 1024 * 1024;

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.ico': 'image/x-icon',
};

function loadDotEnv() {
  const f = path.join(__dirname, '.env');
  if (!fs.existsSync(f)) return;
  for (const line of fs.readFileSync(f, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
  }
}

// ---------- helpers ----------
function send(res, code, body, type = 'application/json') {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > MAX_BODY) { reject(new Error('Body too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}

function sse(res) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
  return (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

function keyFrom(req) { return req.headers['x-api-key'] || API_KEY; }

// ---------- Anthropic API ----------
async function claude({ key, model, system, messages, maxTokens = 2048, onText }) {
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model, system, messages, max_tokens: maxTokens, stream: !!onText }),
  });
  if (!r.ok) throw new Error(`Anthropic API ${r.status}: ${(await r.text()).slice(0, 400)}`);
  if (!onText) {
    const j = await r.json();
    return j.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  }
  let full = ''; let buf = '';
  const dec = new TextDecoder();
  for await (const chunk of r.body) {
    buf += dec.decode(chunk, { stream: true });
    let i;
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const block = buf.slice(0, i); buf = buf.slice(i + 2);
      const dataLine = block.split('\n').find((l) => l.startsWith('data:'));
      if (!dataLine) continue;
      let ev; try { ev = JSON.parse(dataLine.slice(5)); } catch { continue; }
      if (ev.type === 'content_block_delta' && ev.delta?.type === 'text_delta') { full += ev.delta.text; onText(ev.delta.text); }
      if (ev.type === 'error') throw new Error(ev.error?.message || 'stream error');
    }
  }
  return full;
}

// ---------- classroom orchestration ----------
function transcriptText(history) {
  return history.slice(-24).map((m) => {
    const who = m.agent ? `${AGENTS[m.agent]?.name || m.agent} (${AGENTS[m.agent]?.role || 'agent'})` : 'STUDENT';
    return `### ${who}\n${m.content}`;
  }).join('\n\n');
}

function passagesText(passages) {
  if (!passages?.length) return '';
  return passages.map((p, i) => `[S${i + 1}] from "${p.title}"${p.page ? `, p.${p.page}` : ''}:\n${p.text}`).join('\n\n');
}

function systemFor(agentId, ctx) {
  const a = AGENTS[agentId];
  return `You are ${a.name}, the ${a.role} in "Convergence", a live multi-agent classroom for mathematics and theoretical physics.
${a.persona}

Classroom context:
- Field: ${ctx.field || 'general mathematics & theoretical physics'}
- Mode: ${MODES[ctx.mode]?.name || 'Lecture'} — ${MODES[ctx.mode]?.brief || ''}
- Student level: ${ctx.level || 'advanced undergraduate'}
- Other agents present: ${ctx.agents.filter((x) => x !== agentId).map((x) => AGENTS[x].name).join(', ') || 'none'}

Rules:
- Write math in LaTeX: inline $...$, display $$...$$. Markdown otherwise.
- Do not repeat what another agent already said; build on it, or disagree explicitly and say why.
- Address the student directly. Be concise unless asked for depth (aim < 350 words).
- Be honest about open problems (e.g. the Riemann Hypothesis is unproven) and about uncertainty.
- When library passages are provided, ground claims in them and cite [S#]; never fabricate citations, page numbers or quotes.`;
}

async function planTurn({ key, history, ctx }) {
  const allowed = ctx.agents;
  const fallback = (MODES[ctx.mode]?.defaultOrder || ['professor']).filter((a) => allowed.includes(a));
  const order = fallback.length ? fallback : allowed.slice(0, 2);
  if (ctx.passages?.length && allowed.includes('librarian') && !order.includes('librarian')) order.unshift('librarian');
  if (!key || DEMO) return order.map((agent) => ({ agent, directive: '' }));
  try {
    const roster = allowed.map((id) => `- ${id}: ${AGENTS[id].role}`).join('\n');
    const out = await claude({
      key, model: MODERATOR_MODEL, maxTokens: 400,
      system: `You are the moderator of a multi-agent math/physics classroom. Decide which agents speak next, in order (1-3 speakers), and give each a one-sentence directive. Mode: ${MODES[ctx.mode]?.name}. ${ctx.passages?.length ? 'Library passages ARE available; include librarian when the question concerns the reading.' : 'No library passages available.'}
Roster:\n${roster}
Reply with ONLY JSON: {"speakers":[{"agent":"<id>","directive":"..."}]}`,
      messages: [{ role: 'user', content: transcriptText(history) || '(empty)' }],
    });
    const json = JSON.parse(out.slice(out.indexOf('{'), out.lastIndexOf('}') + 1));
    const speakers = (json.speakers || []).filter((s) => allowed.includes(s.agent)).slice(0, 3);
    return speakers.length ? speakers : order.map((agent) => ({ agent, directive: '' }));
  } catch {
    return order.map((agent) => ({ agent, directive: '' }));
  }
}

function demoReply(agentId, ctx, lastUser) {
  const a = AGENTS[agentId];
  const q = (lastUser || '').slice(0, 120);
  const lib = ctx.passages?.length ? ` From your library [S1] ("${ctx.passages[0].title}"): “${ctx.passages[0].text.slice(0, 140).trim()}…”` : '';
  const lines = {
    professor: `**Demo lecture** on _${q}_.\n\nRecall the Riemann zeta function, for $\\Re(s)>1$:\n$$\\zeta(s)=\\sum_{n=1}^{\\infty} n^{-s}=\\prod_{p}\\frac{1}{1-p^{-s}}.$$\nIt continues meromorphically to $\\mathbb{C}$ with a simple pole at $s=1$. The Riemann Hypothesis says every non-trivial zero has $\\Re(s)=\\tfrac12$.`,
    socrates: `What happens to $\\sum n^{-s}$ when $\\Re(s)\\le 1$? **Hint 1:** compare with $\\int_1^\\infty x^{-\\sigma}\\,dx$.`,
    referee: `[OK] Euler product valid for $\\Re(s)>1$ (absolute convergence).\n[GAP] Analytic continuation was asserted, not shown — use $\\eta(s)=(1-2^{1-s})\\zeta(s)$ for $\\Re(s)>0$.`,
    computer: '```python\nimport mpmath as mp\nprint([mp.zetazero(k) for k in range(1,4)])\n# 0.5+14.1347j, 0.5+21.0220j, 0.5+25.0109j\n```',
    librarian: ctx.passages?.length ? `The reading addresses this.${lib}` : 'No library passages matched. Load a book or search arXiv in the Library panel.',
    historian: 'Riemann stated the hypothesis in his 1859 paper on the prime-counting function; Hilbert listed it as his 8th problem in 1900.',
  };
  return `${lines[agentId] || `${a.name} here.`}\n\n_(Demo mode — add an API key in Settings for real answers.)_`;
}

async function handleClass(req, res) {
  const body = await readBody(req);
  const key = keyFrom(req);
  const ctx = {
    mode: MODES[body.mode] ? body.mode : 'lecture',
    field: String(body.field || '').slice(0, 200),
    level: String(body.level || '').slice(0, 100),
    agents: (body.agents || Object.keys(AGENTS)).filter((a) => AGENTS[a]),
    passages: (body.passages || []).slice(0, 8).map((p) => ({ title: String(p.title || 'Untitled').slice(0, 200), page: p.page, text: String(p.text || '').slice(0, 2500) })),
  };
  const history = (body.history || []).slice(-40).map((m) => ({ agent: m.agent && AGENTS[m.agent] ? m.agent : null, content: String(m.content || '').slice(0, 12000) }));
  const emit = sse(res);
  if (!key && !DEMO) { emit('error', { message: 'No API key. Add one in Settings, set ANTHROPIC_API_KEY, or run with DEMO=1.' }); return res.end(); }

  const speakers = body.only && AGENTS[body.only] ? [{ agent: body.only, directive: body.directive || '' }] : await planTurn({ key, history, ctx });
  emit('plan', { speakers });
  const lastUser = [...history].reverse().find((m) => !m.agent)?.content;

  for (const sp of speakers) {
    emit('agent_start', { agent: sp.agent, ...AGENTS[sp.agent], directive: sp.directive });
    let text = '';
    try {
      if (!key || DEMO) {
        text = demoReply(sp.agent, ctx, lastUser);
        for (const piece of text.match(/[\s\S]{1,24}/g)) { emit('delta', { agent: sp.agent, text: piece }); await new Promise((r) => setTimeout(r, 8)); }
      } else {
        const lib = passagesText(ctx.passages);
        const user = `Transcript so far:\n\n${transcriptText(history)}\n\n${lib ? `Library passages from the student's books/papers:\n\n${lib}\n\n` : ''}Moderator's directive for you: ${sp.directive || 'Respond in your role to the latest message.'}\n\nNow speak as ${AGENTS[sp.agent].name}.`;
        text = await claude({ key, model: body.model || MODEL, maxTokens: 2048, system: systemFor(sp.agent, ctx), messages: [{ role: 'user', content: user }], onText: (t) => emit('delta', { agent: sp.agent, text: t }) });
      }
    } catch (e) {
      emit('error', { agent: sp.agent, message: e.message });
    }
    history.push({ agent: sp.agent, content: text });
    emit('agent_end', { agent: sp.agent });
  }
  emit('done', {});
  res.end();
}

// ---------- library: arXiv + web articles ----------
function decodeEntities(s) {
  return s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&amp;/g, '&');
}

async function arxivSearch(q, max = 15) {
  const url = `https://export.arxiv.org/api/query?search_query=${encodeURIComponent(q.includes(':') ? q : `all:${q}`)}&start=0&max_results=${max}&sortBy=relevance`;
  const xml = await (await fetch(url, { headers: { 'User-Agent': 'Convergence-Classroom/1.0' } })).text();
  return [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].map(([, e]) => {
    const tag = (t) => decodeEntities((e.match(new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`)) || [])[1] || '').replace(/\s+/g, ' ').trim();
    const idUrl = tag('id');
    return {
      id: idUrl.replace(/^https?:\/\/arxiv\.org\/abs\//, ''),
      title: tag('title'), summary: tag('summary'), published: tag('published').slice(0, 10),
      authors: [...e.matchAll(/<name>([\s\S]*?)<\/name>/g)].map((m) => decodeEntities(m[1].trim())),
      category: (e.match(/<arxiv:primary_category[^>]*term="([^"]+)"/) || [])[1] || '',
    };
  });
}

function htmlToText(html) {
  const title = decodeEntities((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '').trim();
  let body = html.replace(/<(script|style|noscript|svg|nav|footer|header)[\s\S]*?<\/\1>/gi, ' ');
  // keep MathML/annotated TeX where present
  body = body.replace(/<annotation encoding="application\/x-tex">([\s\S]*?)<\/annotation>/gi, ' $$$1$ ');
  body = body.replace(/<math[\s\S]*?<\/math>/gi, ' ');
  body = body.replace(/<(br|\/p|\/div|\/h[1-6]|\/li|\/tr)[^>]*>/gi, '\n').replace(/<[^>]+>/g, ' ');
  body = decodeEntities(body).replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n\n').trim();
  return { title, text: body };
}

function safeUrl(u) {
  const url = new URL(u);
  if (!/^https?:$/.test(url.protocol)) throw new Error('Only http(s) URLs');
  if (/^(localhost|127\.|10\.|192\.168\.|169\.254\.|0\.|\[?::1)/.test(url.hostname) || /^172\.(1[6-9]|2\d|3[01])\./.test(url.hostname)) throw new Error('Private addresses are not allowed');
  return url;
}

async function handleApi(req, res, url) {
  const p = url.pathname;
  if (p === '/api/config') return send(res, 200, { agents: AGENTS, modes: MODES, fields: FIELDS, hasServerKey: !!API_KEY, demo: DEMO, model: MODEL });
  if (p === '/api/class' && req.method === 'POST') return handleClass(req, res);
  if (p === '/api/arxiv/search') return send(res, 200, { results: await arxivSearch(url.searchParams.get('q') || '', Math.min(+url.searchParams.get('max') || 15, 50)) });
  if (p === '/api/arxiv/pdf') {
    const id = (url.searchParams.get('id') || '').replace(/[^\w.\/-]/g, '');
    if (!id) return send(res, 400, { error: 'id required' });
    const r = await fetch(`https://arxiv.org/pdf/${id}`, { headers: { 'User-Agent': 'Convergence-Classroom/1.0' } });
    if (!r.ok) return send(res, r.status, { error: `arXiv returned ${r.status}` });
    return send(res, 200, Buffer.from(await r.arrayBuffer()), 'application/pdf');
  }
  if (p === '/api/fetch') {
    const target = safeUrl(url.searchParams.get('url') || '');
    const r = await fetch(target, { headers: { 'User-Agent': 'Mozilla/5.0 Convergence-Classroom/1.0' }, redirect: 'follow' });
    if (!r.ok) return send(res, r.status, { error: `Source returned ${r.status}` });
    const ct = r.headers.get('content-type') || '';
    const buf = Buffer.from(await r.arrayBuffer());
    if (ct.includes('pdf')) return send(res, 200, buf, 'application/pdf');
    if (ct.includes('html')) { const { title, text } = htmlToText(buf.toString('utf8')); return send(res, 200, { title: title || target.href, text }); }
    return send(res, 200, { title: target.pathname.split('/').pop() || target.href, text: buf.toString('utf8') });
  }
  send(res, 404, { error: 'Not found' });
}

// ---------- static ----------
function serveStatic(req, res, url) {
  let fp = path.normalize(path.join(PUBLIC, decodeURIComponent(url.pathname)));
  if (!fp.startsWith(PUBLIC)) return send(res, 403, 'Forbidden', 'text/plain');
  if (fs.existsSync(fp) && fs.statSync(fp).isDirectory()) fp = path.join(fp, 'index.html');
  if (!fs.existsSync(fp)) fp = path.join(PUBLIC, 'index.html');
  res.writeHead(200, { 'Content-Type': MIME[path.extname(fp)] || 'application/octet-stream' });
  fs.createReadStream(fp).pipe(res);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  try {
    if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
    serveStatic(req, res, url);
  } catch (e) {
    if (!res.headersSent) send(res, 500, { error: e.message });
    else res.end();
  }
});

if (require.main === module) {
  server.listen(PORT, () => console.log(`Convergence classroom → http://localhost:${PORT}  (model ${MODEL}${DEMO ? ', DEMO mode' : ''}${API_KEY ? '' : ', no server key: add one in Settings'})`));
}
module.exports = { server, htmlToText, arxivSearch };
