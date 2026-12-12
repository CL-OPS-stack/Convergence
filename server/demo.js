// Canned replies for DEMO=1 (UI testing without any model).
const { AGENTS } = require('./agents');

function demoReply(agentId, ctx, lastUser) {
  const q = (lastUser || '').slice(0, 120);
  const lib = ctx.passages.length ? ` From your library [S1] (“${ctx.passages[0].title}”): “${ctx.passages[0].text.slice(0, 140).trim()}…”` : '';
  const lines = {
    professor: `**Demo lecture** on _${q}_.\n\nFor $\\Re(s)>1$,\n$$\\zeta(s)=\\sum_{n\\ge1} n^{-s}=\\prod_{p}\\frac{1}{1-p^{-s}}.$$\nIt continues meromorphically to $\\mathbb{C}$ with a simple pole at $s=1$. RH: every non-trivial zero has $\\Re(s)=\\tfrac12$.`,
    socrates: 'What happens to $\\sum n^{-s}$ when $\\Re(s)\\le 1$? **Hint 1:** compare with $\\int_1^\\infty x^{-\\sigma}\\,dx$.',
    referee: '[OK] Euler product valid for $\\Re(s)>1$.\n[GAP] Analytic continuation asserted, not shown: use $\\eta(s)=(1-2^{1-s})\\zeta(s)$ on $\\Re(s)>0$.',
    computer: '```python\nimport mpmath as mp\nprint([mp.zetazero(k) for k in range(1,4)])\n# 0.5+14.1347j, 0.5+21.0220j, 0.5+25.0109j\n```',
    librarian: ctx.passages.length ? `The reading addresses this.${lib}` : 'No library passages matched.',
    historian: 'Riemann stated the hypothesis in his 1859 paper on prime counting; Hilbert listed it as problem 8 in 1900.',
    classmate: 'Wait, why does the pole at $s=1$ tell us there are infinitely many primes?',
  };
  return `${lines[agentId] || `${AGENTS[agentId].name} here.`}\n\n_(Demo mode)_`;
}

module.exports = { demoReply };
