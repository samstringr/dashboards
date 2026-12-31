// Mesocycle block check and the plan's restartAt (29 Dec 2026) against `wrangler dev` + test/mock.mjs.
// Made-up plan, lifts and loads. Run on a fresh database: node test/block.mjs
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

const plan0 = (await tool('get_snapshot', {})).config.plan;
const S = (code, name, ex) => ({ code, name, ex: ex.map(n => ({ n, sets: 2, reps: '8-12', rpe: 10 })) });
const plan = { name: 'Made-up block 01 — A · B · C · D', goal: 'hypertrophy', perWeek: 4, length: 28, deloadEvery: 28, start: dd(31), status: 'active',
  sessions: [S('A', 'Day A', ['Made-up press', 'Made-up curl']), S('B', 'Day B', ['Made-up row']), S('C', 'Day C', ['Made-up squat']), S('D', 'Day D', ['Made-up raise'])] };
await tool('put_config', { id: 'plan', doc: plan });
// 18 sessions over the 30 days before today, A B C D in turn: the press rises every time; the curl rose once, then flat for its last 3 sessions
const codes = ['A', 'B', 'C', 'D']; let a = 0;
for (let i = 0; i < 18; i++) {
  const code = codes[i % 4], date = dd(30 - Math.round(i * 29 / 17));
  const ex = code === 'A' ? [{ name: 'Made-up press', sets: [{ kg: 20 + a * 2, reps: 10 }] }, { name: 'Made-up curl', sets: [{ kg: a < 1 ? 10 : 12, reps: 10 }] }]
    : [{ name: code === 'B' ? 'Made-up row' : code === 'C' ? 'Made-up squat' : 'Made-up raise', sets: [{ kg: 30 + i, reps: 10 }] }];
  if (code === 'A') a++;
  await tool('log_workout', { date, kind: 'gym', label: code + ' · Day ' + code, planCode: code, exercises: ex });
}
await reset(); await tgSend({ text: '/review' }); let m = (await msgs()).join('\n---\n');
if (process.env.SHOW) console.log(m);
check('weekly review (format B): block line with session count and the deload countdown', /🧱 Session 18 of 28 · deload in 6/.test(m), m.slice(0, 600));
check('weekly review: the stalled lift named, with what the next block does about it', /No new best in 3 sessions: Made-up curl/.test(m) && /next block/.test(m), m.slice(0, 900));
check('weekly review: within 8 sessions of the deload it says what the next mesocycle keeps and changes', /Deload in 6 sessions/.test(m) && /then the next mesocycle/.test(m), m.slice(0, 900));
// the last session logged was B (session 18), so the next would be C; restartAt from today starts again at A
await reset(); await tgSend({ text: '/workout' }); m = (await msgs()).join('\n');
check('without restartAt the rotation carries on: C after B', /<b>C · Day C<\/b>\n<i>Session 19 of 28/.test(m), m.slice(0, 200));
check('workout (format B): one line per lift with its sets and the target in bold, details folded, the numbered template last', /\n1\. Made-up squat — 2 sets · <b>[^<]+<\/b>/.test(m) && /<blockquote expandable><b>Sets, rest and last time<\/b>/.test(m) && /<pre>WORKOUT C\n1\. Made-up squat: <\/pre>/.test(m), m.slice(0, 600));
await tool('put_config', { id: 'plan', doc: { ...plan, restartAt: td } });
await reset(); await tgSend({ text: '/workout' }); m = (await msgs()).join('\n');
check('restartAt today: the rotation starts again at the first day, the count carries on', /<b>A · Day A<\/b>\n<i>Session 19 of 28/.test(m), m.slice(0, 200));
// 31 Dec 2026: a filled-in template comes back with its numbers; the stored exercise has its name without the number
await reset(); await tgSend({ text: 'WORKOUT NUMBERED\n1. Made-up squat: 50x10, 50x9' }); await new Promise(r => setTimeout(r, 300));
{ const day = (await tool('get_snapshot', {})).days.find(d => d.date === td), w = (day?.workouts || []).find(x => x.planCode === 'C' && x.date === td) || (day?.workouts || []).slice(-1)[0];
  check('numbered template: "1. " is not kept in the exercise name', w && w.ex && w.ex[0] && w.ex[0].n === 'Made-up squat', JSON.stringify(w && w.ex).slice(0, 200)); }
if (plan0) await tool('put_config', { id: 'plan', doc: plan0 });
console.log(results.join('\n')); console.log(fails ? fails + ' FAILED' : 'ALL PASSED');
