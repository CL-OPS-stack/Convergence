// Smoke test: boots the server in DEMO mode and runs one classroom turn.
process.env.DEMO = '1'; process.env.PORT = '0';
const assert = require('assert');
const { server, htmlToText } = require('../server');
server.listen(0, async () => {
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const cfg = await (await fetch(`${base}/api/config`)).json();
    assert(cfg.agents.professor && cfg.modes.reading && cfg.fields.Mathematics, 'config');
    const html = await (await fetch(base + '/')).text();
    assert(html.includes('Convergence'), 'index');
    const r = await fetch(`${base}/api/class`, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ history: [{ content: 'What is the Riemann Hypothesis?' }], mode: 'lecture', agents: ['professor', 'referee', 'librarian'],
        passages: [{ title: 'Edwards, Riemann\'s Zeta Function', page: 7, text: 'The zeros of the zeta function on the critical line...' }] }) });
    const text = await r.text();
    const events = [...text.matchAll(/^event: (\w+)/gm)].map((m) => m[1]);
    assert(events[0] === 'plan' && events.includes('delta') && events.at(-1) === 'done', 'events: ' + events.join(','));
    assert(text.includes('librarian'), 'librarian joins when passages exist');
    const t = htmlToText('<html><title>T</title><script>x</script><p>a &amp; b</p><annotation encoding="application/x-tex">x^2</annotation></html>');
    assert(t.title === 'T' && t.text.includes('a & b') && t.text.includes('$x^2$'), 'htmlToText');
    const bad = await fetch(`${base}/api/fetch?url=${encodeURIComponent('http://127.0.0.1/')}`);
    assert(bad.status === 500, 'blocks private URLs');
    console.log('✓ smoke test passed —', events.filter((e) => e === 'agent_start').length, 'agents spoke');
  } catch (e) { console.error('✗', e.message); process.exitCode = 1; } finally { server.close(); }
});
