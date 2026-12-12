// Convergence front-end: classroom, sessions, library & reader UI.
(function () {
  const $ = (s) => document.querySelector(s);
  const LS = { get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} } };
  const esc = (s) => window.Render.escapeHtml(String(s ?? ''));

  let CFG = null;
  let settings = { apiKey: '', model: 'claude-sonnet-5-5', k: 5, provider: 'auto', localModel: '', localUrl: 'http://localhost:11434/v1', githubToken: '', autoLocal: true, modelFile: 'Qwen3-4B-Q4_K_M.gguf', lumenRepo: 'CL-OPS-stack/LUMEN-LIBRARIES-ARCHIVE', ...LS.get('cv-settings', {}) };
  let serverUp = true;
  let status = {};
  let sessions = LS.get('cv-sessions', []);
  let session = null;
  let busy = false;
  let quote = null;
  const reader = { docId: null, page: 1 };

  const QUICK = {
    lecture: ['Explain from first principles', 'Give me an example', 'What are the key theorems?', 'Summarize so far'],
    seminar: ['Debate: is this the right definition?', 'What are the open problems?', 'Compare two approaches'],
    socratic: ['I am stuck', 'Give me a bigger hint', 'Check my reasoning'],
    problems: ['Give me 3 problems (easy → hard)', 'Grade my solution', 'Show full solution'],
    reading: ['Summarize this section', 'Explain the notation', 'What is the main theorem here?', 'What should I read next?'],
    proof: ['Referee my proof', 'Where is the gap?', 'Make it rigorous'],
  };

  // ---------------- init ----------------
  async function init() {
    try {
      const r = await fetch('api/config', { headers: keyHeaders(), cache: 'no-store' });
      if (!r.ok) throw new Error('no server');
      CFG = await r.json(); serverUp = true;
      LS.set('cv-config', CFG);
    } catch {
      // No server (GitHub Pages, tablet, phone): run everything in the browser.
      serverUp = false;
      const A = window.ConvergenceAgents;
      CFG = { agents: A.AGENTS, modes: A.MODES, fields: A.FIELDS, model: settings.model, lumen: { word: 'mathematics' }, status: {}, serverless: true };
    }
    status = CFG.status || {};
    setupFields(); setupModes(); setupAgents(); setupSettings(); setupLibraryUI(); setupComposer(); setupPanels(); setupLumen(); setupPwa(); setupFocus();
    renderStatus();
    window.addEventListener('online', refreshStatus); window.addEventListener('offline', refreshStatus);
    setInterval(refreshStatus, 30000);
    if (bridge()) {
      $('#startModelBtn').onclick = () => ensureLocalModel(true);
      $('#termuxPermBtn').onclick = () => { bridge().requestTermuxPermission(); setTimeout(renderTermuxHint, 4000); };
      document.addEventListener('visibilitychange', () => { if (!document.hidden) ensureLocalModel(); });
      ensureLocalModel();
    }
    await window.Library.load(); renderDocs();
    session = sessions[0] || newSession(); applySessionToUI(); renderSessions(); renderMessages();
  }

  function newSession() {
    const s = { id: 's' + Date.now().toString(36), title: 'New session', created: Date.now(), mode: 'lecture', field: 'Analytic number theory (zeta, L-functions, Riemann Hypothesis)', agents: ['professor', 'socrates', 'referee', 'computer', 'librarian', 'classmate'], level: 'advanced undergraduate', history: [] };
    sessions.unshift(s); saveSessions(); return s;
  }
  function saveSessions() { sessions = sessions.slice(0, 60); LS.set('cv-sessions', sessions); }

  // ---------------- setup ----------------
  function setupFields() {
    const dom = $('#domainSel'); const area = $('#areaSel'); const topic = $('#topicSel');
    dom.innerHTML = Object.keys(CFG.fields).map((d) => `<option>${esc(d)}</option>`).join('');
    const fillArea = () => { area.innerHTML = Object.keys(CFG.fields[dom.value]).map((a) => `<option>${esc(a)}</option>`).join(''); fillTopic(); };
    const fillTopic = () => { topic.innerHTML = CFG.fields[dom.value][area.value].map((t) => `<option>${esc(t)}</option>`).join(''); setField(); };
    const setField = () => { if (!session) return; session.field = $('#customTopic').value.trim() || `${dom.value} › ${area.value} › ${topic.value}`; saveSessions(); renderHeader(); };
    dom.onchange = fillArea; area.onchange = fillTopic; topic.onchange = () => { $('#customTopic').value = ''; setField(); };
    $('#customTopic').onchange = setField;
    fillArea();
  }

  function setupModes() {
    $('#modeList').innerHTML = Object.entries(CFG.modes).map(([id, m]) => `<button data-mode="${id}" title="${esc(m.brief)}">${esc(m.name)}</button>`).join('');
    $('#modeList').onclick = (e) => { const b = e.target.closest('[data-mode]'); if (!b) return; session.mode = b.dataset.mode; saveSessions(); applySessionToUI(); };
  }

  function setupAgents() {
    $('#agentList').innerHTML = Object.values(CFG.agents).map((a) => `<label class="agent-chk"><input type="checkbox" value="${a.id}" /><span class="dot" style="background:${a.color}"></span><span><b>${esc(a.name)}</b><small>${esc(a.role)}</small></span></label>`).join('');
    $('#agentList').onchange = () => { session.agents = [...document.querySelectorAll('#agentList input:checked')].map((i) => i.value); saveSessions(); applySessionToUI(); };
    $('#levelSel').onchange = () => { session.level = $('#levelSel').value; saveSessions(); };
    $('#newSessionBtn').onclick = () => { session = newSession(); applySessionToUI(); renderSessions(); renderMessages(); };
    $('#exportBtn').onclick = exportSession;
  }

  function setupSettings() {
    const dlg = $('#settingsDlg');
    $('#settingsBtn').onclick = () => {
      $('#apiKeyInput').value = settings.apiKey; $('#modelSel').value = settings.model; $('#kInput').value = settings.k;
      $('#providerSel').value = settings.provider; $('#localModelInput').value = settings.localModel;
      $('#localUrlInput').value = settings.localUrl; $('#ghTokenInput').value = settings.githubToken; $('#lumenRepoInput').value = settings.lumenRepo;
      $('#serverlessHint').classList.toggle('hidden', serverUp);
      $('#autoLocalInput').checked = settings.autoLocal; $('#modelFileInput').value = settings.modelFile;
      renderTermuxHint();
      $('#localModelsHint').textContent = status.localModels?.length ? `(running: ${status.localModels.slice(0, 6).join(', ')})` : status.localModel ? `(server default: ${status.localModel})` : '';
      dlg.showModal();
    };
    $('#saveSettings').onclick = () => {
      settings = { apiKey: $('#apiKeyInput').value.trim(), model: $('#modelSel').value, k: Math.max(0, Math.min(8, +$('#kInput').value || 0)), provider: $('#providerSel').value, localModel: $('#localModelInput').value.trim(),
        localUrl: $('#localUrlInput').value.trim() || 'http://localhost:11434/v1', githubToken: $('#ghTokenInput').value.trim(), lumenRepo: $('#lumenRepoInput').value.trim() || 'CL-OPS-stack/LUMEN-LIBRARIES-ARCHIVE',
        autoLocal: $('#autoLocalInput').checked, modelFile: $('#modelFileInput').value.trim() || 'Qwen3-4B-Q4_K_M.gguf' };
      LS.set('cv-settings', settings); refreshStatus(); ensureLocalModel();
    };
  }

  // ---------- Android app: start the Termux model only while Convergence is in use ----------
  const bridge = () => window.ConvergenceAndroid;
  function localPort() {
    try { const u = new URL(settings.localUrl); return ['127.0.0.1', 'localhost'].includes(u.hostname) ? Number(u.port || 80) : 0; } catch { return 0; }
  }
  function renderTermuxHint() {
    if (!bridge()) return;
    const st = bridge().termuxStatus();
    $('#termuxPermBtn').classList.toggle('hidden', st !== 'no-permission');
    $('#termuxHint').innerHTML = st === 'missing' ? 'Install <b>Termux</b> from F-Droid, then install the model (see the README).'
      : st === 'no-permission' ? 'Tap the button below, then allow <b>Run commands in Termux environment</b>.'
      : 'Ready. One-time step in Termux: <code>echo allow-external-apps=true >> ~/.termux/termux.properties</code>, then restart Termux.';
  }
  let starting = false;
  function showModelResult(msg) { const el = $('#startModelResult'); if (el) el.textContent = msg; }
  async function ensureLocalModel(manual) {
    const b = bridge();
    if (!b || starting) return;
    if (!manual && (!settings.autoLocal || ['anthropic', 'offline'].includes(settings.provider))) return;
    const port = localPort();
    if (!port) return showModelResult('The local model address must be on this tablet (localhost or 127.0.0.1).');
    const st = b.termuxStatus();
    if (st !== 'ok') return showModelResult(st === 'missing' ? 'Termux is not installed.' : 'Tap "Allow Convergence to control Termux" first.');
    if (await window.ClassroomCore.localModels(settings.localUrl)) { showModelResult('✓ The local model is already running.'); refreshStatus(); return; }
    const r = String(b.startLocalModel(settings.modelFile, port, 8192, 4));
    if (r !== 'ok' && r !== 'true') {
      showModelResult('Could not start: ' + r);
      $('#statusPill').textContent = '🧠 local model: ' + r.slice(0, 60); $('#statusPill').className = 'pill bad';
      return;
    }
    starting = true;
    showModelResult('Start request sent to Termux. Loading the model (up to ~1 minute)…');
    $('#statusPill').textContent = '🧠 starting local model…'; $('#statusPill').className = 'pill warn';
    for (let i = 0; i < 60; i++) {
      await new Promise((res) => setTimeout(res, 3000));
      if (await window.ClassroomCore.localModels(settings.localUrl)) { starting = false; showModelResult('✓ Local model running.'); return refreshStatus(); }
    }
    starting = false;
    showModelResult('Termux received the request, but the model did not answer within 3 minutes. In Termux run: cat ~/convergence-model.log');
    $('#statusPill').textContent = '🧠 local model did not start (see Settings)'; $('#statusPill').className = 'pill bad';
  }

  function keyHeaders() { return settings.apiKey ? { 'x-api-key': settings.apiKey } : {}; }

  async function refreshStatus() {
    if (CFG.serverless) { status = await window.BrowserBrain.status(settings); renderStatus(); return; }
    try { status = await (await fetch('api/status', { headers: keyHeaders(), cache: 'no-store' })).json(); serverUp = true; }
    catch { serverUp = false; status = await window.BrowserBrain.status(settings); }
    renderStatus();
  }

  // Which "brain" the class will use right now (mirrors server/providers/index.js).
  function expectedBrain() {
    if (status.demo) return ['demo', 'warn'];
    const p = settings.provider;
    const claude = status.hasKey && status.online; const local = status.local;
    if (p === 'offline') return ['offline librarian', 'warn'];
    if (p === 'anthropic') return claude ? ['Claude', 'ok'] : ['offline librarian', 'warn'];
    if (p === 'local') return local ? ['local model', 'ok'] : ['offline librarian', 'warn'];
    return claude ? ['Claude', 'ok'] : local ? ['local model', 'ok'] : ['offline librarian', 'warn'];
  }

  function renderStatus() {
    const online = navigator.onLine && (status.online ?? true);
    $('#netPill').textContent = (online ? 'online' : 'offline') + (serverUp ? '' : ' · no server');
    $('#netPill').className = 'pill ' + (online ? 'ok' : 'warn');
    const [label, cls] = expectedBrain();
    $('#statusPill').textContent = '🧠 ' + label; $('#statusPill').className = 'pill ' + cls;
  }

  function setupPanels() {
    document.querySelectorAll('[data-toggle]').forEach((b) => b.onclick = () => {
      const p = b.dataset.toggle === 'left' ? $('#leftPanel') : $('#rightPanel');
      const other = b.dataset.toggle === 'left' ? $('#rightPanel') : $('#leftPanel');
      other.classList.remove('open'); p.classList.toggle('open');
    });
    document.querySelectorAll('.tabs button').forEach((b) => b.onclick = () => showTab(b.dataset.tab));
  }
  function showTab(name) {
    document.querySelectorAll('.tabs button').forEach((x) => x.classList.toggle('active', x.dataset.tab === name));
    document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('hidden', t.id !== `tab-${name}`));
  }

  function applySessionToUI() {
    document.querySelectorAll('#modeList button').forEach((b) => b.classList.toggle('active', b.dataset.mode === session.mode));
    document.querySelectorAll('#agentList input').forEach((i) => i.checked = session.agents.includes(i.value));
    $('#levelSel').value = session.level;
    $('#askWho').innerHTML = '<option value="">Whole class (moderator decides)</option>' + session.agents.map((id) => `<option value="${id}">${esc(CFG.agents[id].name)} — ${esc(CFG.agents[id].role)}</option>`).join('');
    $('#quickActions').innerHTML = (QUICK[session.mode] || []).map((q) => `<button type="button" class="chip">${esc(q)}</button>`).join('');
    renderHeader(); renderSessions();
  }

  function renderHeader() {
    const m = CFG.modes[session.mode];
    const focused = (window.Library.docs || []).filter((d) => d.enabled !== false && d.focus);
    $('#roomHeader').innerHTML = `<div><b>${esc(m.name)}</b> · ${esc(session.field)}${focused.length ? `<div class="room-focus">🎯 ${focused.map((d) => `${esc(d.title)}, ${esc(window.Library.focusLabel(d))}`).join(' · ')}</div>` : ''}</div><div class="faces">${session.agents.map((id) => `<span class="face" style="--c:${CFG.agents[id].color}" title="${esc(CFG.agents[id].name)}">${esc(CFG.agents[id].name.split(' ').pop()[0])}</span>`).join('')}</div>`;
  }

  function renderSessions() {
    $('#sessionList').innerHTML = sessions.map((s) => `<li class="${s.id === session?.id ? 'active' : ''}" data-id="${s.id}"><span>${esc(s.title)}</span><button class="icon del" data-del="${s.id}" title="Delete">✕</button></li>`).join('');
    $('#sessionList').onclick = (e) => {
      const del = e.target.closest('[data-del]');
      if (del) { sessions = sessions.filter((s) => s.id !== del.dataset.del); if (!sessions.length) newSession(); if (session.id === del.dataset.del) session = sessions[0]; saveSessions(); applySessionToUI(); renderMessages(); return; }
      const li = e.target.closest('li'); if (!li) return;
      session = sessions.find((s) => s.id === li.dataset.id); applySessionToUI(); renderMessages();
    };
  }

  // ---------------- messages ----------------
  function bubble(m) {
    const a = m.agent ? CFG.agents[m.agent] : null;
    const el = document.createElement('div');
    el.className = 'msg ' + (a ? 'agent' : 'user');
    if (a) el.style.setProperty('--c', a.color);
    el.innerHTML = `<div class="who">${a ? `<span class="face" style="--c:${a.color}">${esc(a.name.split(' ').pop()[0])}</span><b>${esc(a.name)}</b><small>${esc(a.role)}</small>` : '<b>You</b>'}</div><div class="body"></div>${m.passages?.length ? `<div class="srcs">${m.passages.map((p, i) => `<span class="cite" data-s="${i + 1}" title="${esc(p.title)} p.${p.page}">S${i + 1}</span>`).join('')}<small>sources</small></div>` : ''}`;
    el.querySelector('.body').innerHTML = window.Render.renderRich(m.content || '');
    el._msg = m;
    return el;
  }

  function renderMessages() {
    const box = $('#messages'); box.innerHTML = '';
    if (!session.history.length) {
      box.innerHTML = `<div class="welcome"><h2>Welcome to the classroom</h2><p>Pick a field and mode on the left, load books or arXiv papers on the right, then ask anything.</p>
      <div class="starters">${['Why is the Riemann Hypothesis equivalent to a bound on π(x)?', 'Teach me Noether’s theorem with a field-theory example', 'Give me 3 problems on uniform convergence', 'Explain gauge invariance like I know linear algebra'].map((s) => `<button class="chip starter">${esc(s)}</button>`).join('')}</div></div>`;
      box.querySelectorAll('.starter').forEach((b) => b.onclick = () => { $('#input').value = b.textContent; send(); });
      return;
    }
    session.history.forEach((m) => box.appendChild(bubble(m)));
    box.scrollTop = box.scrollHeight;
  }

  $('#messages') && document.addEventListener('click', (e) => {
    const c = e.target.closest('.cite'); if (!c) return;
    const msg = c.closest('.msg'); let m = msg?._msg;
    if (m && !m.passages) { const idx = session.history.indexOf(m); for (let i = idx; i >= 0; i--) if (session.history[i].passages) { m = session.history[i]; break; } }
    const p = m?.passages?.[+c.dataset.s - 1];
    if (p && p.docId && window.Library.get(p.docId)) openReader(p.docId, p.page, p.text.slice(0, 60));
  });

  // ---------------- composer ----------------
  function setupComposer() {
    $('#composer').onsubmit = (e) => { e.preventDefault(); send(); };
    $('#input').onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } };
    $('#quickActions').onclick = (e) => { const b = e.target.closest('.chip'); if (b) { $('#input').value = b.textContent; send(); } };
    $('#clearQuote').onclick = () => setQuote(null);
  }

  function setQuote(q) {
    quote = q;
    $('#quoteBar').classList.toggle('hidden', !q);
    if (q) $('#quoteText').textContent = `❝ ${q.text.slice(0, 220)}${q.text.length > 220 ? '…' : ''}” — ${q.title}, p.${q.page}`;
  }

  async function send(textOverride) {
    if (busy) return;
    const text = (textOverride ?? $('#input').value).trim();
    if (!text) return;
    $('#input').value = '';
    if (!session.history.length) session.title = text.slice(0, 48);

    let passages = [];
    if (quote) passages.push(quote);
    const pageReq = $('#useLibrary').checked ? (window.Library.pagesFor(text, reader.docId) || window.Library.chapterFor(text, reader.docId)) : null;
    const focusPages = $('#useLibrary').checked && !pageReq ? window.Library.focusPassages(8) : [];
    if (pageReq) passages = passages.concat(pageReq.passages);
    else if (focusPages.length) passages = passages.concat(focusPages);
    else if ($('#useLibrary').checked && settings.k > 0) {
      const recent = session.history.slice(-2).map((m) => m.content).join(' ');
      passages = passages.concat(window.Library.search(`${text} ${quote ? quote.text.slice(0, 300) : ''} ${recent.slice(0, 300)}`, settings.k).filter((p) => !quote || p.text !== quote.text));
    }
    passages = passages.slice(0, 8);
    const userMsg = { content: text, passages: passages.length ? passages : undefined };
    session.history.push(userMsg); setQuote(null);
    renderMessages(); saveSessions(); renderSessions();
    await runClass(passages, $('#askWho').value || null);
  }

  async function runClass(passages, only) {
    busy = true; $('#sendBtn').disabled = true; $('#sendBtn').textContent = 'Class in session…';
    const box = $('#messages');
    const thinking = document.createElement('div'); thinking.className = 'thinking'; thinking.textContent = 'Moderator is choosing speakers…'; box.appendChild(thinking);
    const headers = { 'content-type': 'application/json', ...keyHeaders() };
    const notes = window.Library.notesFor(passages);
    let current = null; let currentEl = null; let raf = 0;
    const handle = (ev, data) => {
      if (ev === 'provider') { thinking.textContent = `Using ${data.label}${data.reason ? ` (${data.reason})` : ''}…`; }
      if (ev === 'plan') thinking.textContent = 'Speaking: ' + data.speakers.map((s) => CFG.agents[s.agent].name).join(' → ');
      if (ev === 'agent_start') { current = { agent: data.agent, content: '' }; currentEl = bubble(current); currentEl.classList.add('live'); box.insertBefore(currentEl, thinking); }
      if (ev === 'delta' && current) {
        current.content += data.text;
        if (!raf) raf = requestAnimationFrame(() => { raf = 0; if (currentEl) { currentEl.querySelector('.body').innerHTML = window.Render.renderRich(current.content); box.scrollTop = box.scrollHeight; } });
      }
      if (ev === 'agent_end' && current) { cancelAnimationFrame(raf); raf = 0; currentEl.querySelector('.body').innerHTML = window.Render.renderRich(current.content); currentEl.classList.remove('live'); session.history.push(current); saveSessions(); current = null; currentEl = null; }
      if (ev === 'error') { const er = document.createElement('div'); er.className = 'error'; er.textContent = data.message; box.insertBefore(er, thinking); }
    };
    const body = {
      history: session.history.map((m) => ({ agent: m.agent, content: m.content })), mode: session.mode, field: session.field,
      level: session.level, agents: session.agents, passages, notes, only, model: settings.model, provider: settings.provider, localModel: settings.localModel || undefined,
    };
    try {
      if (!serverUp) {
        // Serverless (GitHub Pages) or server down: the whole classroom runs in this browser.
        await window.BrowserBrain.run(body, settings, handle);
      } else {
        const resp = await fetch('api/class', { method: 'POST', headers, body: JSON.stringify(body) });
        if (!resp.ok || !resp.body) throw new TypeError('server unavailable');
        const reader2 = resp.body.getReader(); const dec = new TextDecoder(); let buf = '';
        for (;;) {
          const { value, done } = await reader2.read(); if (done) break;
          buf += dec.decode(value, { stream: true });
          let i;
          while ((i = buf.indexOf('\n\n')) >= 0) {
            const block = buf.slice(0, i); buf = buf.slice(i + 2);
            handle((block.match(/^event: (.+)$/m) || [])[1], JSON.parse((block.match(/^data: (.+)$/m) || [])[1] || '{}'));
          }
        }
      }
    } catch (e) {
      // Server vanished mid-session: switch to serverless mode and retry this turn in the browser.
      if (serverUp && !current && e instanceof TypeError) {
        serverUp = false; renderStatus();
        try { await window.BrowserBrain.run(body, settings, handle); } catch (e2) { handle('error', { message: e2.message }); }
      } else {
        const er = document.createElement('div'); er.className = 'error'; er.textContent = e.message; box.appendChild(er);
      }
    } finally {
      thinking.remove(); busy = false; $('#sendBtn').disabled = false; $('#sendBtn').textContent = 'Send ⏎'; saveSessions(); box.scrollTop = box.scrollHeight;
    }
  }

  function exportSession() {
    const md = `# ${session.title}\n\n_${CFG.modes[session.mode].name} · ${session.field}_\n\n` + session.history.map((m) => `## ${m.agent ? `${CFG.agents[m.agent].name} (${CFG.agents[m.agent].role})` : 'Student'}\n\n${m.content}${m.passages ? `\n\n${m.passages.map((p, i) => `> [S${i + 1}] ${p.title}, p.${p.page}`).join('\n')}` : ''}`).join('\n\n');
    const name = `${session.title.replace(/[^\w\- ]+/g, '').slice(0, 40) || 'session'}.md`;
    // Inside the Android app, downloads go through the native bridge (saved to Downloads).
    if (window.ConvergenceAndroid) return window.ConvergenceAndroid.saveFile(name, 'text/markdown', md);
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([md], { type: 'text/markdown' }));
    a.download = name; a.click();
  }

  // ---------------- library UI ----------------
  function progress(msg) { const p = $('#libProgress'); p.classList.toggle('hidden', !msg); p.textContent = msg || ''; }

  function setupLibraryUI() {
    const fi = $('#fileInput'); const dz = $('#dropZone');
    fi.onchange = () => addFiles([...fi.files]);
    dz.ondragover = (e) => { e.preventDefault(); dz.classList.add('over'); };
    dz.ondragleave = () => dz.classList.remove('over');
    dz.ondrop = (e) => { e.preventDefault(); dz.classList.remove('over'); addFiles([...e.dataTransfer.files]); };
    $('#urlBtn').onclick = addUrl;
    $('#arxivBtn').onclick = arxivSearch; $('#arxivQ').onkeydown = (e) => { if (e.key === 'Enter') arxivSearch(); };
    $('#readerDoc').onchange = () => openReader($('#readerDoc').value, 1);
    $('#prevPage').onclick = () => openReader(reader.docId, reader.page - 1);
    $('#nextPage').onclick = () => openReader(reader.docId, reader.page + 1);
    $('#findInput').onkeydown = (e) => { if (e.key === 'Enter') findInDoc(); };
    $('#readPageBtn').onclick = () => {
      const d = window.Library.get(reader.docId); if (!d) return;
      const p = d.pages.find((x) => x.n === reader.page);
      setQuote({ title: d.title, page: reader.page, text: p.text.slice(0, 2500), docId: d.id });
      if (session.mode !== 'reading') { session.mode = 'reading'; applySessionToUI(); }
      send(`Let's read page ${reader.page} of “${d.title}” together. Walk me through it.`);
    };
    $('#askSelBtn').onclick = () => {
      const sel = String(window.getSelection() || '').trim(); const d = window.Library.get(reader.docId);
      if (!sel || !d) return alert('Select some text in the reader first.');
      setQuote({ title: d.title, page: reader.page, text: sel.slice(0, 2500), docId: d.id }); $('#input').focus();
      $('#rightPanel').classList.remove('open');
    };
  }

  async function addFiles(files) {
    for (const f of files) {
      try { progress(`Opening ${f.name}…`); const doc = await window.Library.fromFile(f, progress); await window.Library.add(doc); }
      catch (e) { alert(`Could not read ${f.name}: ${e.message}`); }
    }
    progress(''); renderDocs();
  }

  async function addUrl() {
    const url = $('#urlInput').value.trim(); if (!url) return;
    try {
      progress('Fetching article…');
      const arx = url.match(/arxiv\.org\/(?:abs|pdf)\/([\w.\/-]+?)(?:v\d+)?(?:\.pdf)?$/);
      if (arx) { await importArxiv({ id: arx[1], title: arx[1] }); $('#urlInput').value = ''; return; }
      const r = await fetch(serverUp ? `api/fetch?url=${encodeURIComponent(url)}` : url).catch(() => { throw new Error('That site does not allow reading from a browser app. Save the page or PDF and drop it into the Library.'); });
      if (!r.ok) throw new Error((await r.json()).error);
      let doc;
      if ((r.headers.get('content-type') || '').includes('pdf')) doc = await window.Library.fromPdf(await r.arrayBuffer(), url.split('/').pop(), url, progress);
      else if (serverUp) { const j = await r.json(); doc = { title: j.title, source: url, pages: paginateClient(j.text) }; }
      else doc = window.Library.fromHtml(await r.text(), url, url);
      await window.Library.add(doc); $('#urlInput').value = ''; renderDocs();
    } catch (e) { alert('Could not import: ' + e.message); } finally { progress(''); }
  }
  function paginateClient(text) { const out = []; for (let i = 0, n = 1; i < text.length; i += 3500, n++) out.push({ n, text: text.slice(i, i + 3500) }); return out.length ? out : [{ n: 1, text: '' }]; }

  function renderDocs() {
    const docs = window.Library.docs;
    $('#docList').innerHTML = docs.length ? docs.map((d) => `<li><label class="chk" title="Use in class"><input type="checkbox" data-en="${d.id}" ${d.enabled !== false ? 'checked' : ''}/></label><div class="doc-main" data-open="${d.id}"><b>${esc(d.title)}</b><small>${d.pages.length} pages · ${esc(d.source.startsWith('http') ? new URL(d.source).hostname : d.source)}${d.notes?.length ? ` · ${d.notes.length} note(s)` : ''}</small>${d.focus ? `<span class="focus-chip">🎯 ${esc(window.Library.focusLabel(d))}</span>` : ''}</div><button class="icon" data-rm="${d.id}" title="Remove">✕</button></li>`).join('')
      : '<li class="muted">Your library is empty. Add a textbook PDF, an EPUB, or search arXiv.</li>';
    $('#readerDoc').innerHTML = docs.map((d) => `<option value="${d.id}">${esc(d.title.slice(0, 60))}</option>`).join('');
    $('#docList').onclick = async (e) => {
      const rm = e.target.closest('[data-rm]'); if (rm) { if (confirm('Remove from library?')) { await window.Library.remove(rm.dataset.rm); renderDocs(); } return; }
      const op = e.target.closest('[data-open]'); if (op) openReader(op.dataset.open, 1);
    };
    $('#docList').onchange = async (e) => { const en = e.target.closest('[data-en]'); if (!en) return; const d = window.Library.get(en.dataset.en); d.enabled = en.checked; await window.Library.update(d); };
  }

  function renderFocus() {
    const d = window.Library.get(reader.docId);
    $('#focusBar').classList.toggle('on', !!(d && d.focus));
    $('#focusLabel').textContent = !d ? 'Focus: open a book first' : d.focus ? `🎯 Focus: ${window.Library.focusLabel(d)}. The class reads only these pages.` : 'Focus: whole book';
    renderHeader();
  }
  function setupFocus() {
    const apply = async (from, to) => { await window.Library.setFocus(reader.docId, from, to); renderDocs(); renderFocus(); };
    $('#focusFrom').onclick = () => { const d = window.Library.get(reader.docId); if (!d) return; apply(reader.page, d.focus ? Math.max(d.focus.to, reader.page) : reader.page); };
    $('#focusTo').onclick = () => { const d = window.Library.get(reader.docId); if (!d) return; apply(d.focus ? Math.min(d.focus.from, reader.page) : reader.page, reader.page); };
    $('#focusChapter').onclick = () => {
      const d = window.Library.get(reader.docId); if (!d) return;
      const r = window.Library.chapterRange(d, reader.page);
      if (!r) { $('#focusLabel').textContent = 'No chapter heading found before this page. Use From here / To here.'; return; }
      apply(r.from, r.to);
    };
    $('#focusClear').onclick = async () => { await window.Library.clearFocus(reader.docId); renderDocs(); renderFocus(); };
  }

  function openReader(docId, page, highlight) {
    const d = window.Library.get(docId); if (!d) return;
    page = Math.max(1, Math.min(d.pages.length, page || 1));
    reader.docId = docId; reader.page = page;
    $('#readerDoc').value = docId; $('#pageLabel').textContent = `${page} / ${d.pages.length}${window.Library.pageOffset(d) && page > window.Library.pageOffset(d) ? ` · p.${window.Library.printed(d, page)}` : ''}`;
    setTimeout(renderFocus, 0);
    const p = d.pages.find((x) => x.n === page) || d.pages[page - 1];
    let html = esc(p.text.replace(/([.:!?])\n(?=[A-Z])/g, '$1\n\n')).replace(/\n\n/g, '</p><p>').replace(/\n/g, ' ');
    if (highlight) { const h = esc(highlight.trim()); html = html.replace(h, `<mark>${h}</mark>`); }
    const pageNotes = (d.notes || []).filter((n) => n.page === page);
    $('#readerText').innerHTML = `<h4>${esc(d.title)}</h4>${pageNotes.length ? `<div class="notes">${pageNotes.map((n) => `<div class="note" style="--c:${esc(n.color || '#fdcb6e')}">🖍 ${n.text ? `“${esc(n.text)}” ` : ''}${esc(n.note)}${n.tags?.length ? ` <small>${esc(n.tags.join(', '))}</small>` : ''}</div>`).join('')}</div>` : ''}<p>${html}</p>`;
    showTab('reader'); if (window.innerWidth < 900) $('#rightPanel').classList.add('open');
    const mk = $('#readerText mark'); if (mk) mk.scrollIntoView({ block: 'center' }); else $('#readerText').scrollTop = 0;
  }

  function findInDoc() {
    const q = $('#findInput').value.trim(); if (!q || !reader.docId) return;
    const hits = window.Library.search(q, 1, reader.docId);
    const d = window.Library.get(reader.docId);
    const exact = d.pages.find((p) => p.n > reader.page && p.text.toLowerCase().includes(q.toLowerCase())) || d.pages.find((p) => p.text.toLowerCase().includes(q.toLowerCase()));
    if (exact) { const i = exact.text.toLowerCase().indexOf(q.toLowerCase()); openReader(d.id, exact.n, exact.text.slice(i, i + q.length)); }
    else if (hits[0]) openReader(d.id, hits[0].page);
    else alert('Not found in this document.');
  }

  // ---------------- arXiv ----------------
  async function arxivSearch() {
    const q = $('#arxivQ').value.trim(); if (!q) return;
    $('#arxivResults').innerHTML = '<li class="muted">Searching arXiv…</li>';
    try {
      const { results, error } = serverUp ? await (await fetch(`api/arxiv/search?q=${encodeURIComponent(q)}`)).json() : await arxivDirect(q);
      if (error) throw new Error(error);
      $('#arxivResults').innerHTML = results.length ? results.map((r, i) => `<li class="arx"><div><b>${esc(r.title)}</b><small>${esc(r.authors.slice(0, 4).join(', '))}${r.authors.length > 4 ? ' et al.' : ''} · ${esc(r.published)} · ${esc(r.category)}</small><details><summary>Abstract</summary>${window.Render.renderRich(r.summary)}</details></div><div class="arx-actions"><button class="btn" data-full="${i}">＋ Full paper</button><button class="btn ghost" data-abs="${i}">＋ Abstract</button></div></li>`).join('') : '<li class="muted">No results.</li>';
      $('#arxivResults').onclick = async (e) => {
        const f = e.target.closest('[data-full]'); const a = e.target.closest('[data-abs]');
        if (f) { f.disabled = true; f.textContent = 'Importing…'; await importArxiv(results[+f.dataset.full]); f.textContent = '✓ In library'; }
        if (a) { const r = results[+a.dataset.abs]; await window.Library.add({ title: `${r.title} (abstract)`, source: `https://arxiv.org/abs/${r.id}`, pages: [{ n: 1, text: `${r.title}\n${r.authors.join(', ')}\n\n${r.summary}` }] }); renderDocs(); a.textContent = '✓ Added'; }
      };
    } catch (e) { $('#arxivResults').innerHTML = `<li class="error">${esc(e.message)}</li>`; }
  }

  // Serverless arXiv search (export.arxiv.org Atom feed parsed in the browser).
  async function arxivDirect(q) {
    try {
      const xml = await (await fetch(`https://export.arxiv.org/api/query?search_query=${encodeURIComponent(q.includes(':') ? q : `all:${q}`)}&max_results=15&sortBy=relevance`)).text();
      const doc = new DOMParser().parseFromString(xml, 'application/xml');
      const t = (e, n) => (e.getElementsByTagName(n)[0]?.textContent || '').replace(/\s+/g, ' ').trim();
      return { results: [...doc.getElementsByTagName('entry')].map((e) => ({
        id: t(e, 'id').replace(/^https?:\/\/arxiv\.org\/abs\//, ''), title: t(e, 'title'), summary: t(e, 'summary'), published: t(e, 'published').slice(0, 10),
        authors: [...e.getElementsByTagName('name')].map((n) => n.textContent.trim()), category: e.getElementsByTagName('arxiv:primary_category')[0]?.getAttribute('term') || '',
      })) };
    } catch { return { error: 'arXiv search needs internet (and may be blocked from browser apps on some networks).' }; }
  }

  async function importArxiv(r) {
    try {
      progress(`Downloading arXiv:${r.id}…`);
      const resp = await fetch(serverUp ? `api/arxiv/pdf?id=${encodeURIComponent(r.id)}` : `https://arxiv.org/pdf/${r.id}`).catch(() => null);
      if (!resp || !resp.ok) throw new Error(serverUp ? `arXiv download failed (${resp && resp.status})` : 'arXiv does not allow direct PDF downloads from a browser app. Use “＋ Abstract”, or download the PDF and drop it into the Library.');
      const doc = await window.Library.fromPdf(await resp.arrayBuffer(), r.title, `https://arxiv.org/abs/${r.id}`, progress);
      doc.title = r.title || doc.title; await window.Library.add(doc); renderDocs();
    } catch (e) { alert(e.message); } finally { progress(''); }
  }

  // ---------------- Lumen archive (mathematics folders only) ----------------
  let lumenItems = [];
  function setupLumen() {
    $('#lumenWord').textContent = CFG.lumen?.word || 'mathematics';
    $('#lumenRefresh').onclick = loadLumen;
    $('#lumenAddAll').onclick = async () => { for (const it of lumenItems) if (!lumenDoc(it)) await importLumen(it); renderLumen(); };
    if (!serverUp) $('#lumenSync').classList.add('hidden');
    $('#lumenSync').onclick = async () => {
      if (!navigator.onLine) return alert('Syncing needs internet. Already-added books keep working offline.');
      $('#lumenStatus').textContent = 'Syncing mathematics folders from GitHub… (first time can take a few minutes)';
      try {
        const r = await (await fetch('api/lumen/sync', { method: 'POST' })).json();
        $('#lumenStatus').textContent = r.ok ? '✓ Synced.' : `Sync failed: ${(r.log || r.error || '').split('\n').filter(Boolean).pop()}`;
      } catch (e) { $('#lumenStatus').textContent = 'Sync failed: ' + e.message; }
      loadLumen();
    };
    document.querySelector('[data-tab="lumen"]').addEventListener('click', () => { if (!lumenItems.length) loadLumen(); });
  }

  const lumenDoc = (it) => window.Library.docs.find((d) => d.lumenPath === it.path);

  async function loadLumen() {
    $('#lumenStatus').textContent = 'Loading…';
    try {
      let r;
      if (serverUp) r = await (await fetch('api/lumen/list')).json();
      else if (settings.githubToken) r = await window.LumenGitHub.list({ token: settings.githubToken, repo: settings.lumenRepo, word: 'mathematics' });
      else {
        lumenItems = []; renderLumen();
        $('#lumenStatus').innerHTML = 'No server here, so the archive is read straight from GitHub. Add a <b>read-only GitHub token</b> in ⚙ Settings (see the guide there).';
        return;
      }
      lumenItems = r.items || [];
      $('#lumenStatus').textContent = !r.available ? 'Archive not on this computer yet. Press “Sync from GitHub” (or set LUMEN_DIR to your clone).'
        : `${lumenItems.length} item(s) in “${r.word}” folders.`;
    } catch {
      lumenItems = [];
      const offline = window.Library.docs.filter((d) => d.lumenPath).length;
      $('#lumenStatus').textContent = `Could not reach the archive${navigator.onLine ? '' : ' (offline)'}. ${offline} Lumen book(s) already in your library still work offline.`;
    }
    renderLumen();
  }

  function renderLumen() {
    const fmt = (n) => n > 1e6 ? (n / 1e6).toFixed(1) + ' MB' : Math.round(n / 1e3) + ' KB';
    $('#lumenList').innerHTML = lumenItems.map((it, i) => {
      const d = lumenDoc(it);
      return `<li class="arx"><div><b>${esc(it.title)}</b><small>${esc([it.author, it.year].filter(Boolean).join(' · '))}</small>
        <small>📁 ${esc(it.folder)} · ${it.ext.toUpperCase()} · ${fmt(it.size)}${it.progress ? ` · read ${Math.round((it.progress.pct || 0) * 100)}%` : ''}${it.notes.length ? ` · ${it.notes.length} note(s)` : ''}</small></div>
        <div class="arx-actions">${d ? `<button class="btn" data-lopen="${d.id}">📖 Open</button><span class="muted">✓ offline</span>` : `<button class="btn" data-ladd="${i}">＋ Add to library</button>`}</div></li>`;
    }).join('');
    $('#lumenList').onclick = async (e) => {
      const a = e.target.closest('[data-ladd]'); const o = e.target.closest('[data-lopen]');
      if (o) return openReader(o.dataset.lopen, lumenDocProgress(o.dataset.lopen));
      if (a) { a.disabled = true; a.textContent = 'Reading…'; await importLumen(lumenItems[+a.dataset.ladd]); renderLumen(); }
    };
  }
  function lumenDocProgress(id) { return window.Library.get(id)?.progressPage || 1; }

  async function importLumen(it) {
    try {
      progress(`Opening ${it.title}…`);
      let blob;
      if (serverUp) {
        const r = await fetch(`api/lumen/file?path=${encodeURIComponent(it.path)}`);
        if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || r.status);
        blob = await r.blob();
      } else blob = await window.LumenGitHub.file({ token: settings.githubToken, repo: settings.lumenRepo, word: 'mathematics', path: it.path });
      const file = new File([blob], it.path.split('/').pop());
      const doc = await window.Library.fromFile(file, progress);
      Object.assign(doc, { title: it.title, author: it.author, year: it.year, source: `lumen:${it.folder}`, lumenPath: it.path, notes: it.notes, progressPage: it.progress?.page || 1 });
      await window.Library.add(doc); renderDocs();
    } catch (e) { alert(`Could not add ${it.title}: ${e.message}`); } finally { progress(''); }
  }

  // ---------------- installable offline app (PWA) ----------------
  function setupPwa() {
    // The Android app already bundles every file, so it needs no service worker or install button.
    if (window.ConvergenceAndroid) { document.documentElement.classList.add('in-app'); return; }
    if (/github\.io$/.test(location.hostname)) $('#apkBtn').classList.remove('hidden');
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
    let deferred = null;
    window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferred = e; $('#installBtn').classList.remove('hidden'); });
    $('#installBtn').onclick = async () => { if (!deferred) return; deferred.prompt(); await deferred.userChoice; deferred = null; $('#installBtn').classList.add('hidden'); };
  }

  window.addEventListener('DOMContentLoaded', init);
})();
