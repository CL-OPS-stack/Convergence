// Markdown + LaTeX rendering that protects math from the markdown parser.
(function () {
  const MATH_RE = /(\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\\\([\s\S]+?\\\)|(?<![\\$\w])\$(?!\s)(?:\\\$|[^$\n])+?(?<!\s)\$(?!\w))/g;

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
    let s = src.replace(/```[\s\S]*?(```|$)/g, (m) => { codes.push(m); return `\u0000C${codes.length - 1}\u0000`; });
    const maths = [];
    s = s.replace(MATH_RE, (m) => {
      let display = false; let tex = m;
      if (m.startsWith('$$')) { display = true; tex = m.slice(2, -2); }
      else if (m.startsWith('\\[')) { display = true; tex = m.slice(2, -2); }
      else if (m.startsWith('\\(')) tex = m.slice(2, -2);
      else tex = m.slice(1, -1);
      maths.push(renderMath(tex, display));
      return `\u0000M${maths.length - 1}\u0000`;
    });
    s = s.replace(/\u0000C(\d+)\u0000/g, (_, i) => codes[+i]);
    let html = window.marked.parse(s, { breaks: false, gfm: true });
    html = window.DOMPurify ? window.DOMPurify.sanitize(html) : html;
    html = html.replace(/\u0000M(\d+)\u0000/g, (_, i) => maths[+i]);
    // citation chips [S1]
    html = html.replace(/\[S(\d+)\]/g, '<span class="cite" data-s="$1">S$1</span>');
    // referee tags
    html = html.replace(/\[(GAP|ERROR|OK)\]/g, '<span class="tag tag-$1">$1</span>');
    return html;
  }

  window.Render = { renderRich, escapeHtml };
})();
