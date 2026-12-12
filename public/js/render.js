// Markdown + LaTeX rendering that protects math from the markdown parser.
(function () {
  const MATH_RE = /(\\begin\{(?:equation|align|aligned|gather|multline|cases|pmatrix|bmatrix|vmatrix|matrix|array)\*?\}[\s\S]+?\\end\{(?:equation|align|aligned|gather|multline|cases|pmatrix|bmatrix|vmatrix|matrix|array)\*?\}|\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\\\([\s\S]+?\\\)|(?<![\\$\w])\$(?!\s)(?:\\\$|[^$\n])+?(?<!\s)\$(?!\w))/g;

  function renderMath(tex, display) {
    try {
      return window.katex.renderToString(tex, { displayMode: display, throwOnError: false, strict: 'ignore', trust: false });
    } catch {
      return `<code>${escapeHtml(tex)}</code>`;
    }
  }

  function escapeHtml(s) {
    return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function renderRich(src) {
    if (!window.marked || !window.katex) return `<pre>${escapeHtml(src)}</pre>`;
    // protect fenced code first so $ inside code is untouched
    const codes = [];
    let s = src.replace(/```[\s\S]*?(```|$)/g, (m) => { codes.push(m); return `\uE002${codes.length - 1}\uE003`; });
    const maths = [];
    s = s.replace(MATH_RE, (m) => {
      let display = false; let tex = m;
      if (m.startsWith('\\begin')) { display = true; tex = m; }
      else if (m.startsWith('$$')) { display = true; tex = m.slice(2, -2); }
      else if (m.startsWith('\\[')) { display = true; tex = m.slice(2, -2); }
      else if (m.startsWith('\\(')) tex = m.slice(2, -2);
      else tex = m.slice(1, -1);
      maths.push(renderMath(tex, display));
      return `\uE000${maths.length - 1}\uE001`;
    });
    s = s.replace(/\uE002(\d+)\uE003/g, (_, i) => codes[+i]);
    let html = window.marked.parse(s, { breaks: false, gfm: true });
    html = window.DOMPurify ? window.DOMPurify.sanitize(html) : html;
    html = html.replace(/\uE000(\d+)\uE001/g, (_, i) => maths[+i]);
    // citation chips [S1]
    html = html.replace(/\[S(\d+)\]/g, '<span class="cite" data-s="$1">S$1</span>');
    // referee tags
    html = html.replace(/\[(GAP|ERROR|OK)\]/g, '<span class="tag tag-$1">$1</span>');
    return html;
  }

  window.Render = { renderRich, escapeHtml };
})();
