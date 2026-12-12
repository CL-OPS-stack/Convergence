# Convergence — Multi-Agent Classroom for Mathematics & Theoretical Physics

A seminar room in your browser: several AI agents teach, question, referee and compute together, grounded in **your own books and papers**.

## Agents

| Agent | Role |
|---|---|
| Professor Noether | Lectures from first principles: definitions, theorems, proofs, examples |
| Socrates | Socratic tutor: guiding questions and hint ladders |
| Referee Gödel | Audits rigor and marks each step `[OK]` / `[GAP]` / `[ERROR]` |
| Ada | Worked examples, numerics, runnable Python/Julia |
| Librarian Hypatia | Answers only from your library, with `[S1]` citations |
| Historian Klein | History, context, open problems |

A **moderator** (a fast model) decides who speaks each turn, and in what order. You can also address one agent directly.

## Modes

Lecture · Seminar/debate · Socratic · Problem set · Reading group · Proof clinic

## Fields

Every area of mathematics (analysis, number theory incl. the Riemann Hypothesis, algebra, geometry/topology, logic, probability) and theoretical physics (classical, quantum, QFT, GR, high-energy, string theory, stat-mech, mathematical physics). You can also type any subfield.

## Reading books & articles

- **Upload** PDF, EPUB, TeX, Markdown, TXT, HTML. Text is extracted in the browser and stored locally in IndexedDB.
- **arXiv search**: import the full paper PDF or just the abstract.
- **Any article URL** (HTML or PDF). TeX annotations in MathML are preserved.
- **Reader**: page through documents, search inside them, *read a page with the class*, or select text and *ask about the selection*.
- BM25 retrieval sends the most relevant passages to the agents. Citations link back to the exact page.

## Run

```bash
git clone <this repo> && cd <repo>
cp .env.example .env        # add ANTHROPIC_API_KEY (optional: users can paste a key in Settings)
npm start                   # → http://localhost:3000
npm run demo                # try the UI with canned answers, no key needed
npm test                    # smoke test
```

No dependencies: Node 18+ only. KaTeX, marked, DOMPurify, pdf.js and JSZip load from CDNs.

## Structure

```
server.js          HTTP server, agent orchestration (SSE streaming), arXiv + URL proxy
lib/agents.js      agent personas, modes, field catalogue
public/index.html  three-pane UI: setup · classroom · library/reader
public/app.js      classroom, sessions, reader, arXiv UI
public/library.js  IndexedDB store, PDF/EPUB/HTML extraction, chunking, BM25
public/render.js   Markdown + LaTeX (KaTeX) rendering
```

## Ideas for next steps

- Lean 4 / SymPy tool calls so the Referee and Ada can *verify*, not just argue
- Shared whiteboard (tldraw/Excalidraw) for diagrams and Feynman graphs
- Spaced-repetition cards generated from sessions
- Embeddings-based retrieval for very large libraries
