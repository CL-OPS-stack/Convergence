// Claude (online). Client shared with the browser: public/js/classroom-core.js
const { anthropicChat } = require('../../public/js/classroom-core');

let reach = { t: 0, ok: false };
async function reachable() {
  if (Date.now() - reach.t < 30000) return reach.ok;
  try {
    await fetch('https://api.anthropic.com/v1/messages', { method: 'HEAD', signal: AbortSignal.timeout(2500) });
    reach = { t: Date.now(), ok: true };
  } catch { reach = { t: Date.now(), ok: false }; }
  return reach.ok;
}

module.exports = { id: 'anthropic', label: 'Claude (online)', chat: anthropicChat, reachable };
