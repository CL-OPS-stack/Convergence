// arXiv search/download and generic article fetching (online features).
const UA = { 'User-Agent': 'Convergence-Classroom/1.0' };

function decodeEntities(s) {
  return s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&amp;/g, '&');
}

async function arxivSearch(q, max = 15) {
  const url = `https://export.arxiv.org/api/query?search_query=${encodeURIComponent(q.includes(':') ? q : `all:${q}`)}&start=0&max_results=${max}&sortBy=relevance`;
  const xml = await (await fetch(url, { headers: UA, signal: AbortSignal.timeout(20000) })).text();
  return [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].map(([, e]) => {
    const tag = (t) => decodeEntities((e.match(new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`)) || [])[1] || '').replace(/\s+/g, ' ').trim();
    return {
      id: tag('id').replace(/^https?:\/\/arxiv\.org\/abs\//, ''),
      title: tag('title'), summary: tag('summary'), published: tag('published').slice(0, 10),
      authors: [...e.matchAll(/<name>([\s\S]*?)<\/name>/g)].map((m) => decodeEntities(m[1].trim())),
      category: (e.match(/<arxiv:primary_category[^>]*term="([^"]+)"/) || [])[1] || '',
    };
  });
}

async function arxivPdf(id) {
  const clean = String(id).replace(/[^\w.\/-]/g, '');
  const r = await fetch(`https://arxiv.org/pdf/${clean}`, { headers: UA, signal: AbortSignal.timeout(60000) });
  if (!r.ok) throw Object.assign(new Error(`arXiv returned ${r.status}`), { status: r.status });
  return Buffer.from(await r.arrayBuffer());
}

function htmlToText(html) {
  const title = decodeEntities((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '').trim();
  let body = html.replace(/<(script|style|noscript|svg|nav|footer|header)[\s\S]*?<\/\1>/gi, ' ');
  body = body.replace(/<annotation encoding="application\/x-tex">([\s\S]*?)<\/annotation>/gi, ' $$$1$ ');
  body = body.replace(/<math[\s\S]*?<\/math>/gi, ' ');
  body = body.replace(/<(br|\/p|\/div|\/h[1-6]|\/li|\/tr)[^>]*>/gi, '\n').replace(/<[^>]+>/g, ' ');
  body = decodeEntities(body).replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n\n').trim();
  return { title, text: body };
}

function safeUrl(u) {
  const url = new URL(u);
  if (!/^https?:$/.test(url.protocol)) throw new Error('Only http(s) URLs');
  const h = url.hostname;
  if (/^(localhost|127\.|10\.|192\.168\.|169\.254\.|0\.|\[?::1|\[?f[cd])/i.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h)) throw new Error('Private addresses are not allowed');
  return url;
}

async function fetchArticle(u) {
  const target = safeUrl(u);
  const r = await fetch(target, { headers: { 'User-Agent': 'Mozilla/5.0 Convergence-Classroom/1.0' }, redirect: 'follow', signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw Object.assign(new Error(`Source returned ${r.status}`), { status: r.status });
  const ct = r.headers.get('content-type') || '';
  const buf = Buffer.from(await r.arrayBuffer());
  if (ct.includes('pdf')) return { pdf: buf };
  if (ct.includes('html')) { const { title, text } = htmlToText(buf.toString('utf8')); return { title: title || target.href, text }; }
  return { title: target.pathname.split('/').pop() || target.href, text: buf.toString('utf8') };
}

module.exports = { arxivSearch, arxivPdf, fetchArticle, htmlToText, safeUrl };
