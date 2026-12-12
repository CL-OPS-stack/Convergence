# Convergence: Multi-Agent Classroom for Mathematics & Theoretical Physics

Installable app · works offline · reads your books, arXiv papers, web articles and the **mathematics** folders of LUMEN-LIBRARIES-ARCHIVE.

## Use it in the browser (tablet, phone, any computer)

**https://cl-ops-stack.github.io/Convergence/**: no install, no server. Tap *Install app* to add it to your home screen; it then works offline.

- Claude: paste your API key in ⚙ Settings (called directly from your browser).
- Lumen: add a read-only GitHub token in ⚙ Settings; only “mathematics” folders are opened.
- Offline: books you added stay on the device; the offline librarian answers from them.
- Server-only extras: full arXiv PDF import and reading arbitrary web pages.

## Android app

**https://cl-ops-stack.github.io/Convergence/Convergence.apk** (rebuilt automatically on every update)

1. Open the link on your tablet or phone and download the APK.
2. Open the downloaded file; if asked, allow installing apps from your browser or file manager.
3. Convergence appears on your home screen. Books you add stay on the device and work offline.

Updates install over the old version and keep your library (every build uses the same signing key in `android/signing/`). The key is public in this repo, so only install Convergence APKs from this repository's link or its Releases.

### Local AI on the tablet (Termux), only while the app is open

1. Install **Termux** from F-Droid. In Termux: `pkg install llama-cpp wget`, then download a model into Termux's home folder, e.g. `wget https://huggingface.co/Qwen/Qwen3-4B-GGUF/resolve/main/Qwen3-4B-Q4_K_M.gguf`.
2. Once: `echo allow-external-apps=true >> ~/.termux/termux.properties`, then close and reopen Termux.
3. In Convergence: ⚙ → *Allow Convergence to control Termux* → allow. Keep *Start the model when Convergence opens* ticked.

Convergence starts the model when opened, and stops it when closed or after 10 minutes in the background.

Source: `android/` (a small native wrapper; the web app in `public/` is bundled into the APK at build time).

## Run it with the local server



```bash
npm start                 # http://localhost:3000, then click "⬇ Install app"
npm run sync:lumen        # download only the "mathematics" folders of the Lumen archive
npm run offline           # force offline librarian mode
npm run demo              # canned answers (UI testing)
npm test                  # end-to-end tests
```

Node 18+ is all you need: there are no npm dependencies, and every library is bundled in `public/vendor/`.

## Brains (Settings → Brain)

| Mode | Needs | What you get |
|---|---|---|
| Claude | internet + API key | full multi-agent classroom |
| Local model | Ollama / LM Studio / llama.cpp running | full classroom, **100% offline** |
| Offline librarian | nothing | extractive answers from your books: key lines, definitions/theorems, your notes, pages to read |
| Auto (default) | — | Claude → local model → offline librarian |

Offline local model setup: `ollama pull qwen3:8b` (or `deepseek-r1:14b`, `gemma3:12b`), then set `LOCAL_LLM_MODEL` in `.env` or in Settings.

## Agents

| Agent | Role | Inspired by |
|---|---|---|
| Professor Noether | lecturer | MAIC / SimClass teacher |
| Socrates | Socratic tutor | — |
| Referee Gödel | rigor & proof checker: `[OK]` `[GAP]` `[ERROR]` | verifier agents |
| Ada | computation, worked examples, code | — |
| Librarian Hypatia | answers from your library with `[S#]` citations | — |
| Historian Klein | history & open problems | — |
| Classmate Emmy | AI classmate, asks the question you didn't | SimClass classmates |
| Moderator | picks who speaks each turn | SimClass "class control" |

Modes: Lecture · Seminar/debate · Socratic · Problem set · Reading group · Proof clinic.

## Lumen archive rule

- Visible only if a **folder** on the path has a name containing `mathematics` (case-insensitive); file names never count.
- Enforced in `server/sources/lumen.js` (listing + download, with path-traversal checks) and in `scripts/sync-lumen.js` (sparse checkout downloads only those folders plus their annotation files).
- Your Lumen highlights, notes, tags and reading progress for those books come along. Agents see notes near the pages being discussed.
- Source: `LUMEN_DIR` (a clone you already have), or `npm run sync:lumen` into `data/lumen`. Private repo: needs git credentials or `GITHUB_TOKEN`.

## Offline behaviour

- App shell + libraries: cached by the service worker (`public/sw.js`), so the app opens with no internet.
- Books & articles: text is extracted on your device and stored in IndexedDB, so they stay available offline.
- Server down too: the browser answers with the offline librarian (`public/js/offline-tutor.js`).

## Project structure

```
public/js/classroom-core.js   agents' turn loop, moderator, Claude + local-model clients (shared by server & browser)
public/js/browser-brain.js    serverless mode (GitHub Pages)
public/js/lumen-rules.js      "mathematics folders only" rule (shared)
public/js/lumen-github.js     serverless Lumen access via GitHub API
server/
  index.js            HTTP routes, static files
  config.js           env / .env settings
  agents.js           agents, modes, field catalogue
  orchestrator.js     moderator + turn-taking
  demo.js             canned demo replies
  providers/          anthropic.js · local.js (OpenAI-compatible) · index.js (auto fallback) · sse.js
  sources/            lumen.js (mathematics-folder filter) · web.js (arXiv, articles)
public/
  index.html  manifest.webmanifest  sw.js
  css/style.css
  js/                 app.js · library.js (IndexedDB, PDF/EPUB, BM25) · render.js (Markdown + KaTeX) · offline-tutor.js
  vendor/             katex · marked · dompurify · jszip · pdf.js (bundled for offline)
  icons/
scripts/sync-lumen.js
test/smoke.js  test/fixtures/
data/                 local Lumen copy (git-ignored)
```

## Related projects

- [OpenMAIC](https://github.com/THU-MAIC/OpenMAIC) (Tsinghua): AI teacher + classmates, slides, quizzes, whiteboard
- [SimClass](https://github.com/THU-MAIC/SimClass): class roles + class-control mechanism (NAACL 2025)
- [MathCrew](https://github.com/freesoft/mathcrew): CrewAI math tutor with a Gemini + Ollama hybrid

## License & credit

- Code: **GNU AGPL-3.0-or-later**. Copyright © 2026 Carynn Louise Cabrera Carano-o ([ORCID 0009-0000-9174-4790](https://orcid.org/0009-0000-9174-4790)). See `LICENSE` and `NOTICE`.
- Cite via `CITATION.cff` (GitHub: "Cite this repository").
- Bundled libraries: KaTeX (MIT), marked (MIT), DOMPurify (MPL-2.0/Apache-2.0), JSZip (MIT/GPL-3.0), pdf.js (Apache-2.0).
