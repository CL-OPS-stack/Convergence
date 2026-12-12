// Library: stores books/papers in IndexedDB, extracts text (PDF, EPUB, HTML, TeX, MD, TXT),
// chunks them and retrieves relevant passages with BM25.
(function () {
  const DB_NAME = 'convergence-library';
  let dbp = null;

  function db() {
    if (dbp) return dbp;
    dbp = new Promise((resolve, reject) => {
      const r = indexedDB.open(DB_NAME, 1);
      r.onupgradeneeded = () => r.result.createObjectStore('docs', { keyPath: 'id' });
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
    return dbp;
  }
  async function tx(mode, fn) {
    const d = await db();
    return new Promise((resolve, reject) => {
      const t = d.transaction('docs', mode); const store = t.objectStore('docs');
      const out = fn(store);
      t.oncomplete = () => resolve(out && 'result' in out ? out.result : out);
      t.onerror = () => reject(t.error);
    });
  }

  const Library = {
    docs: [],
    index: null,
    async load() {
      this.docs = (await tx('readonly', (s) => s.getAll())) || [];
      this.docs.sort((a, b) => b.added - a.added);
      this.buildIndex();
      return this.docs;
    },
    async add(doc) {
      doc.id = doc.id || `d${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
      doc.added = Date.now();
      doc.enabled = true;
      await tx('readwrite', (s) => s.put(doc));
      return this.load();
    },
    async update(doc) { await tx('readwrite', (s) => s.put(doc)); return this.load(); },
    async remove(id) { await tx('readwrite', (s) => s.delete(id)); return this.load(); },
    get(id) { return this.docs.find((d) => d.id === id); },

    // ---------- extraction ----------
    async fromFile(file, onProgress) {
      const ext = file.name.split('.').pop().toLowerCase();
      const title = file.name.replace(/\.[^.]+$/, '');
      if (ext === 'pdf') return this.fromPdf(await file.arrayBuffer(), title, 'upload', onProgress);
      if (ext === 'epub') return this.fromEpub(await file.arrayBuffer(), title, onProgress);
      const text = await file.text();
      if (ext === 'html' || ext === 'htm') return this.fromHtml(text, title, 'upload');
      return { title, source: 'upload', pages: paginate(text) };
    },

    async fromPdf(buf, title, source, onProgress) {
      const pdfjs = await loadPdfJs();
      const pdf = await pdfjs.getDocument({ data: new Uint8Array(buf) }).promise;
      const meta = await pdf.getMetadata().catch(() => null);
      const pages = [];
      for (let i = 1; i <= pdf.numPages; i++) {
        const page = await pdf.getPage(i);
        const tc = await page.getTextContent();
        let text = ''; let lastY = null;
        for (const it of tc.items) {
          const y = it.transform ? it.transform[5] : null;
          if (lastY !== null && y !== null && Math.abs(y - lastY) > 2 && !text.endsWith('\n')) text += '\n';
          text += it.str + (it.hasEOL && !it.str.endsWith('\n') ? '\n' : '');
          lastY = y;
        }
        pages.push({ n: i, text: text.replace(/[ \t]+/g, ' ').replace(/-\n(\w)/g, '$1').replace(/\n{2,}/g, '\n').trim() });
        onProgress && onProgress(`Reading page ${i}/${pdf.numPages}`);
      }
      const metaTitle = meta && meta.info && meta.info.Title;
      return { title: metaTitle && metaTitle.length > 3 ? metaTitle : title, source, pages };
    },

    async fromEpub(buf, title, onProgress) {
      if (!window.JSZip) throw new Error('EPUB reader not loaded');
      const zip = await window.JSZip.loadAsync(buf);
      const container = await zip.file('META-INF/container.xml').async('string');
      const opfPath = container.match(/full-path="([^"]+)"/)[1];
      const base = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/') + 1) : '';
      const opf = await zip.file(opfPath).async('string');
      const bookTitle = (opf.match(/<dc:title[^>]*>([^<]+)<\/dc:title>/) || [])[1] || title;
      const manifest = {};
      for (const m of opf.matchAll(/<item\b[^>]*>/g)) {
        const id = (m[0].match(/\bid="([^"]+)"/) || [])[1]; const href = (m[0].match(/\bhref="([^"]+)"/) || [])[1];
        if (id && href) manifest[id] = decodeURIComponent(href);
      }
      const spine = [...opf.matchAll(/<itemref\b[^>]*idref="([^"]+)"/g)].map((m) => manifest[m[1]]).filter(Boolean);
      const pages = []; let n = 0;
      for (const href of spine) {
        const f = zip.file(base + href); if (!f) continue;
        const html = await f.async('string');
        const { text } = htmlToText(html);
        for (const chunk of paginate(text)) pages.push({ n: ++n, text: chunk.text });
        onProgress && onProgress(`Reading chapter ${pages.length}`);
      }
      return { title: bookTitle.trim(), source: 'epub', pages };
    },

    fromHtml(html, title, source) {
      const r = htmlToText(html);
      return { title: r.title || title, source, pages: paginate(r.text) };
    },

    // ---------- retrieval ----------
    buildIndex() {
      const chunks = [];
      for (const d of this.docs) {
        if (d.enabled === false) continue;
        for (const p of d.pages) {
          const t = p.text; const size = 1100; const step = 850;
          for (let i = 0; i < Math.max(t.length, 1); i += step) {
            const text = t.slice(i, i + size);
            if (text.trim().length < 40) continue;
            chunks.push({ docId: d.id, title: d.title, page: p.n, text, toks: tokenize(text) });
            if (i + size >= t.length) break;
          }
        }
      }
      const df = new Map(); let total = 0;
      for (const c of chunks) { total += c.toks.length; c.tf = new Map(); for (const w of c.toks) c.tf.set(w, (c.tf.get(w) || 0) + 1); for (const w of c.tf.keys()) df.set(w, (df.get(w) || 0) + 1); }
      this.index = { chunks, df, avg: chunks.length ? total / chunks.length : 1 };
    },

    // Your own highlights/notes (e.g. imported from Lumen) near the retrieved pages.
    notesFor(passages, max = 12) {
      const out = []; const seen = new Set();
      for (const p of passages) {
        const d = this.get(p.docId);
        for (const n of d?.notes || []) {
          if (out.length >= max) return out;
          const key = `${p.docId}|${n.page}|${n.note}|${n.text}`;
          if (seen.has(key)) continue;
          if (n.page == null || Math.abs(n.page - p.page) <= 3) seen.add(key), out.push({ title: d.title, page: n.page, text: n.text, note: n.note, tags: n.tags });
        }
      }
      return out;
    },

    // Printed page numbers often differ from PDF page numbers (front matter, roman numerals).
    // Estimate the shift from page numbers printed in headers/footers; 0 when unsure.
    pageOffset(doc) {
      if (doc._offset !== undefined) return doc._offset;
      const counts = new Map(); let seen = 0;
      for (const p of doc.pages) {
        const lines = p.text.split('\n').map((x) => x.trim()).filter(Boolean);
        for (const l of [lines[0], lines[lines.length - 1]]) {
          const m = l && (l.match(/^(\d{1,4})$/) || l.match(/^(\d{1,4})\s+[A-Z]/) || l.match(/[a-z]\s+(\d{1,4})$/));
          if (!m) continue;
          const off = p.n - Number(m[1]);
          if (off < 0 || off > 80) continue;
          counts.set(off, (counts.get(off) || 0) + 1); seen++;
        }
      }
      let best = 0, bestN = 0;
      counts.forEach((n, off) => { if (n > bestN) { best = off; bestN = n; } });
      doc._offset = bestN >= Math.max(3, doc.pages.length * 0.1) ? best : 0;
      return doc._offset;
    },

    // "pages 3-7", "p. 12", "page 40 to 42" → those pages, from the book named in the question
    // (or the one open in the Reader, or the only enabled book).
    pagesFor(question, readerDocId) {
      const m = question.match(/\b(?:pages?|pp?\.?)\s*(\d{1,4})(?:\s*(?:-|–|—|to|through)\s*(\d{1,4}))?/i);
      if (!m) return null;
      const from = Number(m[1]), to = Math.max(from, Number(m[2] || m[1]));
      const enabled = this.docs.filter((d) => d.enabled !== false);
      const q = new Set(tokenize(question));
      let doc = null, best = 0;
      for (const d of enabled) {
        const t = tokenize(d.title); const hit = t.filter((w) => q.has(w)).length / Math.max(1, t.length);
        if (hit > best) { best = hit; doc = d; }
      }
      if (best < 0.5) doc = enabled.find((d) => d.id === readerDocId) || (enabled.length === 1 ? enabled[0] : null);
      if (!doc) return null;
      const off = this.pageOffset(doc);
      const out = [];
      for (let printed = from; printed <= to && out.length < 8; printed++) {
        const pg = doc.pages.find((p) => p.n === printed + off);
        if (pg) out.push({ title: off ? `${doc.title} (printed p.${printed})` : doc.title, page: pg.n, text: pg.text.slice(0, 2500), docId: doc.id, requested: true });
      }
      return out.length ? { doc, from, to, offset: off, passages: out, truncated: to - from + 1 > out.length } : null;
    },

    search(query, k = 5, onlyDocId = null) {
      if (!this.index || !this.index.chunks.length || !query) return [];
      const { chunks, df, avg } = this.index; const N = chunks.length; const qt = [...new Set(tokenize(query))];
      const k1 = 1.4; const b = 0.75;
      const scored = [];
      for (const c of chunks) {
        if (onlyDocId && c.docId !== onlyDocId) continue;
        let s = 0;
        for (const w of qt) {
          const f = c.tf.get(w); if (!f) continue;
          const idf = Math.log(1 + (N - df.get(w) + 0.5) / (df.get(w) + 0.5));
          s += idf * (f * (k1 + 1)) / (f + k1 * (1 - b + b * c.toks.length / avg));
        }
        if (s > 0) scored.push({ s, c });
      }
      scored.sort((a, b2) => b2.s - a.s);
      const seen = new Set(); const out = [];
      for (const { c } of scored) {
        const key = `${c.docId}:${c.page}`; if (seen.has(key)) continue; seen.add(key);
        out.push({ title: c.title, page: c.page, text: c.text, docId: c.docId });
        if (out.length >= k) break;
      }
      return out;
    },
  };

  let pdfjsPromise = null;
  function loadPdfJs() {
    // bundled locally (public/vendor/pdfjs) so PDFs open offline
    if (!pdfjsPromise) {
      pdfjsPromise = import(new URL('vendor/pdfjs/pdf.min.mjs', document.baseURI).href).then((m) => {
        m.GlobalWorkerOptions.workerSrc = new URL('vendor/pdfjs/worker-boot.mjs', document.baseURI).href;
        return m;
      }).catch((e) => { pdfjsPromise = null; throw new Error('PDF reader failed to load: ' + e.message); });
    }
    return pdfjsPromise;
  }

  const STOP = new Set('the a an of and or to in is are be for on with as by that this it we let then if from at which can not its our us any all such there their these those has have was were will also into than so thus hence where when'.split(' '));
  function tokenize(s) {
    return (s.toLowerCase().normalize('NFKD').match(/\\?[a-z][a-z0-9]+|\d+/g) || [])
      .map((w) => w.replace(/^\\/, '')).filter((w) => w.length > 1 && !STOP.has(w))
      .map((w) => w.replace(/(ies)$/, 'y').replace(/([^s])s$/, '$1'));
  }

  function paginate(text, size = 3500) {
    const pages = []; const paras = text.split(/\n\s*\n/); let cur = '';
    for (const p of paras) {
      if ((cur + p).length > size && cur) { pages.push(cur.trim()); cur = ''; }
      cur += p + '\n\n';
      while (cur.length > size * 1.6) { pages.push(cur.slice(0, size)); cur = cur.slice(size); }
    }
    if (cur.trim()) pages.push(cur.trim());
    return pages.map((t, i) => ({ n: i + 1, text: t }));
  }

  function htmlToText(html) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    doc.querySelectorAll('script,style,noscript,nav,footer').forEach((e) => e.remove());
    doc.querySelectorAll('annotation[encoding="application/x-tex"]').forEach((a) => {
      const math = a.closest('math'); const tex = a.textContent.trim();
      if (math) math.replaceWith(doc.createTextNode(math.getAttribute('display') === 'block' ? ` $$${tex}$$ ` : ` $${tex}$ `));
    });
    doc.querySelectorAll('p,div,h1,h2,h3,h4,h5,h6,li,tr,br,section').forEach((e) => e.append(doc.createTextNode('\n')));
    const text = (doc.body ? doc.body.textContent : '').replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n\n').trim();
    return { title: (doc.title || '').trim(), text };
  }

  window.Library = Library;
})();
