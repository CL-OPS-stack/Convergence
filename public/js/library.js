// Library: stores books/papers in IndexedDB, extracts text (PDF, EPUB, HTML, TeX, MD, TXT),
// chunks them and retrieves relevant passages with BM25.
(function () {
  const DB_NAME = 'convergence-library';
  let dbp = null;

  const clone = (o) => JSON.parse(JSON.stringify(o));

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
    async update(doc) { await tx('readwrite', (s) => s.put(clone(doc))); return this.load(); },

    // ---------- focus pages: the class reads only this part of a book (PDF page numbers) ----------
    async setFocus(id, from, to) {
      const d = this.get(id); if (!d) return;
      d.focus = { from: Math.min(from, to), to: Math.max(from, to) };
      return this.update(d);
    },
    async clearFocus(id) { const d = this.get(id); if (!d) return; delete d.focus; return this.update(d); },
    printed(doc, n) { const off = this.pageOffset(doc); return off ? n - off : n; },
    focusLabel(doc) {
      if (!doc || !doc.focus) return '';
      const off = this.pageOffset(doc);
      const a = doc.focus.from - off, b = doc.focus.to - off;
      return off ? `printed p.${a}–${b} (PDF ${doc.focus.from}–${doc.focus.to})` : `p.${a}–${b}`;
    },
    // Pages of a small focus go to the class whole; a large focus is searched instead.
    focusPassages(max = 8) {
      const out = [];
      for (const d of this.docs) {
        if (d.enabled === false || !d.focus || d.focus.to - d.focus.from + 1 > max) continue;
        for (const pg of d.pages) {
          if (pg.n < d.focus.from || pg.n > d.focus.to || out.length >= max) continue;
          out.push({ title: `${d.title} (focus, ${this.pageOffset(d) ? 'printed ' : ''}p.${this.printed(d, pg.n)})`, page: pg.n, text: pg.text.slice(0, 2500), docId: d.id, requested: true });
        }
      }
      return out;
    },
    // The chapter around a page: from its "Chapter N" heading to the page before the next one.
    chapterRange(doc, n) {
      const head = /^\s*chapter\s+(\d{1,3}|[ivxlc]+)\b/i;
      const opens = (p) => p.text.split('\n').slice(0, 3).some((l) => head.test(l)) && (p.text.match(/chapter\s+\d/gi) || []).length < 4;
      const idx = doc.pages.findIndex((p) => p.n === n);
      if (idx < 0) return null;
      let a = idx; while (a > 0 && !opens(doc.pages[a])) a--;
      if (!opens(doc.pages[a])) return null;
      let b = idx + 1; while (b < doc.pages.length && !opens(doc.pages[b])) b++;
      return { from: doc.pages[a].n, to: doc.pages[b - 1].n };
    },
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
        pages.push({ n: i, text: await pageText(page, tc) });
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
      const doc = this.pickDoc(question, readerDocId);
      if (!doc) return null;
      const off = this.pageOffset(doc);
      const out = [];
      for (let printed = from; printed <= to && out.length < 8; printed++) {
        const pg = doc.pages.find((p) => p.n === printed + off);
        if (pg) out.push({ title: off ? `${doc.title} (printed p.${printed})` : doc.title, page: pg.n, text: pg.text.slice(0, 2500), docId: doc.id, requested: true });
      }
      return out.length ? { doc, from, to, offset: off, passages: out, truncated: to - from + 1 > out.length } : null;
    },

    // "chapter 1" → the first pages of that chapter (found by its heading on the page).
    chapterFor(question, readerDocId) {
      const m = question.match(/\bchapter\s+(\d{1,3}|[ivxlc]+)\b/i);
      if (!m) return null;
      const doc = this.pickDoc(question, readerDocId);
      if (!doc) return null;
      const num = m[1];
      const head = new RegExp(`^\\s*chapter\\s+${num}\\b`, 'i');
      const next = /^\s*chapter\s+(\d{1,3}|[ivxlc]+)\b/i;
      // a chapter's opening page: heading on one of its first lines, and not a contents page
      const isOpening = (p) => p.text.split('\n').slice(0, 3).some((l) => head.test(l)) && (p.text.match(/chapter\s+\d/gi) || []).length < 4;
      const start = doc.pages.findIndex(isOpening);
      if (start < 0) return null;
      const out = [];
      const off = this.pageOffset(doc);
      for (let i = start; i < doc.pages.length && out.length < 8; i++) {
        const pg = doc.pages[i];
        if (i > start && pg.text.split('\n').slice(0, 3).some((l) => next.test(l))) break;
        out.push({ title: `${doc.title}, Chapter ${num}${off ? ` (printed p.${pg.n - off})` : ''}`, page: pg.n, text: pg.text.slice(0, 2500), docId: doc.id, requested: true });
      }
      return out.length ? { doc, passages: out } : null;
    },

    pickDoc(question, readerDocId) {
      const enabled = this.docs.filter((d) => d.enabled !== false);
      const q = new Set(tokenize(question));
      let doc = null, best = 0;
      for (const d of enabled) {
        const t = tokenize(d.title); const hit = t.filter((w) => q.has(w)).length / Math.max(1, t.length);
        if (hit > best) { best = hit; doc = d; }
      }
      if (best < 0.5) doc = enabled.find((d) => d.id === readerDocId) || (enabled.length === 1 ? enabled[0] : null);
      return doc;
    },

    search(query, k = 5, onlyDocId = null) {
      if (!this.index || !this.index.chunks.length || !query) return [];
      const { chunks, df, avg } = this.index; const N = chunks.length; const qt = [...new Set(tokenize(query))];
      const k1 = 1.4; const b = 0.75;
      const scored = [];
      const focus = new Map(this.docs.filter((d) => d.focus).map((d) => [d.id, d.focus]));
      for (const c of chunks) {
        if (onlyDocId && c.docId !== onlyDocId) continue;
        const f = !onlyDocId && focus.get(c.docId);
        if (f && (c.page < f.from || c.page > f.to)) continue;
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

  // ---------- PDF text with readable mathematics ----------
  const DOUBLE_STRUCK = { C: 'ℂ', H: 'ℍ', N: 'ℕ', P: 'ℙ', Q: 'ℚ', R: 'ℝ', Z: 'ℤ' };
  // Letters set in special math fonts lose their meaning as plain text (ℝ becomes R): restore them.
  function mapMathFont(str, fontName) {
    if (!fontName) return str;
    if (/blackboard|msbm|bbold|doublestruck|dsrom|bbm|dsfont/i.test(fontName)) {
      return str.replace(/[A-Z]/g, (c) => DOUBLE_STRUCK[c] || String.fromCodePoint(0x1D538 + c.charCodeAt(0) - 65));
    }
    if (/fraktur|eufm/i.test(fontName)) {
      const F = { C: 'ℭ', H: 'ℌ', I: 'ℑ', R: 'ℜ', Z: 'ℨ' };
      return str.replace(/[A-Z]/g, (c) => F[c] || String.fromCodePoint(0x1D504 + c.charCodeAt(0) - 65));
    }
    return str;
  }

  // Rebuild lines from glyph positions. Big delimiters ({ } [ ] ( ) ∑ ∫) sit above or below the
  // baseline; grouping by a tolerance relative to the font size keeps "ℕ = {1, 2, 3, …}" on one line.
  const SUP = { 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹', '+': '⁺', '-': '⁻', '−': '⁻', '=': '⁼', '(': '⁽', ')': '⁾', n: 'ⁿ', i: 'ⁱ', k: 'ᵏ', m: 'ᵐ', x: 'ˣ', y: 'ʸ', a: 'ᵃ', b: 'ᵇ', c: 'ᶜ', d: 'ᵈ', e: 'ᵉ', j: 'ʲ', t: 'ᵗ', p: 'ᵖ', s: 'ˢ', r: 'ʳ', '*': '*', "'": '′' };
  const SUB = { 0: '₀', 1: '₁', 2: '₂', 3: '₃', 4: '₄', 5: '₅', 6: '₆', 7: '₇', 8: '₈', 9: '₉', '+': '₊', '-': '₋', '−': '₋', '=': '₌', '(': '₍', ')': '₎', a: 'ₐ', e: 'ₑ', o: 'ₒ', x: 'ₓ', h: 'ₕ', i: 'ᵢ', j: 'ⱼ', k: 'ₖ', l: 'ₗ', m: 'ₘ', n: 'ₙ', p: 'ₚ', r: 'ᵣ', s: 'ₛ', t: 'ₜ', u: 'ᵤ', v: 'ᵥ' };
  // Raised or lowered small text becomes ² / ₙ when Unicode has the characters, else ^(…) / _(…).
  function script(str, table, mark) {
    const t = str.replace(/\s+/g, '');
    if (!t) return str;
    return [...t].every((c) => table[c]) ? [...t].map((c) => table[c]).join('') : `${mark}(${t})`;
  }
  // TeX symbol/extension fonts often carry no Unicode map: their radical sign arrives as 'p'…'t'.
  const isMathSymbolFont = (name) => /cmex|cmsy|msam|extension|math-?ext|mathsymbols|math-symbols|stixsize|euex/i.test(name || '');

  async function pageText(page, tc) {
    const fonts = {};
    try {
      await page.getOperatorList(); // loads the fonts so their real names are known
      for (const id of new Set(tc.items.map((it) => it.fontName))) {
        try { const f = page.commonObjs.get(id); fonts[id] = (f && (f.name || f.loadedName)) || ''; } catch (e) { fonts[id] = ''; }
      }
    } catch (e) { /* names unavailable: plain text still works */ }
    const lines = []; let cur = null; let lastY = null;
    const flush = () => {
      if (!cur) return;
      if (lastY !== null && Math.abs(lastY - cur.y) > 1.7 * cur.h) lines.push('');
      lines.push(cur.text.replace(/\s+/g, ' ').trim()); lastY = cur.y; cur = null;
    };
    for (const it of tc.items) {
      if (!it.str) continue;
      const x = it.transform[4], y = it.transform[5];
      const h = it.height || Math.abs(it.transform[3]) || 10;
      let str = mapMathFont(it.str, fonts[it.fontName]);
      if (isMathSymbolFont(fonts[it.fontName]) && /^[p-t]$/.test(str.trim())) str = '√';
      // TeX math italic puts the script ℓ at the backquote position
      if (str === '`' && /math|cmmi|ital|fourier/i.test(fonts[it.fontName] || '')) str = 'ℓ';
      const sameLine = cur && Math.abs(y - cur.y) <= 0.9 * Math.max(h, cur.h) && x >= cur.xEnd - 2 * h;
      // small glyphs above/below the line's baseline = exponents / indices
      if (sameLine && h < 0.85 * cur.h && /\S/.test(str) && str.trim().length <= 8) {
        const dy = y - cur.y;
        if (dy > 0.2 * cur.h) str = script(str, SUP, '^');
        else if (dy < -0.12 * cur.h) str = script(str, SUB, '_');
      }
      if (!sameLine) { flush(); cur = { y, h, text: str, xEnd: x + it.width }; continue; }
      const gap = x - cur.xEnd;
      const isScript = /^[⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾ⁿⁱᵏᵐˣʸᵃᵇᶜᵈᵉʲᵗᵖˢʳ′₀-₎ₐₑₒₓₕᵢⱼₖₗₘₙₚᵣₛₜᵤᵥ^_]/.test(str);
      if (!isScript && gap > 0.15 * h && !/\s$/.test(cur.text) && !/^\s/.test(str)) cur.text += ' ';
      cur.text += str; cur.xEnd = Math.max(cur.xEnd, x + it.width); if (!isScript) cur.h = Math.max(cur.h, h * 0.8);
    }
    flush();
    return lines.join('\n').replace(/-\n(\w)/g, '$1').replace(/\n{3,}/g, '\n\n').trim();
  }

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
