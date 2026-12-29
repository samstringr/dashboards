/* Zet · util.js */
export const TZ = 'Europe/London';
export const text = (s, status = 200) => new Response(s, { status, headers: { 'content-type': 'text/plain; charset=utf-8' } });
export const json = (o, status = 200, headers = {}) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json', ...headers } });
export const esc = s => String(s ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
export const cut = (s, n) => { s = String(s ?? '').trim(); return s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s; };
/* local UK time as YYYY-MM-DDTHH:MM, so dates compare as plain strings */
export const local = (d = new Date()) => new Intl.DateTimeFormat('sv-SE', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(d).replace(' ', 'T');
export const today = () => local().slice(0, 10);
export const addDays = (s, n) => new Date(Date.parse(s + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
export const nice = s => { const d = new Date(s.slice(0, 10) + 'T12:00:00Z'), n = Math.round((d - Date.parse(today() + 'T12:00:00Z')) / 864e5), t = s.length > 10 ? ' ' + s.slice(11, 16) : ''; return (n === 0 ? 'today' : n === 1 ? 'tomorrow' : n === -1 ? 'yesterday' : new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(d)) + t; };
export const isDate = s => /^\d{4}-\d{2}-\d{2}$/.test(s || '') && !isNaN(Date.parse(s));
export const isTime = s => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(s || '') && !isNaN(Date.parse(s));
export const okUrl = u => { try { const x = new URL(u); return x.protocol === 'https:' && u.length < 1500 ? x.href : null; } catch { return null; } };
export function authorized(req, env) {
  const h = req.headers.get('authorization') || '', tok = h.startsWith('Bearer ') ? h.slice(7).trim() : '';
  return !!env.API_KEY && safeEqual(tok, env.API_KEY);
}
export function safeEqual(a, b) { if (a.length !== b.length) return false; let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i); return r === 0; }
export const webhookSecret = async env => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('tg:' + env.TELEGRAM_TOKEN)))].map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 48);
export function b64(bytes) { let s = ''; const u = new Uint8Array(bytes); for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); }
export function parseJSON(t) {
  const tries = [t], f = String(t).match(/```(?:json)?\s*([\s\S]*?)```/); if (f) tries.push(f[1]);
  const a = t.indexOf('{'), b = t.lastIndexOf('}'); if (a >= 0 && b > a) tries.push(t.slice(a, b + 1));
  for (const s of tries) { try { return JSON.parse(s); } catch {} try { return JSON.parse(s.replace(/,\s*([}\]])/g, '$1')); } catch {} }
  return null;
}
