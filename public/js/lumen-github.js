// Serverless Lumen access: reads LUMEN-LIBRARIES-ARCHIVE straight from GitHub with the user's
// read-only token, applying the same "mathematics folders only" rule as the server.
(function () {
  const API = 'https://api.github.com';
  const enc = (p) => p.split('/').map(encodeURIComponent).join('/');

  async function gh(token, url, accept) {
    const r = await fetch(API + url, { headers: { Authorization: `Bearer ${token}`, Accept: accept || 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' } });
    if (r.status === 401) throw new Error('GitHub token rejected (check it in Settings)');
    if (r.status === 404) throw new Error('Archive not found: check the repository name and that the token can read it');
    if (!r.ok) throw new Error(`GitHub ${r.status}`);
    return r;
  }

  async function list({ token, repo, word }) {
    const R = window.LumenRules;
    const tree = await (await gh(token, `/repos/${repo}/git/trees/HEAD?recursive=1`)).json();
    const blobs = tree.tree.filter((t) => t.type === 'blob');
    const books = blobs.filter((b) => R.supported(b.path) && R.folderAllowed(b.path, word));
    // annotation files of math books only, e.g. "annotations/Mathematics__<file>.json"
    const annFiles = blobs.filter((b) => /(^|\/)annotations\/[^/]+\.json$/.test(b.path) && b.path.split('/').pop().toLowerCase().includes(word.toLowerCase()));
    const ann = new Map();
    await Promise.all(annFiles.map(async (b) => {
      try {
        const j = await (await gh(token, `/repos/${repo}/contents/${enc(b.path)}`, 'application/vnd.github.raw')).json();
        if (j.book && R.folderAllowed(j.book, word)) ann.set(j.book, j);
      } catch (e) { /* skip */ }
    }));
    const items = books.map((b) => R.item(b.path, b.size, ann.get(b.path))).sort((x, y) => x.folder.localeCompare(y.folder) || x.title.localeCompare(y.title));
    return { available: true, word, items, truncated: !!tree.truncated };
  }

  async function file({ token, repo, word, path }) {
    if (!window.LumenRules.folderAllowed(path, word)) throw new Error(`Only folders containing "${word}" are accessible`);
    return (await gh(token, `/repos/${repo}/contents/${enc(path)}`, 'application/vnd.github.raw')).blob();
  }

  window.LumenGitHub = { list, file };
})();
