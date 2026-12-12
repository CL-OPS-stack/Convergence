// LUMEN-LIBRARIES-ARCHIVE access.
// Rule: a file is visible ONLY if one of the folders on its path has a name containing
// the word "mathematics" (case-insensitive). File names alone never qualify.
const fs = require('fs');
const path = require('path');
const cfg = require('../config');

const rules = require('../../public/js/lumen-rules');

const EXT = new Set(rules.EXT.map((e) => `.${e}`));
const SKIP = new Set(['.git', 'node_modules', '.obsidian', '.trash']);
const folderAllowed = (rel, word = cfg.LUMEN_FOLDER_WORD) => rules.folderAllowed(rel, word);
const { parseName } = rules;

function walk(dir, base, out = []) {
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    if (SKIP.has(e.name) || e.name.startsWith('.')) continue;
    const abs = path.join(dir, e.name);
    if (e.isDirectory()) walk(abs, base, out);
    else if (e.isFile()) out.push(path.relative(base, abs).split(path.sep).join('/'));
  }
  return out;
}

function loadAnnotations(root) {
  const map = new Map();
  for (const dir of ['annotations', 'books/annotations']) {
    const d = path.join(root, dir);
    if (!fs.existsSync(d)) continue;
    for (const f of fs.readdirSync(d)) {
      if (!f.endsWith('.json')) continue;
      try {
        const j = JSON.parse(fs.readFileSync(path.join(d, f), 'utf8'));
        if (j.book && folderAllowed(j.book)) map.set(j.book, j);
      } catch { /* ignore malformed */ }
    }
  }
  return map;
}

function list() {
  const root = cfg.LUMEN_DIR;
  if (!fs.existsSync(root)) return { available: false, root, items: [] };
  const ann = loadAnnotations(root);
  const items = walk(root, root)
    .filter((rel) => EXT.has(path.extname(rel).toLowerCase()) && folderAllowed(rel))
    .map((rel) => {
      const st = fs.statSync(path.join(root, rel));
      return { ...rules.item(rel, st.size, ann.get(rel)), modified: st.mtimeMs };
    })
    .sort((x, y) => x.folder.localeCompare(y.folder) || x.title.localeCompare(y.title));
  return { available: true, root, word: cfg.LUMEN_FOLDER_WORD, items };
}

// Resolve a requested path safely; throws unless it is inside LUMEN_DIR and in a "mathematics" folder.
function resolveFile(rel) {
  const root = cfg.LUMEN_DIR;
  const clean = String(rel || '').replace(/\\/g, '/');
  const abs = path.resolve(root, clean);
  if (!abs.startsWith(root + path.sep)) throw Object.assign(new Error('Outside archive'), { status: 403 });
  const relNorm = path.relative(root, abs).split(path.sep).join('/');
  if (!folderAllowed(relNorm)) throw Object.assign(new Error(`Only folders containing "${cfg.LUMEN_FOLDER_WORD}" are accessible`), { status: 403 });
  if (!EXT.has(path.extname(abs).toLowerCase())) throw Object.assign(new Error('Unsupported file type'), { status: 415 });
  if (!fs.existsSync(abs)) throw Object.assign(new Error('Not found'), { status: 404 });
  if (!fs.realpathSync(abs).startsWith(fs.realpathSync(root) + path.sep)) throw Object.assign(new Error('Outside archive'), { status: 403 });
  return abs;
}

module.exports = { list, resolveFile, folderAllowed, parseName };
