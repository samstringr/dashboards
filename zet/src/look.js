/* Zet · look.js: turns what Sam sends into something Claude can read: voice and clips into words, links into title, words and picture.
   Instagram and TikTok show very little to anything that isn't signed in. Whatever they do show is used, and Zet says so when it isn't enough. */
import { b64, cut, okUrl } from './util.js';
import { tg } from './telegram.js';

export async function tgFile(env, id, mime) {
  const f = await tg(env, 'getFile', { file_id: id }); if (!f.ok) throw new Error('Telegram wouldn’t hand over that file. It may be over 20 MB');
  const r = await fetch(`${env.TELEGRAM_API || 'https://api.telegram.org'}/file/bot${env.TELEGRAM_TOKEN}/${f.result.file_path}`), ext = (f.result.file_path.split('.').pop() || '').toLowerCase();
  return { buf: await r.arrayBuffer(), mime: ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : mime || 'image/jpeg' };
}
export const picture = async (env, id, mime) => { const f = await tgFile(env, id, mime); return { media_type: f.mime, data: b64(f.buf) }; };
async function runAI(env, model, input) {
  if (env.AI_MOCK) { const r = await fetch(env.AI_MOCK + model, { method: 'POST', body: JSON.stringify(input) }); if (!r.ok) throw new Error('mock'); return r.json(); }
  return env.AI.run(model, input);
}
export async function hear(env, id) {
  const { buf } = await tgFile(env, id); let out;
  try { out = await runAI(env, '@cf/openai/whisper-large-v3-turbo', { audio: b64(buf), vad_filter: true }); }
  catch { try { out = await runAI(env, '@cf/openai/whisper', { audio: [...new Uint8Array(buf)] }); } catch { throw new Error('I couldn’t make out the sound'); } }
  return String(out?.text || '').trim();
}
const un = s => String(s || '').replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e) => ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' })[e] ?? (e[0] === '#' ? String.fromCodePoint(Math.min(0x10ffff, e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : +e.slice(1)) || 32) : m)).replace(/\s+/g, ' ').trim();
export const meta = (h, k) => { const m = h.match(new RegExp(`<meta[^>]+(?:property|name)=["']${k}["'][^>]*>`, 'i')); return m ? un((m[0].match(/content=(["'])([\s\S]*?)\1/i) || [])[2]) : ''; };
export const get = (env, u, ms = 7000) => fetch(env.WEB_MOCK ? env.WEB_MOCK + encodeURIComponent(u) : u, { redirect: 'follow', signal: AbortSignal.timeout(ms), headers: { 'user-agent': 'Mozilla/5.0 (compatible; ZetBot/1.0; personal link reader)', 'accept-language': 'en-GB,en' } });
export const findUrl = t => { const m = String(t || '').match(/https?:\/\/[^\s<>"']+/); return m ? okUrl(m[0].replace(/^http:/, 'https:').replace(/[).,!?]+$/, '')) : null; };
export async function readLink(env, url) {
  const out = { url, site: new URL(url).hostname.replace(/^(www|m)\./, ''), title: '', desc: '', words: '', pic: null, thin: false };
  try {
    const oe = /(^|\.)(youtube\.com|youtu\.be)$/.test(out.site) ? 'https://www.youtube.com/oembed?format=json&url=' : /(^|\.)tiktok\.com$/.test(out.site) ? 'https://www.tiktok.com/oembed?url=' : null; let img = '';
    if (oe) { const j = await (await get(env, oe + encodeURIComponent(url))).json().catch(() => null); if (j) { out.title = cut(j.title, 400); out.desc = j.author_name ? 'By ' + j.author_name : ''; img = j.thumbnail_url || ''; } }
    if (!out.title) {
      const r = await get(env, url), ty = r.headers.get('content-type') || '';
      if (/^image\//.test(ty)) { const b = await r.arrayBuffer(); if (b.byteLength < 4e6) out.pic = { media_type: ty.split(';')[0], data: b64(b) }; }
      else if (/html/.test(ty)) {
        const h = (await r.text()).slice(0, 900000); out.title = cut(meta(h, 'og:title') || un((h.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1]), 300); out.desc = cut(meta(h, 'og:description') || meta(h, 'description'), 900); img = meta(h, 'og:image');
        const price = meta(h, 'product:price:amount') || meta(h, 'og:price:amount'); if (price) out.desc += ` (price ${price} ${meta(h, 'product:price:currency') || meta(h, 'og:price:currency')})`;
        out.words = cut(un(h.replace(/<(script|style|nav|header|footer|svg|noscript)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ')), 7000);
      }
    }
    img = okUrl(img); if (img && !out.pic) { const r = await get(env, img, 6000), ty = (r.headers.get('content-type') || '').split(';')[0]; if (r.ok && /^image\/(jpeg|png|webp|gif)$/.test(ty)) { const b = await r.arrayBuffer(); if (b.byteLength < 4e6) out.pic = { media_type: ty, data: b64(b) }; } }
  } catch {}
  out.thin = !out.pic && (out.title + out.desc).length < 30 || /^(instagram|tiktok|log ?in|facebook)/i.test(out.title) && !out.desc;
  return out;
}
