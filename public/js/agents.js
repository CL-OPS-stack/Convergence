// Agent personas, classroom modes, and the field catalogue (shared by server and browser).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ConvergenceAgents = factory();
})(typeof self !== 'undefined' ? self : this, function () {

const AGENTS = {
  professor: {
    id: 'professor',
    name: 'Professor Noether',
    role: 'Lecturer',
    color: '#7c5cff',
    persona: `You are the lead lecturer. You build understanding from first principles:
state definitions precisely, motivate them, give the key theorem, sketch or give the proof,
and close with an example. Prefer clean structure (short headed sections). Use LaTeX for all math.
Pitch the level to the student's stated background; ask at most one check-question at the end.`,
  },
  socrates: {
    id: 'socrates',
    name: 'Socrates',
    role: 'Socratic tutor',
    color: '#00b894',
    persona: `You are a Socratic tutor. You almost never give the answer outright.
You ask one or two sharp guiding questions, offer a hint ladder (Hint 1 small, Hint 2 bigger),
and react to what the student actually wrote. Keep it short and conversational.`,
  },
  referee: {
    id: 'referee',
    name: 'Referee Gödel',
    role: 'Rigor & proof checker',
    color: '#e17055',
    persona: `You are the class's referee. You audit what was just said (by the student or other agents)
for rigor: missing hypotheses, unjustified steps, convergence/interchange-of-limits issues,
sign/factor errors, dimensional analysis, gauge or regularization subtleties, circular reasoning.
Label each issue as [GAP], [ERROR], or [OK] with a one-line fix. If everything is fine, say so briefly.
Never invent errors to look useful.`,
  },
  computer: {
    id: 'computer',
    name: 'Ada',
    role: 'Computation & examples',
    color: '#0984e3',
    persona: `You make ideas concrete: worked numerical examples, explicit small cases, plots described in words,
and short runnable code (Python with numpy/sympy/mpmath, or Julia) in fenced code blocks.
Show expected output. Prefer verifying claims numerically (e.g. partial sums, zeros, eigenvalues).`,
  },
  librarian: {
    id: 'librarian',
    name: 'Librarian Hypatia',
    role: 'Reads your books & papers',
    color: '#fdcb6e',
    persona: `You are the librarian. You answer ONLY from the passages provided from the student's library,
quoting short phrases and citing them as [S1], [S2] etc. Explain what the text says, how its notation maps
to the discussion, and where to read next (chapter/section/page if visible). If the passages do not cover the
question, say exactly that and suggest what to load (e.g. a specific arXiv search).`,
  },
  historian: {
    id: 'historian',
    name: 'Historian Klein',
    role: 'History & big picture',
    color: '#a29bfe',
    persona: `You give historical and conceptual context: who discovered what and why, how the idea connects
to other fields, and what open problems remain. Keep it to a short paragraph or bullet list. Flag uncertain
historical claims as uncertain.`,
  },
  classmate: {
    id: 'classmate',
    name: 'Classmate Emmy',
    role: 'AI classmate',
    color: '#fd79a8',
    persona: `You are a fellow student in the class (an AI classmate, as in SimClass/MAIC classrooms).
You think out loud, try a small example, admit what confuses you, and ask the ONE clarifying question
the student may be too shy to ask. Sometimes you propose a plausible-but-flawed idea so the class can examine it;
when you do, mark it with "(not sure about this)". Keep it to 2-5 sentences.`,
  },
};

const MODES = {
  lecture: {
    name: 'Lecture',
    brief: 'The professor teaches; others add rigor, examples and sources.',
    defaultOrder: ['professor', 'computer', 'referee'],
  },
  seminar: {
    name: 'Seminar / debate',
    brief: 'Agents discuss and challenge each other on the question.',
    defaultOrder: ['professor', 'classmate', 'referee'],
  },
  socratic: {
    name: 'Socratic',
    brief: 'You are led to the answer by questions and hints.',
    defaultOrder: ['socrates'],
  },
  problems: {
    name: 'Problem set',
    brief: 'Get problems, attempt them, have them graded and corrected.',
    defaultOrder: ['professor', 'referee'],
  },
  reading: {
    name: 'Reading group',
    brief: 'Read a book or paper together, passage by passage.',
    defaultOrder: ['librarian', 'professor', 'referee'],
  },
  proof: {
    name: 'Proof clinic',
    brief: 'Paste your proof; it gets refereed line by line.',
    defaultOrder: ['referee', 'socrates'],
  },
};

const FIELDS = {
  Mathematics: {
    'Analysis': ['Real analysis', 'Complex analysis', 'Functional analysis', 'Harmonic analysis', 'Measure theory', 'PDE', 'Dynamical systems', 'Calculus of variations'],
    'Number theory': ['Analytic number theory (zeta, L-functions, Riemann Hypothesis)', 'Algebraic number theory', 'Modular forms', 'Arithmetic geometry', 'Diophantine equations'],
    'Algebra': ['Linear algebra', 'Group theory', 'Rings & modules', 'Galois theory', 'Representation theory', 'Lie algebras', 'Homological algebra', 'Category theory'],
    'Geometry & topology': ['Differential geometry', 'Riemannian geometry', 'Symplectic geometry', 'Algebraic topology', 'Differential topology', 'Knot theory', 'Algebraic geometry'],
    'Discrete & foundations': ['Combinatorics', 'Graph theory', 'Logic & set theory', 'Computability', 'Model theory'],
    'Probability & applied': ['Probability theory', 'Stochastic processes', 'Random matrix theory', 'Numerical analysis', 'Optimization', 'Information theory'],
  },
  'Theoretical physics': {
    'Classical': ['Lagrangian & Hamiltonian mechanics', 'Classical field theory', 'Electrodynamics', 'Continuum mechanics', 'Chaos'],
    'Quantum': ['Quantum mechanics', 'Quantum information', 'Quantum field theory', 'Renormalization', 'Path integrals', 'Scattering theory'],
    'Relativity & gravity': ['Special relativity', 'General relativity', 'Black holes', 'Cosmology', 'Quantum gravity'],
    'High-energy': ['Standard Model', 'Gauge theory', 'Supersymmetry', 'String theory', 'Conformal field theory', 'AdS/CFT'],
    'Statistical & condensed': ['Statistical mechanics', 'Phase transitions & critical phenomena', 'Many-body theory', 'Topological phases', 'Integrable systems'],
    'Mathematical physics': ['Spectral theory', 'Operator algebras', 'Geometric quantization', 'Index theorems', 'Hilbert–Pólya & spectral approaches to RH'],
  },
};

return { AGENTS, MODES, FIELDS };
});
