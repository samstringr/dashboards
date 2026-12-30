/* Zet · day.js: /today as a list he can tick, and the ticks themselves.
   WHY (Sam, 30 Dec 2026): he did the Snowboxx form and was still being told to do it. Steps live in the Zettel page's own database, which this Worker can't
   write to. So a tick made here is kept in `ticks`, hides the job at once, and the page applies it to the real step the next time it's open, then says so
   through put_context (doc.ticked). Until then nothing here mentions it again. */
import { esc, nice, today, local, uid, addDays } from './util.js';
import { getItem, getKV, listItems, putItem, setKV } from './store.js';
export const ticks = async env => (await getKV(env, 'ticks')) || [];
export async function tick(env, o, done = true) { const same = t => o.mail ? t.mail === o.mail : t.p === o.p && t.s === o.s, l = (await ticks(env)).filter(t => !same(t)); l.push({ id: uid(), at: Date.now(), done, ...(o.mail ? { mail: o.mail } : { p: o.p, s: o.s }) }); await setKV(env, 'ticks', l.slice(-200)); }
export async function applied(env, ids) { if (!Array.isArray(ids) || !ids.length) return; const s = new Set(ids); await setKV(env, 'ticks', (await ticks(env)).filter(t => !s.has(t.id))); }
/* what Zettel last said, less anything ticked since */
export async function known(env) {
  const c = (await getKV(env, 'context')) || {}, l = await ticks(env), off = new Set(l.filter(t => t.done).map(t => t.mail ? 'm' + t.mail : t.p + '|' + t.s));
  return { ...c, projects: (c.projects || []).map(p => ({ ...p, steps: (p.steps || []).filter(s => !off.has(p.id + '|' + s.id)) })), email: (c.email || []).map(m => typeof m === 'string' ? { t: m } : m).filter(m => !off.has('m' + m.id)) };
}
export async function dayRows(env) {
  const ctx = await known(env), td = today(), soon = addDays(td, 3), out = [], items = await listItems(env, { states: ['wait', 'new', 'kept'] }), add = (g, t, o) => out.push({ g, t, ...o });
  for (const p of ctx.projects) if (p.on) for (const s of p.steps) { const o = { k: 'step', p: p.id, s: s.id, u: s.u }; if (s.due && s.due <= td) add(0, s.t + (s.due < td ? ' (late)' : ''), o); else if (s.sig) add(0, s.t, o); else if (s.mins && s.mins <= 5) add(2, s.t, o); else if (s.due && s.due <= soon) add(3, `${s.t}, ${nice(s.due)}`, o); }
  for (const m of ctx.email) add(0, m.t, { k: 'mail', id: m.id, u: m.u });
  for (const i of items) { if (!['todo', 'buy', 'event'].includes(i.list)) continue; const o = { k: 'item', id: i.id, u: i.links?.[0]?.u }; if (i.urgent || i.due && i.due <= td) add(0, i.title, o); else if (i.mins && i.mins <= 5 || i.list === 'buy' && !i.due) add(2, i.title, o); else if (i.due && i.due <= soon) add(3, `${i.title}, ${nice(i.due)}`, o); }
  for (const e of ctx.events || []) if (String(e.s).slice(0, 10) === td) add(1, `${String(e.s).slice(11, 16) || 'All day'} ${e.t}`, { k: 'event' });
  const seen = {}; return { ctx, wait: items.filter(i => i.state === 'wait' || i.state === 'new').length, rows: out.sort((a, b) => a.g - b.g).filter(r => (seen[r.g] = (seen[r.g] || 0) + 1) <= 6) };
}
const HEAD = ['Now', 'Today', 'Quick wins', 'Next few days'], link = r => r.u ? `<a href="${esc(r.u).replace(/"/g, '&quot;')}">${esc(r.t)}</a>` : esc(r.t);
export function dayHTML(d) { let g = -1, n = 0, s = ''; for (const r of d.rows) { if (r.g !== g) { g = r.g; s += `${s ? '\n\n' : ''}<b>${HEAD[g]}</b>`; } const no = r.k === 'event' ? '•' : ++n + '.'; s += `\n${r.done ? `✓ <s>${esc(r.t)}</s>` : `${no} ${link(r)}`}`; } if (d.wait) s += `${s ? '\n\n' : ''}${d.wait} to look at in Zettel.`; return s + (s && d.old ? `\n\n<i>Email and calendar are as of ${esc(d.old)}. Open Zettel to refresh them.</i>` : ''); }
const short = s => s.length > 34 ? s.slice(0, 33).trimEnd() + '…' : s;
export const dayKeys = d => d.rows.map((r, i) => r.k === 'event' || r.k === 'mail' && !r.id || r.k === 'step' && !r.s ? null : [{ text: `${r.done ? '✓' : '○'} ${short(r.t)}`, callback_data: `t:${d.id}:${i}` }]).filter(Boolean);
export async function day(env) { const { rows, wait, ctx } = await dayRows(env), d = { id: uid(), rows, wait, old: ctx.at && Date.now() - ctx.at > 2 * 864e5 ? nice(local(new Date(ctx.at))) : null }; if (rows.length) await setKV(env, 'day:' + d.id, d); return d; }
export async function tapDay(env, id, i, finish) {
  const d = await getKV(env, 'day:' + id), r = d?.rows?.[i]; if (!r) return null; r.done = !r.done;
  if (r.k === 'item') { const it = await getItem(env, r.id); if (it) { if (r.done) await finish(env, it); else await putItem(env, { ...it, state: 'kept', ended: null }); } } else await tick(env, r.k === 'mail' ? { mail: r.id } : r, r.done);
  await setKV(env, 'day:' + id, d); return d;
}
