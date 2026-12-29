// Fat and carb guides (29 Dec 2026) against `wrangler dev` + test/mock.mjs, with made-up settings, foods and weights.
// Run: node test/macros.mjs
import crypto from 'crypto';
const W = 'http://127.0.0.1:8787', M = 'http://127.0.0.1:9999';
const secret = crypto.createHash('sha256').update('tg:123:abc').digest('hex').slice(0, 48);
// update ids unique per run: the bot drops one it has already seen
let uid = Date.now() % 1e9; const results = []; let fails = 0;
const check = (name, cond, extra = '') => { results.push((cond ? 'PASS ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); if (!cond) fails++; };
process.on('uncaughtException', e => { console.log(results.join('\n')); console.log('\nCRASHED: ' + (e.stack || e)); process.exit(1); });
const mcp = async (method, params, id = 1) => (await (await fetch(W + '/mcp', { method: 'POST', headers: { authorization: 'Bearer testkey', 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id, method, params }) })).json());
const tool = async (name, args) => { const r = await mcp('tools/call', { name, arguments: args }); if (r.result?.isError) throw new Error(name + ': ' + r.result.content[0].text); return r.result.structuredContent; };
const tgSend = async (message) => fetch(W + '/telegram', { method: 'POST', headers: { 'x-telegram-bot-api-secret-token': secret, 'content-type': 'application/json' }, body: JSON.stringify({ update_id: ++uid, message: { message_id: uid, from: { id: 5016806156 }, chat: { id: 5016806156 }, date: 0, ...message } }) });
const calls = async () => (await (await fetch(M + '/calls')).json());
const reset = () => fetch(M + '/reset');
const msgs = async () => (await calls()).filter(x => x.api === 'tg' && x.method === 'sendMessage').map(x => x.body?.text || '');
const td = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(new Date());
const dd = n => new Date(Date.parse(td) - n * 864e5).toISOString().slice(0, 10);

const snap = await tool('get_snapshot', {}), keep = { settings: snap.config.settings, library: snap.config.library };
// made-up person: 80 kg, 180 cm, 35, cut. Made-up guide: fat 60-70 g
await tool('put_config', { id: 'settings', doc: { height: 180, dob: '1991-06-01', sex: 'm', protPerKg: 2, phase: 'cut', mult: 1.5, adjust: 0, fatGuide: [60, 70] } });
await tool('put_config', { id: 'library', doc: { items: [
  { id: 'fry', n: 'Made-up fry-up', q: 1, u: 'serving', d: 1, m: [900, 50, 60, 65], tags: ['fat'] },
  { id: 'yog', n: 'Made-up protein yoghurt', q: 100, u: 'g', d: 150, m: [60, 10, 4, 0.5] },
  { id: 'rice', n: 'Made-up rice, cooked', q: 100, u: 'g', d: 200, m: [130, 2.7, 28, 0.3] },
  { id: 'banana', n: 'Banana', q: 1, u: 'serving', d: 1, m: [105, 1.3, 27, 0.4] },
  { id: 'cheese', n: 'Made-up cheddar', q: 100, u: 'g', d: 50, m: [416, 25, 0.1, 35], tags: ['fat'] },
  { id: 'nuts', n: 'Made-up peanuts', q: 100, u: 'g', d: 50, m: [590, 25, 10, 50] }] } });
for (const n of [6, 4, 2]) await tool('log_weight', { date: dd(n), weight_kg: 80 });
// the day starts empty: one fatty made-up meal (a library item, so it logs without a check) reaches the fat guide
await tool('put_day', { date: td, doc: { date: td, items: [] } }).catch(() => {});
await reset(); await tgSend({ text: 'fat guide test' }); let m = (await msgs()).join('\n---\n');
if (process.env.SHOW) console.log(m + '\n=====');
check('food reply (format B): the item on one line, the day, carbs and fat against their guides', /✅ <b>Made-up fry-up, 1×<\/b> · 900 kcal · 50 g P/.test(m) && /<b>Today<\/b> 900 \/ [\d,]+ kcal · 50 \/ \d+ g P/.test(m) && /Carbs 60 \/ ~\d+ g · Fat <b>65<\/b> \/ 60–70 g/.test(m), m.slice(-500));
check('fat guide reached: Close the day, with what is left', /<b>Close the day<\/b> · [\d,]+ kcal, 5 g fat left/.test(m), m.slice(-500));
check('the closers skip fatty foods (fat tag) and anything past the fat guide', !/cheddar|peanuts/i.test(m) && /rice|yoghurt|banana/i.test(m), m.slice(-400));
check('one line per open macro: protein leads with the yoghurt, carbs with the banana; the second choices folded', /🍗 [^\n]*yoghurt · <b>\+15 g P<\/b>/i.test(m) && /🍚 Banana · <b>\+27 g C<\/b>/.test(m) && /<blockquote expandable><b>More options<\/b>\n[^<]*rice/i.test(m), m.slice(-400));
// the 21:00 nudge closes the day on the macros still open
await reset(); await fetch(W + '/__test/hourly?t=' + td + 'T21:05:00Z'); m = (await msgs()).join('\n---\n');
if (process.env.SHOW) console.log(m + '\n=====');
check('21:00 (format B): Closing today, the day against the guides, then Close the day', /🍽 <b>Closing today<\/b>\n<b>Today<\/b>/.test(m) && /Carbs 60 \/ ~\d+ g · Fat <b>65<\/b> \/ 60–70 g/.test(m) && /<b>Close the day<\/b>/.test(m) && /🍚 Banana/.test(m), m.slice(0, 500));
// the day card (/today) shows carbs and fat against the guides once, not a second plain line as well
await reset(); await tgSend({ text: 'summary of today test' }); m = (await msgs()).join('\n---\n');
check('day card: one carbs-and-fat line, against the guides, and Close the day once', (m.match(/Carbs /g) || []).length === 1 && /60–70 g/.test(m) && (m.match(/Close the day/g) || []).length === 1, m.slice(0, 500));
// without a fat guide nothing changes: no guide line, the protein tip as before
await tool('put_config', { id: 'settings', doc: { height: 180, dob: '1991-06-01', sex: 'm', protPerKg: 2, phase: 'cut', mult: 1.5, adjust: 0 } });
await reset(); await tgSend({ text: 'fat guide test' }); m = (await msgs()).join('\n---\n');
check('no fatGuide in settings: no guide line, no Close the day; what is left instead', !/60–70/.test(m) && !/Close the day/.test(m) && /<b>Left<\/b> [\d,]+ kcal · \d+ g P/.test(m), m.slice(-300));
await tool('put_config', { id: 'settings', doc: keep.settings || {} }); await tool('put_config', { id: 'library', doc: keep.library || { items: [] } });
console.log(results.join('\n')); console.log(fails ? fails + ' FAILED' : 'ALL PASSED');
