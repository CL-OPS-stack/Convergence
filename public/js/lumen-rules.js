// LUMEN rules shared by server and browser.
// A file is visible ONLY if one of the FOLDERS on its path has a name containing the word
// (default "mathematics", case-insensitive). The file name alone never qualifies.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.LumenRules = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const EXT = ['pdf', 'epub', 'md', 'txt', 'tex', 'html', 'htm'];

  function folderAllowed(relPath, word) {
    const w = (word || 'mathematics').toLowerCase();
    const parts = String(relPath).split(/[\\/]/).filter(Boolean);
    parts.pop();
    return parts.some((p) => p.toLowerCase().includes(w));
  }

  const extOf = (p) => (String(p).match(/\.([^./]+)$/) || [])[1]?.toLowerCase() || '';
  const supported = (p) => EXT.includes(extOf(p));

  // "2016 - Mazur B , Stein W  - Prime numbers and the Riemann hypothesis.pdf"
  function parseName(file) {
    const stem = String(file).split('/').pop().replace(/\.[^.]+$/, '');
    const m = stem.match(/^(\d{4})\s*-\s*(.+?)\s+-\s+(.+)$/);
    return m ? { year: m[1], author: m[2].replace(/\s+/g, ' ').trim(), title: m[3].trim() } : { year: '', author: '', title: stem };
  }

  // Build a catalogue item from a path + optional Lumen annotation JSON.
  function item(rel, size, ann) {
    const meta = parseName(rel);
    const authors = ann && ann.source && ann.source.authors ? ann.source.authors.map((x) => [x.given, x.family].filter(Boolean).join(' ')).filter(Boolean) : [];
    return {
      path: rel,
      folder: rel.split('/').slice(0, -1).join('/'),
      title: (ann && ann.source && ann.source.title) || meta.title,
      author: authors.length ? authors.join(', ') : meta.author,
      year: (ann && ann.source && ann.source.year) || meta.year,
      ext: extOf(rel),
      size,
      progress: ann && ann.progress ? { page: ann.progress.page, pct: ann.progress.pct } : null,
      status: (ann && ann.source && ann.source.status) || null,
      notes: ((ann && ann.annotations) || []).filter((x) => x.note || x.text).map((x) => ({
        page: Number((x.loc && x.loc.page) || x.pg) || null, text: x.text || '', note: x.note || '', tags: x.tags || [], color: x.color,
      })),
    };
  }

  return { EXT, folderAllowed, supported, parseName, item, extOf };
});
