// Exceptions (25-26 Dec 2026) against `wrangler dev` + test/mock.mjs. Needs no particular seed. Run: node test/exception.mjs
import crypto from 'crypto';
const W = 'http://127.0.0.1:8787', M = 'http://127.0.0.1:9999';
const secret = crypto.createHash('sha256').update('tg:123:abc').digest('hex').slice(0, 48);
let uid = 1000; const results = []; let fails = 0;
const check = (name, cond, extra = '') => { results.push((cond ? 'PASS ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); if (!cond) fails++; };
process.on('uncaughtException', e => { console.log(results.join('\n')); console.log('\nCRASHED: ' + (e.stack || e)); process.exit(1); });
const mcp = async (method, params, id = 1) => (await (await fetch(W + '/mcp', { method: 'POST', headers: { authorization: 'Bearer testkey', 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id, method, params }) })).json());
const tool = async (name, args) => { const r = await mcp('tools/call', { name, arguments: args }); if (r.result?.isError) throw new Error(name + ': ' + r.result.content[0].text); return r.result.structuredContent; };
const tgSend = async (message) => fetch(W + '/telegram', { method: 'POST', headers: { 'x-telegram-bot-api-secret-token': secret, 'content-type': 'application/json' }, body: JSON.stringify({ update_id: ++uid, message: { message_id: uid, from: { id: 5016806156 }, chat: { id: 5016806156 }, date: 0, ...message } }) });
const tgCb = async (data) => fetch(W + '/telegram', { method: 'POST', headers: { 'x-telegram-bot-api-secret-token': secret, 'content-type': 'application/json' }, body: JSON.stringify({ update_id: ++uid, callback_query: { id: 'cb' + uid, from: { id: 5016806156 }, data, message: { message_id: 5 } } }) });
const calls = async () => (await (await fetch(M + '/calls')).json());
const reset = () => fetch(M + '/reset');
const lastMsg = async () => { const c = (await calls()).filter(x => x.api === 'tg' && x.method === 'sendMessage'); return c[c.length - 1]?.body; };

// Sam: Christmas is a day he won't track, and "away" implies a trip. /exception marks today as an exception (kind
// 'exception' on an away range, today only), the bot says so and keeps quiet, and /back ends it. /occasion still works.
const td = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(new Date());
const away0 = (await tool('get_snapshot', {})).config.away || { ranges: [] };
await tool('put_config', { id: 'away', doc: { ranges: [] } });
await reset(); await tgSend({ text: '/exception Christmas' }); let m = await lastMsg();
let A = (await tool('get_snapshot', {})).config.away.ranges;
check('/exception marks today, today only, as an exception with its note', /Exception: Christmas/.test(m?.text) && /Not tracking/.test(m?.text) && A.length === 1 && A[0].from === td && A[0].to === td && A[0].kind === 'exception' && A[0].note === 'Christmas', JSON.stringify({ t: m?.text, A }));
await reset(); await tgSend({ text: '/help' }); m = await lastMsg();
check('/help lists /exception', /\/exception/.test(m?.text || ''), (m?.text || '').slice(-200));
await reset(); await tgSend({ text: '/back' }); m = await lastMsg(); A = (await tool('get_snapshot', {})).config.away.ranges;
check('/back ends the exception', /Back/.test(m?.text) && !A.some(r => r.from <= td && (!r.to || td <= r.to)), JSON.stringify({ t: m?.text, A }));
await reset(); await tgSend({ text: '/away 3' }); A = (await tool('get_snapshot', {})).config.away.ranges;
check('/away still makes a trip, with no kind', A.length && A[A.length - 1].from === td && !A[A.length - 1].kind, JSON.stringify(A));
await reset(); await tgSend({ text: '/back' }); await reset(); await tgSend({ text: '/occasion' }); A = (await tool('get_snapshot', {})).config.away.ranges;
check('/occasion, the first name, still makes an exception', A.some(r => r.from === td && r.kind === 'exception'), JSON.stringify(A));
await tool('put_config', { id: 'away', doc: away0 });
console.log(results.join('\n')); console.log(fails ? fails + ' FAILED' : 'ALL PASSED');
