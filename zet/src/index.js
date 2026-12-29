/* Zet: the Telegram side of Zettel.
     /telegram  the bot
     /mcp       the Zettel page and Claude chats, through a custom connector named "Zet"
     /setup     opened once in a browser: checks everything and connects the bot
   Every ten minutes: reminders, anything that failed the first time, and one morning note at 8. */
import { esc, json, safeEqual, text, webhookSecret } from './util.js';
import { ensureSchema } from './store.js';
import { clock, send, tg, webhook } from './telegram.js';
import { mcp } from './mcp.js';
export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    try {
      if (url.pathname === '/') return text('Zet is awake.'); await ensureSchema(env);
      if (url.pathname === '/telegram' && req.method === 'POST') return await webhook(req, env); if (url.pathname === '/mcp') return await mcp(req, env); if (url.pathname === '/setup') return await setup(req, env, url);
      if (env.TEST_MODE && url.pathname === '/__clock') { await clock(env, new Date(url.searchParams.get('t'))); return json({ ok: true }); } return text('Not found', 404);
    } catch (e) { console.error(e?.stack || e); return json({ error: 'Something went wrong' }, 500); }
  },
  async scheduled(ev, env, ctx) { await ensureSchema(env); ctx.waitUntil(clock(env, new Date(ev.scheduledTime || Date.now())).catch(e => console.error('clock', e))); }
};
/* The key is typed into a small form, so it never ends up in an address or in the browser's history. */
async function setup(req, env, url) {
  const page = b => new Response(`<!doctype html><meta name=viewport content="width=device-width,initial-scale=1"><title>Zet</title><body style="font:16px system-ui;background:#0c0c0f;color:#e8e6e1;padding:28px;max-width:460px;margin:auto"><h2>Zet</h2>${b}</body>`, { headers: { 'content-type': 'text/html; charset=utf-8', 'referrer-policy': 'no-referrer' } }), form = m => page(`<p>${m}</p><form method=post><input name=key type=password placeholder="API_KEY" autocomplete=off style="font:inherit;padding:10px;width:100%;box-sizing:border-box;border-radius:8px;border:1px solid #555;background:#17171c;color:inherit"><p><button style="font:inherit;padding:10px 18px;border-radius:8px;border:0;background:#59e6d2">Connect</button></form>`);
  if (!env.API_KEY) return page('<p>API_KEY isn’t set yet. Add it in Cloudflare, under this Worker’s Settings, Variables and Secrets.</p>'); if (req.method !== 'POST') return form('Type the API_KEY you made up in Cloudflare.'); const k = String((await req.formData()).get('key') || ''); if (!safeEqual(k, env.API_KEY)) return form('That isn’t it. Check it against the one in Cloudflare.');
  const c = [['Database', 'ready'], ['Claude key', env.ANTHROPIC_API_KEY ? 'set' : 'MISSING: add ANTHROPIC_API_KEY'], ['Voice notes', env.AI || env.AI_MOCK ? 'on' : 'off']]; if (!env.TELEGRAM_TOKEN) c.push(['Telegram', 'MISSING: add TELEGRAM_TOKEN']); else {
    const h = await tg(env, 'setWebhook', { url: url.origin + '/telegram', secret_token: await webhookSecret(env), allowed_updates: ['message', 'callback_query'], drop_pending_updates: true }), w = await tg(env, 'getMe', {}); c.push(['Telegram', h.ok ? 'connected' + (w.result?.username ? ' as @' + w.result.username : '') : 'FAILED: ' + (h.description || 'check the token')]);
    await tg(env, 'setMyCommands', { commands: [['today', 'What matters now'], ['waiting', 'What needs your say'], ['read', 'Things to read'], ['buy', 'Shopping'], ['wish', 'Wish list'], ['help', 'What you can send me']].map(([command, description]) => ({ command, description })) }); if (h.ok) c.push(['First message', (await send(env, 'I’m here. Send me anything.')).ok ? 'sent' : 'not sent: open the bot in Telegram, press Start, then do this again']); }
  return page(`<table cellpadding=6>${c.map(([a, b]) => `<tr><td>${a}<td><b>${esc(b)}</b>`).join('')}</table>`);
}
