#!/usr/bin/env node
// Convergence: multi-agent classroom for mathematics & theoretical physics.
// Zero dependencies (Node 18+). Works online (Claude), with a local model (Ollama etc.), or fully offline.
const http = require('http');
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const cfg = require('./config');
const { AGENTS, MODES, FIELDS } = require('./agents');
const providers = require('./providers');
const { runClass } = require('./orchestrator');
const web = require('./sources/web');
const lumen = require('./sources/lumen');

const MAX_BODY = 25 * 1024 * 1024;
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2',
  '.pdf': 'application/pdf', '.epub': 'application/epub+zip', '.md': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8', '.tex': 'text/plain; charset=utf-8', '.htm': 'text/html; charset=utf-8',
};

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

const keyFrom = (req) => req.headers['x-api-key'] || cfg.ANTHROPIC_API_KEY;
let syncing = null;

const routes = {
  'GET /api/config': async (req, res) => send(res, 200, {
    agents: AGENTS, modes: MODES, fields: FIELDS, model: cfg.MODEL,
    status: await providers.status(keyFrom(req)),
    lumen: { word: cfg.LUMEN_FOLDER_WORD, available: fs.existsSync(cfg.LUMEN_DIR) },
  }),
  'GET /api/status': async (req, res) => send(res, 200, await providers.status(keyFrom(req))),

  'POST /api/class': async (req, res) => {
    const body = await readBody(req);
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    const ac = new AbortController();
    res.on('close', () => ac.abort());
    const emit = (event, data) => { if (!res.writableEnded) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); };
    await runClass(body, keyFrom(req), emit, ac.signal);
    res.end();
  },

  'GET /api/arxiv/search': async (req, res, url) => send(res, 200, { results: await web.arxivSearch(url.searchParams.get('q') || '', Math.min(+url.searchParams.get('max') || 15, 50)) }),
  'GET /api/arxiv/pdf': async (req, res, url) => send(res, 200, await web.arxivPdf(url.searchParams.get('id')), 'application/pdf'),
  'GET /api/fetch': async (req, res, url) => {
    const out = await web.fetchArticle(url.searchParams.get('url') || '');
    return out.pdf ? send(res, 200, out.pdf, 'application/pdf') : send(res, 200, out);
  },

  'GET /api/lumen/list': async (req, res) => send(res, 200, lumen.list()),
  'GET /api/lumen/file': async (req, res, url) => {
    const abs = lumen.resolveFile(url.searchParams.get('path'));
    res.writeHead(200, { 'Content-Type': MIME[path.extname(abs).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'private, max-age=3600' });
    fs.createReadStream(abs).pipe(res);
  },
  'POST /api/lumen/sync': async (req, res) => {
    if (syncing) return send(res, 409, { error: 'Sync already running' });
    syncing = new Promise((resolve) => execFile(process.execPath, [path.join(cfg.ROOT, 'scripts/sync-lumen.js')], { timeout: 15 * 60 * 1000, env: process.env }, (err, stdout, stderr) => resolve({ ok: !err, log: `${stdout}${stderr}`.slice(-4000) })));
    const result = await syncing; syncing = null;
    send(res, result.ok ? 200 : 500, result);
  },
};

function serveStatic(req, res, url) {
  let fp = path.normalize(path.join(cfg.PUBLIC, decodeURIComponent(url.pathname)));
  if (!fp.startsWith(cfg.PUBLIC)) return send(res, 403, 'Forbidden', 'text/plain');
  if (fs.existsSync(fp) && fs.statSync(fp).isDirectory()) fp = path.join(fp, 'index.html');
  if (!fs.existsSync(fp)) fp = path.join(cfg.PUBLIC, 'index.html');
  const ext = path.extname(fp);
  const cache = /\/vendor\//.test(fp) ? 'public, max-age=604800' : 'no-cache';
  res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': cache });
  fs.createReadStream(fp).pipe(res);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  try {
    if (url.pathname.startsWith('/api/')) {
      const handler = routes[`${req.method} ${url.pathname}`];
      return handler ? await handler(req, res, url) : send(res, 404, { error: 'Not found' });
    }
    serveStatic(req, res, url);
  } catch (e) {
    if (!res.headersSent) send(res, e.status || 500, { error: e.message });
    else res.end();
  }
});

if (require.main === module) {
  server.listen(cfg.PORT, async () => {
    const s = await providers.status(cfg.ANTHROPIC_API_KEY);
    console.log(`\n  Convergence classroom → http://localhost:${cfg.PORT}`);
    console.log(`  Claude: ${s.hasKey ? (s.online ? 'ready' : 'key set, offline') : 'no server key (users can add one in Settings)'}`);
    console.log(`  Local model: ${s.local ? `${cfg.LOCAL_LLM_MODEL} @ ${cfg.LOCAL_LLM_URL}` : 'not running (optional: ollama serve)'}`);
    console.log(`  Lumen archive: ${fs.existsSync(cfg.LUMEN_DIR) ? cfg.LUMEN_DIR : 'not synced (npm run sync:lumen)'}${cfg.DEMO ? '\n  DEMO mode' : ''}\n`);
  });
}

module.exports = { server };
