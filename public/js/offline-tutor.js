// Offline librarian: answers with no AI model at all, by extracting the most relevant
// sentences, definitions and theorems from the student's own books. Runs in the browser
// (when the server is unreachable) and in Node (when no model is reachable).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.OfflineTutor = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const STOP = new Set('the a an of and or to in is are be for on with as by that this it we let then if from at which can not its our us any all such there their these those has have was were will also into than so thus hence where when what why how does do i me my you your about explain tell give show'.split(' '));
  const tok = (s) => (String(s).toLowerCase().match(/[a-z][a-z0-9]+|\d+/g) || []).filter((w) => w.length > 1 && !STOP.has(w)).map((w) => w.replace(/([^s])s$/, '$1'));
  const STATEMENT = /^\s*((?:definition|theorem|lemma|proposition|corollary|conjecture|hypothesis|axiom|example|exercise|remark)\b[^\n]{0,260})/gim;

  function sentences(text) {
    return String(text).replace(/\s+/g, ' ').split(/(?<=[.!?])\s+(?=[A-Z(\\$])/).map((s) => s.trim())
      .filter((s) => s.length > 30 && s.length < 600)
      // drop figure axes, tables of numbers and URLs: keep sentences that are mostly words
      .filter((s) => (s.match(/[a-z]{3,}/gi) || []).length >= 6 && (s.match(/[a-z]/gi) || []).length / s.length > 0.6);
  }

  function answer({ question, passages = [], notes = [] }) {
    const head = '**Offline mode** · no AI model reachable, so I am answering only from your library.\n\n';
    if (!passages.length) {
      return head + 'Nothing in your enabled books matched this question. Try different keywords, enable more books, or load a Lumen *Mathematics* book in the Library panel.';
    }
    // Specific pages were asked for: outline each page instead of hunting for matching words.
    if (passages.every((p) => p.requested)) {
      let out = head + `### The pages you asked for\n`;
      passages.forEach((p, i) => {
        const lines = sentences(p.text).slice(0, 2);
        const st = []; for (const m of String(p.text).matchAll(STATEMENT)) if (st.length < 3) st.push(m[1].replace(/\s+/g, ' ').trim());
        out += `\n**${p.title}, PDF p.${p.page}** [S${i + 1}]\n` + (lines.length ? lines.map((l) => `> ${l}`).join('\n>\n') + '\n' : '') + st.map((x) => `- ${x}`).join('\n') + '\n';
      });
      return out + '\n_Tap a source chip to read the full page. Connect to the internet or start the local model for explanations._';
    }
    const q = new Set(tok(question));
    const all = [];
    passages.forEach((p, i) => sentences(p.text).forEach((s, j) => all.push({ s, src: i + 1, j })));
    const df = new Map();
    all.forEach((x) => { x.t = new Set(tok(x.s)); x.t.forEach((w) => df.set(w, (df.get(w) || 0) + 1)); });
    all.forEach((x) => {
      x.score = 0;
      let hits = 0;
      x.t.forEach((w) => { if (q.has(w)) { hits++; x.score += Math.log(1 + all.length / df.get(w)); } });
      x.score *= hits / Math.max(1, q.size) + 0.5; // reward covering more of the question
      if (/\b(is called|is defined|we define|we say|states that|if and only if|equivalent)\b/i.test(x.s)) x.score *= 1.3;
    });
    const top = all.filter((x) => x.score > 0).sort((a, b) => b.score - a.score).slice(0, 6).sort((a, b) => a.src - b.src || a.j - b.j);

    const statements = [];
    passages.forEach((p, i) => { for (const m of String(p.text).matchAll(STATEMENT)) if (statements.length < 6) statements.push(`- ${m[1].replace(/\s+/g, ' ').trim()} [S${i + 1}]`); });

    let out = head;
    if (top.length) out += '### Most relevant lines\n' + top.map((x) => `> ${x.s} [S${x.src}]`).join('\n>\n') + '\n\n';
    if (statements.length) out += '### Definitions & results on these pages\n' + statements.join('\n') + '\n\n';
    if (notes.length) out += '### Your own highlights & notes\n' + notes.slice(0, 5).map((n) => `- ${n.note || n.text} _(p.${n.page}${n.tags?.length ? ' · ' + n.tags.join(', ') : ''})_`).join('\n') + '\n\n';
    out += '### Read next\n' + passages.slice(0, 5).map((p, i) => `- [S${i + 1}] *${p.title}*, p.${p.page}`).join('\n');
    out += '\n\n_Connect to the internet or start a local model (e.g. Ollama) for full explanations, proofs and problem grading._';
    return out;
  }

  return { answer };
});
