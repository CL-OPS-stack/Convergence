#!/usr/bin/env node
// Downloads ONLY the "mathematics" folders (plus annotations) of LUMEN-LIBRARIES-ARCHIVE
// into data/lumen using a sparse, shallow git checkout, so they are available offline.
//
//   npm run sync:lumen
//   GITHUB_TOKEN=ghp_... npm run sync:lumen        # private repo without a git credential helper
//   LUMEN_DIR=/path/to/your/clone npm start          # or just point at a clone you already have
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const cfg = require('../server/config');

const dir = cfg.LUMEN_DIR;
const word = cfg.LUMEN_FOLDER_WORD;
const auth = process.env.GITHUB_TOKEN
  ? ['-c', `http.extraHeader=Authorization: Basic ${Buffer.from(`x-access-token:${process.env.GITHUB_TOKEN}`).toString('base64')}`]
  : [];

function git(args, opts = {}) {
  return execFileSync('git', [...auth, ...args], { cwd: opts.cwd || dir, stdio: opts.capture ? ['ignore', 'pipe', 'inherit'] : 'inherit', encoding: 'utf8' });
}

function main() {
  const managed = fs.existsSync(path.join(dir, '.convergence-sparse'));
  if (fs.existsSync(path.join(dir, '.git')) && !managed) {
    console.log(`✓ ${dir} is your own clone; Convergence reads it directly (only "${word}" folders). Pull it yourself to update.`);
    return;
  }
  if (!fs.existsSync(path.join(dir, '.git'))) {
    fs.mkdirSync(path.dirname(dir), { recursive: true });
    console.log(`Cloning ${cfg.LUMEN_REPO} (metadata only)…`);
    git(['clone', '--depth', '1', '--filter=blob:none', '--no-checkout', cfg.LUMEN_REPO, dir], { cwd: path.dirname(dir) });
    fs.writeFileSync(path.join(dir, '.convergence-sparse'), 'managed by scripts/sync-lumen.js\n');
  } else {
    console.log('Fetching latest…');
    git(['fetch', '--depth', '1', 'origin']);
    git(['reset', '--soft', 'FETCH_HEAD']);
  }
  const dirs = git(['ls-tree', '-r', '-d', '--name-only', 'HEAD'], { capture: true }).split('\n').filter(Boolean);
  const mathDirs = dirs.filter((d) => d.split('/').some((p) => p.toLowerCase().includes(word)));
  const annDirs = dirs.filter((d) => /(^|\/)annotations$/.test(d));
  if (!mathDirs.length) { console.log(`No folders containing "${word}" found.`); return; }
  console.log(`Folders allowed (${mathDirs.length}):\n  ${mathDirs.join('\n  ')}`);
  // Only math folders + the annotation files OF math books (named "<Folder>__<file>.json") are downloaded.
  const ci = [...word].map((c) => (/[a-z]/.test(c) ? `[${c}${c.toUpperCase()}]` : c)).join('');
  git(['sparse-checkout', 'set', '--no-cone', ...mathDirs.map((d) => `/${d}/`), ...annDirs.map((d) => `/${d}/*${ci}*__*.json`)]);
  git(['checkout', '-f', 'HEAD']);
  console.log(`✓ Lumen mathematics library synced to ${dir}. It now works offline.`);
}

try { main(); } catch (e) { console.error('Sync failed:', e.message); process.exitCode = 1; }
