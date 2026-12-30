// Stand-ins for Telegram, Claude, Whisper and the web, all made up.
import http from 'http';
const calls = []; let mid = 100, fail = 0; const J = (r, o, s = 200) => { r.writeHead(s, { 'content-type': 'application/json' }); r.end(JSON.stringify(o)); };
function reply(b) {
  const u = b.messages[0].content, t = u.filter(p => p.type === 'text').map(p => p.text).join('\n'), pics = u.filter(p => p.type === 'image').length, id = (re => (b.system.match(re) || [])[1]);
  if (/You find clothes/.test(b.system)) return { pieces: [{ i: 0, sure: 'exact', n: 'Wool overcoat, Maker', links: [{ t: 'Maker coat', p: '£300', u: 'https://shop.example/coat', x: true }, { t: 'x', u: 'http://no' }] }, { i: 1, sure: 'similar', n: 'ignored', links: [{ t: 'Trousers', u: 'https://shop.example/t' }] }] };
  if (/outfit inspiration/i.test(t)) return { items: [{ list: 'look', title: 'Long black coat', sum: 'All black, long coat.', tags: ['all black'], project: 'wardrobe', pieces: [{ n: 'Black overcoat', sure: 'similar', box: [0.1, 0.2, 0.6, 0.9] }, { n: 'Wide trousers', d: 'wool' }] }], reply: '' };
  if (/magnesium/.test(t)) return { items: [{ list: 'buy', title: 'Magnesium' }], changes: [], reply: '' };
  if (/false claim/.test(t)) return { items: [], reply: 'Added it to your shopping list.' };
  if (/slips through/.test(t)) return { items: [], reply: '' };
  if (/mystery/.test(t)) return { items: [], reply: 'Nice coat. Does it fall below the knee?' };
  if (/did the late thing/.test(t)) return { items: [], steps: [{ p: 'wardrobe', s: 's1' }, { p: 'wardrobe', s: 'nope' }] };
  if (/boom/.test(t) && fail-- > 0) return { __s: 400, body: { error: { message: 'made up failure' } } };
  if (/He chose: Find a cheaper/.test(t)) return { items: [{ list: 'want', title: 'Test boots', sum: 'Cheaper pair found.', read: 'Pair A.\n\n- one\n- two', links: [{ t: 'Shop', u: 'https://shop.example/a' }] }], reply: 'Found one for less.' };
  if (/cool pair of boots/.test(t)) return { items: [{ list: 'want', title: 'Test boots', sum: 'About £400 new.', project: 'wardrobe', links: [{ t: 'Shop', u: 'https://shop.example/b' }, { t: 'bad', u: 'javascript:alert(1)' }], ask: { q: 'What next?', options: ['Find a cheaper pair', 'Keep for spring'] } }], reply: 'Added to the wish list. pics=' + pics + (/About boots/.test(t) ? ' link' : '') };
  if (/obstacle/.test(t)) return { items: [{ list: 'learn', title: 'The obstacle is the way', sum: 'A line from the Stoics.', read: 'It means <b>this</b> & that.', project: 'nope' }], reply: 'One to read later.' };
  if (/creatine/.test(t)) return { items: [{ list: 'buy', title: 'Creatine', every: 60, mins: 3 }], reply: 'On the shopping list.' };
  if (/dentist/.test(t)) return { items: [{ list: 'event', title: 'Dentist', event: { t: 'Dentist', start: '2099-01-10T09:00:00', end: '2099-01-10T09:30:00', l: 'Clapham' } }, { list: 'todo', title: 'Find the referral letter', due: '2099-01-09', remind: '2099-01-09T18:00' }], reply: 'Both noted.' };
  if (/bought the creatine/i.test(t)) return { items: [], changes: [], reply: 'x' };
  if (/got it in/.test(t)) return { items: [], changes: [{ id: id(/^(\w+) \| buy/m), done: true }], reply: 'Good.' };
  if (/what’s on/.test(t)) return { items: [], reply: 'Ctx ' + /Made up project/.test(b.system) };
  return { items: [{ list: 'idea', title: 'Seen ' + pics, sum: t.slice(0, 200) }], reply: 'Kept.' };
}
http.createServer((q, r) => { const c = []; q.on('data', x => c.push(x)); q.on('end', () => { const raw = Buffer.concat(c).toString(); let b = null; try { b = JSON.parse(raw); } catch {}
  if (q.url === '/calls') return J(r, calls); if (q.url === '/reset') { calls.length = 0; return J(r, {}); } if (q.url === '/fail') { fail = 1; return J(r, {}); }
  if (q.url.startsWith('/v1/messages')) { calls.push({ api: 'claude', b }); const o = reply(b); if (o.__s) return J(r, o.body, o.__s); return J(r, { content: [{ type: 'server_tool_use', id: 'x', name: 'web_search', input: {} }, { type: 'text', text: '```json\n' + JSON.stringify(o) + '\n```' }], stop_reason: 'end_turn' }); }
  if (q.url.startsWith('/ai/')) return J(r, { text: ' the obstacle is the way ' });
  if (q.url.startsWith('/web/')) { const u = decodeURIComponent(q.url.slice(5)); calls.push({ api: 'web', u }); if (/\.jpg/.test(u)) { r.writeHead(200, { 'content-type': 'image/jpeg' }); return r.end(Buffer.from([255, 216, 255, 1])); } r.writeHead(200, { 'content-type': 'text/html' }); return r.end('<title>Login</title><meta property="og:title" content="About boots &amp; more"><meta property="og:image" content="https://x.example/a.jpg"><script>bad()</script><p>Body</p>'); }
  if (q.url.startsWith('/file/')) { r.writeHead(200, { 'content-type': 'image/jpeg' }); return r.end(Buffer.from([255, 216, 255, 224, 1, 2])); }
  const m = q.url.match(/^\/bot[^/]+\/(\w+)/); if (m) { calls.push({ api: 'tg', m: m[1], b }); return J(r, { ok: true, result: m[1] === 'getFile' ? { file_path: 'a/file_1.jpg' } : m[1] === 'getMe' ? { username: 'zet_test_bot' } : { message_id: ++mid } }); } J(r, {}, 404); }); }).listen(9998, () => console.log('mock'));
