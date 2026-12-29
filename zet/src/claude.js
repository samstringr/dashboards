/* Zet · claude.js: one call to Claude, with patience for a busy API and a budget so Telegram always gets an answer. */
const sleep = ms => new Promise(r => setTimeout(r, ms));
export async function claude(env, { system, messages, tools, max_tokens = 2600, budget = 50000 }) {
  const base = env.ANTHROPIC_API || 'https://api.anthropic.com', end = Date.now() + budget; let msgs = messages, model = env.MODEL;
  for (let turn = 0; turn < 5; turn++) {
    let r, j;
    for (let n = 0; ; n++) {
      const left = end - Date.now(); if (left < 3000) throw new Error('Claude took too long');
      try {
        r = await fetch(base + '/v1/messages', { method: 'POST', signal: AbortSignal.timeout(left), headers: { 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' }, body: JSON.stringify({ model, max_tokens, system, messages: msgs, ...(tools ? { tools } : {}) }) });
        j = await r.json().catch(() => ({}));
      } catch (e) { if (/Timeout|Abort/.test(e?.name || '')) throw new Error('Claude took too long'); if (n < 2) { await sleep(1500); continue; } throw new Error('couldn’t reach Claude'); }
      if (r.ok) break;
      const m = j.error?.message || 'HTTP ' + r.status;
      if (/credit balance/i.test(m)) throw new Error('your Anthropic credit has run out. Top it up in the Console');
      if (/API usage limits/i.test(m) || /spend_limit/.test(JSON.stringify(j.error || ''))) throw new Error('your Anthropic spend limit is reached. Raise it in the Console');
      if ((r.status === 429 || r.status >= 500) && n < 2 && end - Date.now() > 9000) { if (n) model = env.MODEL_BACKUP || model; await sleep(Math.min(6000, (+r.headers.get('retry-after') || 2) * 1000)); continue; }
      throw new Error('Claude said: ' + m);
    }
    if (j.stop_reason === 'pause_turn') { msgs = [...msgs, { role: 'assistant', content: j.content }]; continue; }
    return (j.content || []).filter(b => b.type === 'text').map(b => b.text).join('');
  }
  throw new Error('Claude took too long');
}
