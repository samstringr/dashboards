/* Zet · telegram.js: the conversation. Only Sam's own Telegram account is ever answered. */
import { cut, esc, local, nice, text, today, uid, webhookSecret } from './util.js';
import { getItem, getKV, getPic, listItems, logError, putItem, putPic, setKV } from './store.js';
import { findUrl, hear, picture, readLink } from './look.js';
import { finish, LISTS, remember, think } from './think.js';

export async function tg(env, method, body) {
  const r = await fetch(`${env.TELEGRAM_API || 'https://api.telegram.org'}/bot${env.TELEGRAM_TOKEN}/${method}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({ ok: false })); if (!j.ok) console.error('telegram', method, JSON.stringify(j).slice(0, 200)); return j;
}
const me = env => Number(env.ALLOWED_TELEGRAM_ID), keys = rows => ({ reply_markup: { inline_keyboard: rows } }), typing = env => tg(env, 'sendChatAction', { chat_id: me(env), action: 'typing' });
export const send = (env, html, extra = {}) => tg(env, 'sendMessage', { chat_id: me(env), text: html.slice(0, 4000), parse_mode: 'HTML', link_preview_options: { is_disabled: true }, ...extra });

export async function webhook(req, env) {
  if (req.headers.get('x-telegram-bot-api-secret-token') !== await webhookSecret(env)) return text('forbidden', 403);
  const u = await req.json(), from = u.message?.from || u.callback_query?.from; if (!from || String(from.id) !== String(env.ALLOWED_TELEGRAM_ID)) return text('ok');
  const n = await env.DB.prepare('INSERT OR IGNORE INTO seen (update_id, at) VALUES (?, ?)').bind(u.update_id, Date.now()).run(); if (!n.meta?.changes) return text('ok');
  try { if (u.callback_query) await tapped(env, u.callback_query); else if (u.message) await message(env, u.message); }
  catch (e) { console.error(e?.stack || e); await logError(env, e, u.message?.text || u.callback_query?.data).catch(() => {}); await send(env, `That didn’t work: ${esc(cut(e.message, 200))}. ${e.saved ? 'What you sent is safe, and I’ll try again by myself in a few minutes.' : 'Try it again.'}`); }
  return text('ok');
}
async function message(env, m) {
  const words = (m.text || m.caption || '').trim(); if (/^\/\w+/.test(words)) return command(env, words);
  const pics = []; let said = words, how = m.forward_origin ? 'forwarded' : '', pid = null; const photo = m.photo?.at(-1) || (m.document && /^image\//.test(m.document.mime_type || '') ? m.document : null), clip = m.video || m.video_note || m.animation, sound = m.voice || m.audio;
  if (m.media_group_id && photo) {   // several pictures at once: the first message waits a moment and speaks for all of them
    const p = await picture(env, photo.file_id, m.document?.mime_type), first = await env.DB.prepare('INSERT OR IGNORE INTO kv (k, v, updated) VALUES (?, ?, ?)').bind('group:' + m.media_group_id, '1', Date.now()).run(); await putPic(env, `group:${m.media_group_id}:${m.message_id}`, p); if (words) await setKV(env, 'groupsay:' + m.media_group_id, words); if (!first.meta?.changes) return;
    await new Promise(r => setTimeout(r, env.TEST_MODE ? 150 : 2500)); const { results } = await env.DB.prepare("SELECT id, mime, data FROM pics WHERE id LIKE ? ORDER BY id LIMIT 5").bind(`group:${m.media_group_id}:%`).all(); for (const r of results) pics.push({ media_type: r.mime, data: r.data }); said ||= (await getKV(env, 'groupsay:' + m.media_group_id)) || ''; how = `${results.length} pictures`; await env.DB.prepare('DELETE FROM pics WHERE id LIKE ?').bind(`group:${m.media_group_id}:%`).run(); await env.DB.prepare('DELETE FROM kv WHERE k LIKE ?').bind(`group%${m.media_group_id}`).run();
  } else if (photo) { pics.push(await picture(env, photo.file_id, m.document?.mime_type)); how = 'a picture'; }
  if (sound) { await typing(env); if ((sound.duration || 0) > 900) return send(env, 'That’s over 15 minutes. Split it up and I’ll take it in parts.'); const h = await hear(env, sound.file_id); if (!h) return send(env, 'I couldn’t hear any words in that. Try again, or type it.'); said = [said, h].filter(Boolean).join('\n'); how = 'a voice note'; await send(env, `<i>“${esc(cut(h, 500))}”</i>`); }
  if (clip) { await typing(env); how = 'a video, seen only as one still' ; const th = clip.thumbnail || clip.thumb; if (th) pics.push(await picture(env, th.file_id)); if ((clip.file_size || 0) < 19e6) { const h = await hear(env, clip.file_id).catch(() => ''); if (h) { said = [said, 'Spoken in the video: ' + h].filter(Boolean).join('\n'); how = 'a video: one still and its sound'; } } }
  if (!said && !pics.length) return send(env, 'I can take words, links, voice notes, pictures and videos. That one I can’t open.');
  // keep the original before thinking about it
  const it = { id: uid(), at: Date.now(), src: 'telegram', state: 'raw', raw: cut(said, 6000), how, tries: 0 }; const url = findUrl(said) || findUrl((m.entities || m.caption_entities || []).find(e => e.type === 'text_link')?.url); if (url) it.url = url;
  if (pics[0]) { it.pic = pid = it.id; await putPic(env, pid, pics[0]); } await putItem(env, it); await typing(env);
  try { await settle(env, it, pics); } catch (e) { e.saved = true; throw e; }
}
/* read the link, think, answer. Also used by the clock to pick up anything that failed the first time */
export async function settle(env, it, pics) {
  pics ||= it.pic ? [await getPic(env, it.pic)].filter(Boolean) : []; let link = null; if (it.url) { link = await readLink(env, it.url); if (link.pic && !it.pic) { it.pic = it.id; await putPic(env, it.id, link.pic); } }
  await putItem(env, { ...it, tries: (it.tries || 0) + 1 }); await remember(env, 'Sam', it.raw || it.how); const r = await think(env, { item: it, said: it.raw, how: it.how, link, pics }); await remember(env, 'Zet', r.reply); await answer(env, r); return r;
}
const card = it => `<b>${esc(it.title)}</b>  <i>${LISTS[it.list]}</i>${it.due ? `, ${esc(nice(it.due))}` : ''}${it.remind ? `\nReminder ${esc(nice(it.remind))}` : ''}${it.event ? `\nFor your calendar: ${esc(nice(it.event.start))}${it.event.l ? ', ' + esc(it.event.l) : ''}` : ''}`;
const rows = it => { const out = (it.ask?.options || []).map((o, i) => [{ text: o, callback_data: `o:${it.id}:${i}` }]), last = []; if (it.read) last.push({ text: 'Read it', callback_data: 'r:' + it.id }); if (it.links?.[0]) last.push({ text: 'Open', url: it.links[0].u }); last.push({ text: 'Not this', callback_data: 'x:' + it.id }); return [...out, last]; };
async function answer(env, r) {
  const a = r.items, one = a.length === 1; await send(env, esc(r.reply) + (a.length ? '\n\n' + a.map(card).join('\n\n') : '') + (one && a[0].ask ? `\n\n${esc(a[0].ask.q)}` : ''), one ? keys(rows(a[0])) : {});
  if (!one) for (const it of a) if (it.ask) await send(env, `<b>${esc(it.title)}</b>\n${esc(it.ask.q)}`, keys(rows(it)));
}
async function tapped(env, q) {
  await tg(env, 'answerCallbackQuery', { callback_query_id: q.id }); const [a, id, n] = String(q.data || '').split(':'), it = await getItem(env, id); if (!it) return send(env, 'I can’t find that one any more.');
  const strip = () => tg(env, 'editMessageReplyMarkup', { chat_id: me(env), message_id: q.message?.message_id, reply_markup: { inline_keyboard: [] } });
  if (a === 'r') { if (it.state === 'new') await putItem(env, { ...it, state: 'kept' }); return send(env, `<b>${esc(it.title)}</b>\n\n${esc(it.read || it.sum)}${(it.links || []).map(l => `\n\n<a href="${esc(l.u).replace(/"/g, '&quot;')}">${esc(l.t)}</a>`).join('')}`); }
  if (a === 'x') { await strip(); await finish(env, it, 'gone'); return send(env, `Dropped “${esc(it.title)}”.`, keys([[{ text: 'Undo', callback_data: 'u:' + id }]])); }
  if (a === 'u') { await strip(); await putItem(env, { ...it, state: it.ask ? 'wait' : 'kept', ended: null }); return send(env, 'It’s back.'); }
  if (a === 'd') { await strip(); const f = await finish(env, it); return send(env, f.state === 'done' ? `Done: ${esc(it.title)}.` : `Done. I’ll bring it up again ${esc(nice(f.due))}.`); }
  if (a === 'o') { const c = it.ask?.options?.[+n]; if (!c) return send(env, 'That one’s already settled.'); await strip(); return choose(env, it, c); }
}
export async function choose(env, it, c, quiet) { if (!quiet) await typing(env); const r = await think(env, { item: it, choice: c }); await remember(env, 'Sam', `${it.title}: ${c}`); await remember(env, 'Zet', r.reply); if (!quiet) await answer(env, r); return r; }

/* what matters today, put together without spending anything on Claude */
export async function dayText(env) {
  const ctx = (await getKV(env, 'context')) || {}, td = today(), items = await listItems(env, { states: ['wait', 'new', 'kept'] }), now = [], quick = [], soon = [];
  for (const p of ctx.projects || []) if (p.on) for (const s of p.steps || []) { if (s.due && s.due <= td) now.push(s.t + (s.due < td ? ' (late)' : '')); else if (s.mins && s.mins <= 5) quick.push(s.t); else if (s.due && s.due <= addDay(td, 3)) soon.push(`${s.t}, ${nice(s.due)}`); }
  for (const i of items) { if (!['todo', 'buy', 'event'].includes(i.list)) continue; if (i.urgent || i.due && i.due <= td) now.push(i.title); else if (i.mins && i.mins <= 5) quick.push(i.title); else if (i.due && i.due <= addDay(td, 3)) soon.push(`${i.title}, ${nice(i.due)}`); }
  for (const m of ctx.email || []) now.push('Email: ' + m); const ev = (ctx.events || []).filter(e => String(e.s).slice(0, 10) === td).map(e => `${String(e.s).slice(11, 16) || 'All day'} ${e.t}`), wait = items.filter(i => i.state === 'wait').length, read = items.filter(i => i.state === 'new').length;
  const part = (h, l) => l.length ? `<b>${h}</b>\n${l.slice(0, 6).map(x => '• ' + esc(x)).join('\n')}` : ''; const s = [part('Now', now), part('Today', ev), part('Quick wins, five minutes or less', quick), part('Next few days', soon), wait || read ? `${[wait && `${wait} waiting for your say`, read && `${read} to read`].filter(Boolean).join(', ')}.` : ''].filter(Boolean).join('\n\n');
  return s + (s && ctx.at && Date.now() - ctx.at > 2 * 864e5 ? `\n\n<i>Email and calendar are as of ${esc(nice(local(new Date(ctx.at))))}. Open Zettel to refresh them.</i>` : '');
}
const addDay = (s, n) => new Date(Date.parse(s + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const HELP = `Send me anything: a thought, a link, a reel, a voice note, a picture. I’ll work out what it is, take it a step further and keep it in Zettel.\n\nReels: Instagram shows me very little, so add a few words about what caught your eye, or send the saved video itself.\n\n/today what matters now\n/buy shopping\n/wish wish list\n/read things to read\n/waiting what needs your say`;
async function command(env, c) {
  const k = c.slice(1).split(/[\s@]/)[0].toLowerCase(), by = async (f, h, none) => { const l = (await listItems(env, { states: ['wait', 'new', 'kept'] })).filter(f).slice(0, 12); if (!l.length) return send(env, none); return send(env, `<b>${h}</b>\n${l.map(i => `• ${esc(i.title)}${i.due ? ', ' + esc(nice(i.due)) : ''}`).join('\n')}`, keys(l.slice(0, 8).map(i => [{ text: cut((k === 'buy' ? 'Got it: ' : '') + i.title, 40), callback_data: (k === 'buy' ? 'd:' : 'r:') + i.id }]))); };
  if (k === 'today') return send(env, (await dayText(env)) || 'Nothing presses today.'); if (k === 'buy') return by(i => i.list === 'buy', 'Shopping', 'Nothing to buy.'); if (k === 'wish') return by(i => i.list === 'want', 'Wish list', 'The wish list is empty.'); if (k === 'read') return by(i => i.state === 'new' || i.list === 'learn', 'To read', 'Nothing to read.'); if (k === 'waiting') { const l = await listItems(env, { states: ['wait'] }); if (!l.length) return send(env, 'Nothing is waiting for you.'); for (const i of l.slice(0, 6)) await send(env, `<b>${esc(i.title)}</b>\n${esc(i.sum || '')}\n\n${esc(i.ask?.q || '')}`, keys(rows(i))); return; }
  return send(env, HELP);
}
/* every ten minutes: reminders that are due, anything that failed to be thought about, and one morning note if there's something in it */
export async function clock(env, now = new Date()) {
  const t = local(now); for (const i of await listItems(env, { states: ['wait', 'new', 'kept'] })) if (i.remind && i.remind <= t) { await putItem(env, { ...i, remind: null }); await send(env, `Reminder: <b>${esc(i.title)}</b>${i.sum ? '\n' + esc(i.sum) : ''}`, keys([[{ text: 'Done', callback_data: 'd:' + i.id }, ...(i.links?.[0] ? [{ text: 'Open', url: i.links[0].u }] : [])]])); }
  for (const i of (await listItems(env, { states: ['raw'] })).slice(-3)) if (Date.now() - i.updated > (env.TEST_MODE ? 0 : 3 * 60000) && (i.tries || 0) < 4) await settle(env, i).catch(e => logError(env, e, i.raw));
  if (t.slice(11, 13) === '08' && (await getKV(env, 'morning')) !== t.slice(0, 10)) { await setKV(env, 'morning', t.slice(0, 10)); const s = await dayText(env); if (s) await send(env, 'Morning, Sam.\n\n' + s); }
  await env.DB.prepare('DELETE FROM seen WHERE at < ?').bind(Date.now() - 3 * 864e5).run();
}
