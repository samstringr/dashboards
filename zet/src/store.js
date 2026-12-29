/* Zet · store.js
   items: everything Sam sends, one JSON document each. The original (raw text, picture, link) is written before any thinking
   happens, so nothing he sends can be lost if Claude or the network fails.
   {id, at, src, raw, url, img, list, title, sum, read, links, project, due, mins, urgent, remind, event, ask, did, state, updated}
   list:  want (wish list) | buy (shopping) | learn (to read, kept as a library) | idea | todo | event
   state: raw (saved, not thought about yet) | wait (needs his say) | new (something to read) | kept | done | gone
   kv: context pushed by the Zettel page, the running conversation, error log. */
let ready = false;
export async function ensureSchema(env) {
  if (ready) return;
  await env.DB.batch([
    env.DB.prepare('CREATE TABLE IF NOT EXISTS items (id TEXT PRIMARY KEY, state TEXT NOT NULL, doc TEXT NOT NULL, updated INTEGER NOT NULL)'),
    env.DB.prepare('CREATE INDEX IF NOT EXISTS items_updated ON items (updated)'),
    env.DB.prepare('CREATE TABLE IF NOT EXISTS pics (id TEXT PRIMARY KEY, mime TEXT, data TEXT)'),
    env.DB.prepare('CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT, updated INTEGER)'),
    env.DB.prepare('CREATE TABLE IF NOT EXISTS seen (update_id INTEGER PRIMARY KEY, at INTEGER)')
  ]);
  ready = true;
}
export async function getItem(env, id) { const r = await env.DB.prepare('SELECT doc FROM items WHERE id = ?').bind(id).first(); return r ? JSON.parse(r.doc) : null; }
export async function putItem(env, it) {
  it.updated = Math.max(Date.now(), (it.updated || 0) + 1);
  await env.DB.prepare('INSERT INTO items (id, state, doc, updated) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET state = excluded.state, doc = excluded.doc, updated = excluded.updated').bind(it.id, it.state, JSON.stringify(it), it.updated).run();
  return it;
}
export async function listItems(env, { since = 0, states, limit = 400 } = {}) {
  const q = states ? ` AND state IN (${states.map(() => '?').join(',')})` : '';
  const { results } = await env.DB.prepare(`SELECT doc FROM items WHERE updated > ?${q} ORDER BY updated DESC LIMIT ?`).bind(since, ...(states || []), limit).all();
  return results.map(r => JSON.parse(r.doc));
}
export const putPic = (env, id, p) => env.DB.prepare('INSERT OR REPLACE INTO pics (id, mime, data) VALUES (?, ?, ?)').bind(id, p.media_type, p.data).run();
export async function getPic(env, id) { const r = await env.DB.prepare('SELECT mime, data FROM pics WHERE id = ?').bind(id).first(); return r ? { media_type: r.mime, data: r.data } : null; }
export async function getKV(env, k) { const r = await env.DB.prepare('SELECT v FROM kv WHERE k = ?').bind(k).first(); return r ? JSON.parse(r.v) : null; }
export const setKV = (env, k, v) => env.DB.prepare('INSERT INTO kv (k, v, updated) VALUES (?, ?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v, updated = excluded.updated').bind(k, JSON.stringify(v), Date.now()).run();
export async function logError(env, e, what) { const l = (await getKV(env, 'errlog')) || []; l.unshift({ at: new Date().toISOString(), error: String(e?.message || e).slice(0, 300), ...(what ? { what: String(what).slice(0, 200) } : {}) }); await setKV(env, 'errlog', l.slice(0, 20)); }
