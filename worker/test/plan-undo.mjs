// Plan-change undo (23 Dec 2026) against `wrangler dev` + test/mock.mjs. Needs no particular seed: it brings its own plan. Run: node test/plan-undo.mjs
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

// Sam tapped "Yes, change the plan" by mistake after a short session. Three ways back: /undo while it's the last thing
// done, the ↩️ Undo on the ✅ message (even after something else is logged), and /undoplan.
const plan = { name: 'Test plan', note: 'Made-up plan for this test.', start: '2026-11-01', status: 'active', perWeek: 4, sessions: [
  { code: 'Ps', name: 'Push', ex: [{ n: 'Flat DB press', opener: '30 kg (12, 10 on 1 Nov)', reps: '8-12', rest: 3, rpe: 9, sets: 2 }, { n: 'Pec deck', opener: '45 kg', reps: '8-12', rest: 2, rpe: 10, sets: 2 }] }] };
await tool('put_config', { id: 'plan', doc: plan });
const ps = async () => (await tool('get_snapshot', {})).config.plan;
const swap = async () => {   // log a session with a lift that isn't in the plan, accept the offer to change the plan
  await reset(); await tgSend({ text: 'WORKOUT SWAP\nSmith machine chest press: 40x8, 40x7' });
  const tok = (await lastMsg())?.reply_markup?.inline_keyboard?.[0]?.[0]?.callback_data || '';
  await reset(); await tgCb(tok); return lastMsg();
};
let m = await swap(), p = await ps();
check('swap applied, and the ✅ message carries an ↩️ Undo', /Plan updated/.test(m?.text) && p.sessions[0].ex[0].n === 'Smith machine chest press' && /pu:/.test(JSON.stringify(m?.reply_markup || {})), JSON.stringify({ t: m?.text, n: p.sessions[0].ex[0].n }));
await reset(); await tgSend({ text: '/undo' }); m = await lastMsg(); p = await ps();
check('/undo right after puts the exercise back as it was (opener too) and the note', /Plan change undone/.test(m?.text) && JSON.stringify(p.sessions[0].ex[0]) === JSON.stringify(plan.sessions[0].ex[0]) && p.note === plan.note, JSON.stringify({ t: m?.text, e: p.sessions[0].ex[0], note: p.note }));
m = await swap(); const pu = JSON.stringify(m?.reply_markup || {}).match(/pu:[a-z0-9]+/)?.[0];
await reset(); await tgSend({ text: '80.1 kg 15%' });   // a weigh-in (the mock's made-up reading) is now the last thing done
await reset(); await tgCb(pu); m = await lastMsg(); p = await ps();
check('its ↩️ Undo still works after something else was logged', /Plan change undone/.test(m?.text) && JSON.stringify(p.sessions) === JSON.stringify(plan.sessions) && p.note === plan.note, JSON.stringify({ t: m?.text }));
await reset(); await tgSend({ text: '/undoplan' }); m = await lastMsg();
check('/undoplan with nothing to undo says so', /Nothing to undo on the plan/.test(m?.text), m?.text);
m = await swap(); await reset(); await tgSend({ text: '/undoplan' }); m = await lastMsg(); p = await ps();
check('/undoplan undoes the last plan change', /Plan change undone/.test(m?.text) && JSON.stringify(p.sessions) === JSON.stringify(plan.sessions), m?.text);
// a change made on the dashboard after the swap is kept: only the swapped exercise goes back
m = await swap(); const pu2 = JSON.stringify(m?.reply_markup || {}).match(/pu:[a-z0-9]+/)?.[0];
p = await ps(); p.sessions[0].ex[1].sets = 3; await tool('put_config', { id: 'plan', doc: p });
await reset(); await tgCb(pu2); p = await ps();
check('only the swapped exercise goes back; a later edit stays', p.sessions[0].ex[0].n === 'Flat DB press' && p.sessions[0].ex[1].sets === 3, JSON.stringify(p.sessions[0].ex.map(e => [e.n, e.sets])));
console.log(results.join('\n')); console.log(fails ? fails + ' FAILED' : 'ALL PASSED');
