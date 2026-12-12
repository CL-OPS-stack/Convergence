// End-to-end smoke tests (no network, no API key needed).
//   npm test                                   uses test/fixtures as the Lumen archive
//   LUMEN_DIR=/path/to/clone npm test          also checks against your real archive
const assert = require('assert');
const http = require('http');
const path = require('path');

// --- fake OpenAI-compatible local model (stands in for Ollama) ---
let lastPromptChars = 0;
const fakeLLM = http.createServer((req, res) => {
  if (req.url.endsWith('/models')) return res.end(JSON.stringify({ data: [{ id: 'fake-math:1b' }] }));
  if (req.url.endsWith('/props')) return res.end(JSON.stringify({ default_generation_settings: { n_ctx: 4096 } }));
  let body = ''; req.on('data', (c) => body += c); req.on('end', () => {
    const j = JSON.parse(body);
    const chars = j.messages.map((m) => m.content).join('').length; lastPromptChars = chars;
    const tokens = Math.ceil(chars / 3.2) + (j.max_tokens || 0);
    if (tokens > 4096) { res.statusCode = 400; return res.end(JSON.stringify({ error: { code: 400, message: `request (${tokens} tokens) exceeds the available context size (4096 tokens)`, type: 'exceed_context_size_error', n_prompt_tokens: tokens, n_ctx: 4096 } })); }
    if (!j.stream) { res.setHeader('content-type', 'application/json'); return res.end(JSON.stringify({ choices: [{ message: { content: '<think>hmm</think>{"speakers":[{"agent":"professor","directive":"teach"},{"agent":"classmate","directive":"ask"}]}' } }] })); }
    res.setHeader('content-type', 'text/event-stream');
    for (const t of ['<think>secret</think>', 'Local ', 'answer: $\\zeta(2)=\\pi^2/6$']) res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: t } }] })}\n\n`);
    res.end('data: [DONE]\n\n');
  });
});

fakeLLM.listen(0, async () => {
  process.env.LOCAL_LLM_URL = `http://127.0.0.1:${fakeLLM.address().port}/v1`;
  process.env.LUMEN_DIR = process.env.LUMEN_DIR || path.join(__dirname, 'fixtures/lumen');
  delete process.env.DEMO; delete process.env.ANTHROPIC_API_KEY;
  const { server } = require('../server');
  const lumen = require('../server/sources/lumen');
  const OfflineTutor = require('../public/js/offline-tutor');

  server.listen(0, async () => {
    const base = `http://127.0.0.1:${server.address().port}`;
    const ok = (m) => console.log('  ✓', m);
    const classTurn = async (extra) => {
      const r = await fetch(`${base}/api/class`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({
        history: [{ content: 'What does the Riemann Hypothesis say about zeros?' }], mode: 'seminar',
        agents: ['professor', 'referee', 'librarian', 'classmate'],
        passages: [{ title: 'Prime numbers and the Riemann hypothesis', page: 7, text: 'Definition 1. The Riemann zeta function is defined for Re(s) > 1. The Riemann Hypothesis states that the nontrivial zeros of the zeta function lie on the critical line Re(s) = 1/2. This is equivalent to a sharp bound on the error term of the prime counting function.' }],
        notes: [{ title: 'Prime numbers and the Riemann hypothesis', page: 7, note: 'connect to Eucharistic convergence essay', tags: ['rh'] }],
        ...extra }) });
      const text = await r.text();
      return { text, events: [...text.matchAll(/^event: (\w+)/gm)].map((m) => m[1]) };
    };
    try {
      console.log('Convergence smoke tests');
      const cfg = await (await fetch(`${base}/api/config`)).json();
      assert(cfg.agents.classmate && cfg.modes.reading && cfg.fields.Mathematics);
      ok('config: 7 agents incl. AI classmate, modes, fields');

      for (const f of ['/', '/sw.js', '/manifest.webmanifest', '/vendor/katex/katex.min.js', '/vendor/pdfjs/pdf.worker.min.mjs', '/js/offline-tutor.js']) {
        const r = await fetch(base + f); assert(r.ok, f);
        if (f.endsWith('.mjs')) assert((r.headers.get('content-type') || '').includes('javascript'), 'mjs mime');
      }
      ok('app shell + bundled offline libraries served (no CDN)');

      // offline librarian (no AI)
      let t = await classTurn({ provider: 'offline' });
      assert(t.text.includes('Offline mode') && t.text.includes('critical line') && t.text.includes('[S1]'), 'offline answer');
      assert(t.events.filter((e) => e === 'agent_start').length === 1);
      ok('offline librarian answers from the library with citations + your notes');

      // auto with no key and local model → local
      t = await classTurn({ provider: 'auto' });
      assert(t.text.includes('"id":"local"'), 'auto picks local');
      assert(t.text.includes('Local ') && !t.text.includes('secret'), 'think blocks hidden');
      assert(t.events.filter((e) => e === 'agent_start').length === 2, 'moderator picked 2 speakers');
      ok('auto → local OpenAI-compatible model (Ollama-style), moderator picks speakers, <think> hidden');

      // big page request into a 4096-token local model → trimmed to fit, no error
      const bigPages = Array.from({ length: 6 }, (_, i) => ({ title: 'Book of Proof', page: 15 + i, text: 'A set is a collection of things. '.repeat(80), requested: true }));
      t = await classTurn({ provider: 'local', passages: bigPages, agents: ['socrates'], only: 'socrates' });
      assert(!t.text.includes('exceeds') && t.text.includes('Local '), 'fits local context: ' + t.text.slice(-300));
      ok(`6 full pages fit a 4096-token local model (prompt trimmed to ${lastPromptChars} chars)`);

      // anthropic requested without key → offline fallback
      t = await classTurn({ provider: 'anthropic' });
      assert(t.text.includes('"id":"offline"'));
      ok('Claude requested without key → graceful offline fallback');

      // Lumen: folder rule
      assert(lumen.folderAllowed('books/Mathematics/x.pdf'));
      assert(lumen.folderAllowed('vault/Applied MATHEMATICS notes/a/x.md'));
      assert(!lumen.folderAllowed('vault/For Inventions/agents producing hypothesis in mathematics.md'), 'filename alone never qualifies');
      assert(!lumen.folderAllowed('books/Philosophy/x.pdf'));
      ok('folder rule: only folders whose NAME contains "mathematics"');

      const list = await (await fetch(`${base}/api/lumen/list`)).json();
      assert(list.available && list.items.length > 0, 'lumen items');
      assert(list.items.every((i) => lumen.folderAllowed(i.path)), 'all items in math folders');
      ok(`lumen list: ${list.items.length} item(s): ${list.items.map((i) => i.title).join(' | ')}`);

      const first = list.items[0];
      const f = await fetch(`${base}/api/lumen/file?path=${encodeURIComponent(first.path)}`);
      assert(f.ok && (await f.arrayBuffer()).byteLength === first.size);
      for (const bad of ['books/Philosophy/anything.pdf', '../server/index.js', 'books/Mathematics/../../README.md', '/etc/passwd']) {
        const r = await fetch(`${base}/api/lumen/file?path=${encodeURIComponent(bad)}`);
        assert([403, 404, 415].includes(r.status) && r.status !== 200, `blocked ${bad} (${r.status})`);
      }
      ok('lumen file download works; non-math folders & path traversal blocked');

      assert(OfflineTutor.answer({ question: 'x', passages: [] }).includes('Nothing in your enabled books'));
      ok('offline tutor handles empty library');

      const bad = await fetch(`${base}/api/fetch?url=${encodeURIComponent('http://127.0.0.1/')}`);
      assert(bad.status >= 400);
      ok('article fetcher blocks private addresses');
      console.log('All passed.');
    } catch (e) {
      console.error('  ✗', e.message); process.exitCode = 1;
    } finally { server.close(); fakeLLM.close(); }
  });
});
