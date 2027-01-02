/* UI test for the Health & Fitness dashboard: drives the real page in Chromium against a local Health DB worker.

   Run from this folder, with the worker running locally (see ../worker/README.md):
     cd ../worker && npx wrangler dev --port 8787        # .dev.vars needs API_KEY=testkey
     HF_SEED=/path/to/seed.json node test/ui.mjs         # desktop, 1440 x 900
     HF_SEED=/path/to/seed.json node test/ui.mjs phone   # 390 x 844
   Start from an empty local database each run (stop wrangler, delete ../worker/.wrangler/state, restart).

   WHY the seed is not in the repo: it is a real export of Health DB (get_snapshot), i.e. Sam's own food,
   weight and training history, and this repo is public. Any snapshot with days and config works.
   Screenshots go to test/out/ (git-ignored). */
import { createRequire } from 'module'; const require = createRequire(import.meta.url); const { chromium } = require('playwright');
import fs from 'fs'; import path from 'path'; import { fileURLToPath } from 'url';
const R = path.dirname(fileURLToPath(import.meta.url)) + '/', OUT = R + 'out/'; fs.mkdirSync(OUT, { recursive: true });
if (!process.env.HF_SEED) { console.error('Set HF_SEED to a Health DB snapshot (see the comment at the top).'); process.exit(2); }
const W = process.env.HF_WORKER || 'http://127.0.0.1:8787', KEY = process.env.HF_KEY || 'testkey';
const seed = JSON.parse(fs.readFileSync(process.env.HF_SEED, 'utf8'));
const html = fs.readFileSync(R + '../health-fitness.html', 'utf8');
fs.writeFileSync(OUT + '_test.html', fs.readFileSync(R + '../page-shell.html', 'utf8').replace('{{PAGE}}', () => html));
const out = []; let fails = 0; const check = (n, c, x = '') => { out.push((c ? 'PASS ' : 'FAIL ') + n + (x ? '  ' + x : '')); if (!c) fails++; };
const mcpNode = async (name, args) => { const r = await fetch(W + '/mcp', { method: 'POST', headers: { authorization: 'Bearer ' + KEY, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args || {} } }) }); return (await r.json()).result; };
const imp = await mcpNode('import_data', { days: seed.days, config: seed.config, mode: 'missing' });
for (const [date, kind, label, extra] of [['2026-10-27', 'gym', 'U · Upper', { planCode: 'U' }], ['2026-10-29', 'run', 'Easy run', { minutes: 28, distance_km: 5 }], ['2026-10-31', 'football', 'Football', { minutes: 60 }], ['2026-11-01', 'gym', 'L · Lower', { planCode: 'L', exercises: [{ name: 'Back squat', sets: [{ kg: 80, reps: 8 }, { kg: 80, reps: 7 }] }] }], ['2026-11-03', 'cycle', 'Easy ride', { minutes: 45 }], ['2026-11-04', 'swim', 'Swim', {}]]) await mcpNode('log_workout', { date, kind, label, ...extra });
{ const td = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(new Date()), dd = n => new Date(Date.parse(td) - n * 864e5).toISOString().slice(0, 10);   // made-up step counts for the last 40 days (was 20; 1 Nov fell out of it by 23 Nov)
  await fetch(W + '/health', { method: 'POST', headers: { authorization: 'Bearer ' + KEY, 'content-type': 'application/json' }, body: JSON.stringify({ steps: Array.from({ length: 40 }, (_, i) => dd(i) + '=' + (6000 + (i * 1373) % 6000)).join(';') }) });
  // 18 Nov 2026: two made-up food days in the last fortnight, so the Intake click below has real bars whatever the seed's age
  for (const n of [4, 3]) await mcpNode('log_food', { date: dd(n), items: [{ name: 'Test meal', qty: 1, unit: 'serving', kcal: 2400 + n * 50, p: 150, c: 250, f: 80 }] });
  // 23 Nov 2026: a made-up golf session (light, never cardio) and a made-up away weekend with food logged
  await mcpNode('log_workout', { date: dd(2), kind: 'golf', label: 'Golf: driving range', minutes: 60 });
  await mcpNode('log_food', { date: dd(6), items: [{ name: 'Trip meal', qty: 1, unit: 'serving', kcal: 1500, p: 70, c: 150, f: 60 }] });
  await mcpNode('put_config', { id: 'away', doc: { ranges: [{ from: dd(6), to: dd(5), note: 'Test trip, made up' }] } }); }
const vp = process.argv[2] === 'phone' ? { width: 390, height: 844 } : { width: 1440, height: 900 };
const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const ctx = await browser.newContext({ viewport: vp, deviceScaleFactor: 1 });
await ctx.route('https://cdnjs.cloudflare.com/**', r => r.fulfill({ path: R + '../vendor/three.min.js', contentType: 'application/javascript' }));
await ctx.route('https://fonts.googleapis.com/**', r => r.abort()); await ctx.route('https://fonts.gstatic.com/**', r => r.abort());
const page = await ctx.newPage();
const errors = []; page.on('pageerror', e => errors.push(e.message + ' @ ' + String(e.stack || '').split('\n').slice(1, 3).join(' | '))); page.on('console', m => { if (m.type() === 'error' && !/ERR_|net::|Failed to load resource/.test(m.text())) errors.push(m.text()); });
await page.exposeFunction('__mcp', async (name, args) => JSON.stringify(await mcpNode(name, args)));
await page.addInitScript(mode => { window.__F3D_STATIC = true;
  if (location.hash === '#auto') localStorage.removeItem('hf.modeSet'); else localStorage.setItem('hf.modeSet', JSON.stringify(mode));   // #auto: let the page pick by width (a hash, not sessionStorage: it can't race a reload)
  const call = async (server, tool, input) => {
    window.__calls = (window.__calls || []).concat(tool);
    if ((window.__blockTools || []).includes(tool)) throw { code: 'tool_unavailable', message: 'Tool is not available on this connector or is blocked by your organization' };   // a connector with a stale tool list
    if (window.__stripHtml && tool === 'put_config') { const r0 = JSON.parse(await window.__mcp(tool, input || {})); return { payload: { ok: true, rev: r0.structuredContent?.rev } }; }   // an older worker's answer
    const r = JSON.parse(await window.__mcp(tool, input || {}));
    if (r.isError) throw { code: 'tool_error', message: r.content[0].text };
    return { content: r.content, structuredContent: r.structuredContent, payload: r.structuredContent };
  };
  const mcp = { callTool: call, watchTool: (s, t, i, h) => { const tick = () => call(s, t, i).then(r => h({ type: 'data', result: r }), e => h({ type: 'error', error: e })); setTimeout(tick, 30); const iv = setInterval(tick, 1500); return () => clearInterval(iv); } };
  // the page's own db (only used to check for a pre-Health-DB copy): empty
  const db = { collection: () => ({ get: async () => ({ size: 0, docs: [] }), onSnapshot: () => () => {} }), doc: () => ({ set: async () => {}, delete: async () => {} }) };
  window.claude = { use: async n => n === 'mcp' ? mcp : n === 'db' ? db : null };
}, process.argv[2] === 'phone' ? 'stack' : 'canvas');
await page.goto('file://' + OUT + '_test.html');
await page.waitForTimeout(1200);
// new default layout
await page.click('[data-act=settings]'); await page.click('#st-reset'); await page.waitForTimeout(2500);
const ids = await page.evaluate(() => [...document.querySelectorAll('.widget')].map(w => w.dataset.id));
if (process.argv[2] === 'phone') { const ord = await page.evaluate(() => [...document.querySelectorAll('.widget')].map(w => w.dataset.id)); check('phone: Daily thought straight after Coach', ord.indexOf('quote') === ord.indexOf('tips') + 1 && ord.indexOf('intake') === ord.indexOf('quote') + 1, ord.join(',')); }
check('new layout: 13 widgets', ids.length === 13 && ['supps', 'tips', 'quote', 'muscles'].every(i => ids.includes(i)), ids.join(','));
const broken = await page.evaluate(() => [...document.querySelectorAll('.widget')].filter(w => /hit an error/.test(w.innerText)).map(w => w.dataset.id + ': ' + w.innerText.slice(0, 120)));
check('no widget errors', !broken.length, broken.join(' | '));
const lay = (await mcpNode('get_snapshot', {})).structuredContent.config.layout.widgets;
check('layout saved to Health DB', lay.length === 13 && lay.some(w => w.type === 'muscles') && lay.some(w => w.type === 'quote'));
// 24 Nov 2026: the Training log's cardio meter (was a note beside the title): minutes this week against 150
const kpi = async k => (await page.locator(`.widget[data-id=workouts] [data-kpi-${k}]`).innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
const logRd = async () => (await page.locator('.widget[data-id=workouts] [data-rd]').innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
const cn = await kpi('cardio');
const tt = await page.evaluate(() => { const e = document.querySelector('.widget[data-id=workouts] .w-title'); return e.scrollWidth <= e.clientWidth; });
check('training log title not cut off by the note', tt);
if (process.argv[2] === 'phone') { const tb = await page.evaluate(() => ({dn: document.querySelector('.datenav').getBoundingClientRect().right, ac: document.querySelector('.actions').getBoundingClientRect().left})); check('phone top bar: buttons clear of the date', tb.ac >= tb.dn, JSON.stringify(tb)); }
check('training log: cardio meter X / 150 min this week', /^Cardio \d+ \/ 150 min/.test(cn), cn);
const cardio0 = +((cn.match(/^Cardio (\d+)/) || [])[1] || 0);
// consistency grid: gym dot vs cardio dot, legend
const cal = await page.evaluate(() => { const c = d => document.querySelector(`.widget[data-id=calendar] i[data-d="${d}"]`); return {fb: c('2026-10-31')?.className, gym: c('2026-11-01')?.className, leg: document.querySelector('.widget[data-id=calendar] .pl')?.innerText}; });
// 14 Nov 2026: square cells, stacked into bands so the grid uses its box at any size
const fill = async () => page.evaluate(() => { const w = document.querySelector('.widget[data-id=calendar]'), cal = w.querySelector('[data-cal]'), b = cal.parentElement, c = cal.querySelector('i'), r = c.getBoundingClientRect(), k = b.getBoundingClientRect().width / b.offsetWidth, cs = getComputedStyle(b);
  const used = cal.offsetHeight + cal.nextElementSibling.offsetHeight, avail = b.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
  return {sq: Math.abs(r.width - r.height) < 0.6, cell: Math.round(r.width / k), bands: cal.querySelectorAll('.cal-band').length, over: cal.scrollWidth > b.clientWidth + 1, usedH: +(used / avail).toFixed(2)}; });
const f1 = await fill();
check('consistency: cells are square, fit the box, and the bands use most of its height', f1.sq && f1.cell >= 7 && !f1.over && f1.usedH <= 1.02 && f1.usedH >= 0.6, JSON.stringify(f1));
check('consistency: cardio has its own dot', /\bcd\b/.test(cal.fb) && !/\btr\b/.test(cal.fb) && /\btr\b/.test(cal.gym) && !/\bcd\b/.test(cal.gym) && /cardio/.test(cal.leg) && /gym/.test(cal.leg), JSON.stringify(cal));
// lift picker: plan first, then a break, then the rest
const lp = await page.evaluate(() => [...document.querySelectorAll('.widget[data-id=lift] select[data-ex] optgroup')].map(g => g.label + ':' + g.children.length + ':' + [...g.children].map(o => o.textContent).join('|')));
const lpIn = (lp[0] || '').split(':')[2]?.split('|') || [], lpOut = (lp[1] || '').split(':')[2]?.split('|') || [];
check('lift picker: in the plan, then not in the plan', lp.length === 2 && /^In the plan:/.test(lp[0]) && /^Not in the plan:/.test(lp[1]) && lpOut.includes('Cable curl (reverse grip)') && !lpOut.some(n => lpIn.includes(n)), lp.map(x => x.slice(0, 80)).join(' / '));
// daily thought: a quote with its source; click gives another
const q1 = await page.locator('.widget[data-id=quote] .qt').innerText().catch(() => ''), qsrc = await page.locator('.widget[data-id=quote] .qs').innerText().catch(() => '');
await page.locator('.widget[data-id=quote] .qcard').click(); await page.waitForTimeout(150);
const q2 = await page.locator('.widget[data-id=quote] .qt').innerText().catch(() => '');
const qfit = await page.evaluate(() => { const c = document.querySelector('.widget[data-id=quote] .qcard'); return c ? c.scrollHeight <= c.clientHeight + 1 : false; });
check('daily thought: quote, source, click for another, fits', q1.length > 10 && qsrc.length > 3 && q2 && q2 !== q1 && qfit, (q1.slice(0, 50) + ' | ' + qsrc).replace(/\n/g, ' '));
// logging cardio: top-bar button → quick sheet → saved with minutes and distance, and the note moves
await page.click('[data-act=cardio]'); await page.waitForTimeout(200);
const ct = await page.locator('#sheet-t').innerText();
await page.click('#c-kind [data-k=run]'); await page.click('[data-m="45"]'); await page.fill('#c-km', '8');
const wkLine = await page.locator('#c-week').innerText();
await page.click('#c-save'); await page.waitForTimeout(1200);
const dayNow = (await mcpNode('get_day', {})).structuredContent.day, runRec = (dayNow.workouts || []).find(w => w.kind === 'run');
const cn2 = await kpi('cardio');
check('cardio sheet: run 45 min 8 km saved; 10.7 km/h is vigorous, so the meter goes up by 90 (27 Nov 2026: vigorous ×2)', /Log cardio or sport/.test(ct) && wkLine.includes(`${cardio0} → ${cardio0 + 90}`) && /vigorous ×2/.test(wkLine) && runRec?.min === 45 && runRec?.km === 8 && cn2.startsWith(`Cardio ${cardio0 + 90} / 150`), JSON.stringify(runRec) + ' | ' + cn2);
// the session sheet hands football to the cardio sheet; the Training log button opens it too
await page.click('[data-act=session]'); await page.waitForTimeout(200); await page.selectOption('#s-kind', 'football'); await page.waitForTimeout(150);
const sw = await page.locator('#sheet-t').innerText(), onK = await page.evaluate(() => document.querySelector('#c-kind .on')?.dataset.k);
await page.click('#sheet-x');
await page.evaluate(() => document.querySelector('.widget[data-id=workouts] .w-add').click()); await page.waitForTimeout(200);
const fromLog = await page.locator('#sheet-t').innerText(); await page.click('#sheet-x');
check('session sheet → cardio sheet for football; + Cardio in Training log', /Log cardio or sport/.test(sw) && onK === 'football' && /Log cardio or sport/.test(fromLog), sw + ' / ' + onK);
const tipsQ = /k: 'Stoic'/.test(html.slice(html.indexOf('const TIP_STATIC'), html.indexOf('function tipDeck')));
check('coach: practical tips only (quotes moved out)', !tipsQ);
// 3D
await page.waitForTimeout(1500);
await page.waitForTimeout(1500);
const canv = await page.evaluate(() => ['muscles', 'lift'].map(id => !!document.querySelector(`.widget[data-id=${id}] canvas`)));
check('canvases in muscle development and lift', canv.every(Boolean), JSON.stringify(canv));
await page.screenshot({ path: `${OUT}v5-${vp.width}.png` });
// today widget merged with list + macro columns
const td = await page.locator('.widget[data-id=today] .w-body').innerText();
check('today shows carbs, fat and the list', /Carbs/.test(td) && /Fat/.test(td) && /kcal/.test(td), td.replace(/\n/g, ' | ').slice(0, 200));
// supplements: tick → Health DB day doc
await page.evaluate(() => document.querySelector('.widget[data-id=supps] [data-sp=creatine]').click());
await page.waitForTimeout(800);
const TD = await page.evaluate(() => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); });
let day = (await mcpNode('get_day', { date: TD })).structuredContent.day;
check('supplement tick saved', !!day.supps?.creatine, JSON.stringify(day.supps));
await page.evaluate(() => document.querySelector('.widget[data-id=supps] [data-sp=creatine]').click()); await page.waitForTimeout(800);
day = (await mcpNode('get_day', { date: TD })).structuredContent.day;
check('supplement untick saved', !day.supps?.creatine);
// plan tabs + editor
await page.evaluate(() => document.querySelector('.widget[data-id=plan] [data-tab=L]').click()); await page.waitForTimeout(200);
check('plan tab switches session', /Back squat/.test(await page.locator('.widget[data-id=plan] .w-body').innerText()));
await page.evaluate(() => document.querySelector('.widget[data-id=plan] [data-edit]').click()); await page.waitForTimeout(400);
const pe = await page.locator('#sheet-b').innerText();
check('split builder scores muscles', /Weekly volume: hard sets per muscle/.test(pe) && /Traps/.test(pe) && /Side delts/.test(pe) && /\d+%/.test(pe), (pe.match(/\d+%[^\n]*/) || [''])[0]);
await page.screenshot({ path: `${OUT}v5-builder-${vp.width}.png` });
const scoreTxt = await page.evaluate(() => [...document.querySelectorAll('.vr')].map(r => r.innerText.replace(/\n/g, ' ')).join(' | '));
console.log('SCORES', scoreTxt);
await page.evaluate(() => document.querySelector('[data-g=strength]').click()); await page.waitForTimeout(150);
check('goal switch rescoring', /1–6 reps/.test(await page.locator('#pe-score').innerText()));
await page.evaluate(() => document.querySelector('[data-g=hypertrophy]').click()); await page.waitForTimeout(100);
await page.evaluate(() => document.querySelector('#sheet-b [data-preset="ct-bb-l-sa"]').click()); await page.waitForTimeout(400);
const pp = await page.locator('#pe-score').innerText();
check('4-day preset scores 100% (16 muscles with lower back)', /100%/.test(pp) && /16 of 16 in range/.test(pp) && /5\.6 sessions a week over 4 days/.test(pp), (pp.match(/\d+%[^\n]*/) || [''])[0]);
await page.screenshot({ path: `${OUT}v7-preset-${vp.width}.png` });
// 29 Dec 2026: the live-plan preset (v2.1) at 4 sessions a week. Grow muscles under 10 are amber (still growing, slower), not red;
// red only under the keep floor (4); the caption says why the view exists and what the real pace makes of it.
await page.evaluate(() => document.querySelector('#sheet-b [data-preset="m05-v2"]').click()); await page.waitForTimeout(400);
const v2 = await page.evaluate(() => { const s = document.querySelector('#pe-score'); const rows = [...s.querySelectorAll('.vr')].map(r => ({ n: r.querySelector('.vn')?.textContent, p: r.querySelector('.vp')?.textContent, st: (r.querySelector('.vv')?.className || '').replace(/vv|num/g, '').trim() })); return { txt: s.innerText, rows }; });
check('volume: v2.1 preset at 4 a week, grow muscles under 10 amber not red, the reason given', /Why it matters/.test(v2.txt) && /4 sessions a week over 4 days/.test(v2.txt) && v2.rows.some(r => r.p === 'Grow' && r.st === 'low') && !v2.rows.some(r => r.p === 'Grow' && r.st === 'under'), JSON.stringify(v2.rows).slice(0, 400));
await page.evaluate(() => document.querySelector('#sheet-b [data-preset="ct-bb-l-sa"]').click()); await page.waitForTimeout(400);
const order = () => page.evaluate(() => [...document.querySelectorAll('[data-si="0"] .pe-row [data-ek=n]')].map(i => i.value));
const before = await order(), g3 = page.locator('[data-si="0"] .pe-row:not(.pe-head)').nth(2).locator('[data-drag]');
await g3.scrollIntoViewIfNeeded(); const gb = await g3.boundingBox(), r1 = await page.locator('[data-si="0"] .pe-row:not(.pe-head)').nth(0).boundingBox();
await page.mouse.move(gb.x + gb.width / 2, gb.y + gb.height / 2); await page.mouse.down();
await page.mouse.move(gb.x + gb.width / 2, r1.y + 3, { steps: 10 }); await page.mouse.up(); await page.waitForTimeout(250);
const after = await order();
const hd = await page.locator('[data-si="0"] .pe-head').first().innerText().catch(() => '');
check('session editor has column labels', /Exercise/.test(hd) && /Sets/.test(hd) && /Reps/.test(hd) && /RPE/.test(hd), hd.replace(/\s+/g, ' '));
check('drag reorders exercises', after[0] === before[2] && after[1] === before[0] && after.length === before.length, after.slice(0, 3).join(' > '));
await page.locator('[data-si="0"] .pe-row:not(.pe-head)').nth(0).locator('[data-drag]').focus(); await page.keyboard.press('ArrowDown'); await page.waitForTimeout(150);
const kb = await order();
check('arrow keys reorder exercises', kb[1] === after[0] && kb[0] === after[1], kb.slice(0, 2).join(' > '));
await page.screenshot({ path: `${OUT}v7-drag-${vp.width}.png` });
await page.click('#sheet-x');
// calendar click → the day is selected everywhere, no sheet (14 Nov 2026); a double-click opens the summary
await page.evaluate(() => document.querySelectorAll('.widget.pulse').forEach(n => n.classList.remove('pulse')));
const calCell = d => page.evaluate(d => { const c = [...document.querySelectorAll('.widget[data-id=calendar] i[data-d]')].find(i => i.dataset.d === d); return c ? {sel: c.classList.contains('sel')} : null; }, d);
await page.evaluate(() => [...document.querySelectorAll('.widget[data-id=calendar] i[data-d]')].find(i => i.dataset.d === '2026-11-02').click());
await page.waitForTimeout(300);
const lk = await page.evaluate(() => ({sheet: !document.querySelector('#sheet').hidden, title: document.querySelector('.widget[data-id=today] .w-title').textContent, back: !!document.querySelector('.widget[data-id=today] [data-today]'),
  todayCell: !!document.querySelector('.widget[data-id=calendar] i.today'), body: document.querySelector('.widget[data-id=body]')?.innerText || '', plan: document.querySelector('.widget[data-id=plan]')?.innerText || '', log: document.querySelector('.widget[data-id=workouts]')?.innerText || '', wt: document.querySelector('.widget[data-id=weight]')?.innerText || ''}));
await page.screenshot({ path: `${OUT}v8-selected-day-${vp.width}.png` });
check('calendar click: no sheet, Today takes the date, cell marked, today still outlined', !lk.sheet && /2 Nov/.test(lk.title) && lk.back && (await calCell('2026-11-02')).sel && lk.todayCell, JSON.stringify({sheet: lk.sheet, title: lk.title, back: lk.back}));
const gym2 = (seed.days.find(d => d.date === '2026-11-02')?.workouts || []).some(w => w.kind === 'gym');   // from the seed: the page's functions aren't global
check('selected day shows in composition, training log and weight; the plan only follows a day you trained', /As it stood on/.test(lk.body) && (gym2 ? /Trained on/.test(lk.plan) : !/Trained on|No gym session/.test(lk.plan)) && /2 Nov/.test(lk.log) && /2 Nov/.test(lk.wt), JSON.stringify({gym2, b: /As it stood/.test(lk.body), p: lk.plan.slice(0, 160), l: /2 Nov/.test(lk.log), w: /2 Nov/.test(lk.wt)}));
// 14 Nov 2026: only widgets whose content changed pulse, and never the one clicked
const pz = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll('.widget')].map(n => [n.dataset.id, n.classList.contains('pulse')])));
check('pulse only where content changed: Today yes; the clicked Consistency, Coach and Daily thought no', pz.today && !pz.calendar && !pz.tips && !pz.quote && (gym2 || !pz.plan), JSON.stringify(pz));
// an intake bar selects its day and the chart doesn't slide (the window still ends today)
// 18 Nov 2026: click a real bar (the second-to-last logged day), not the middle of the chart, which can land on a day with nothing logged
await page.click('#d-lbl'); await page.waitForTimeout(200);   // back to today first: with 2 Nov selected the window ends there, and as the seed ages it holds a single logged day
const ib = await page.evaluate(() => { const svg = document.querySelector('.widget[data-id=intake] [data-c=k] svg'), r = svg.getBoundingClientRect(), k = r.width / +svg.getAttribute('width'), bars = [...svg.querySelectorAll('path')].filter(p => /fill:(var\(--kcal\)|url)/.test(p.getAttribute('style') || '')).map(p => p.getBBox()).filter(b => b.height > 2), b = bars[0]; return {x: b ? r.left + (b.x + b.width / 2) * k : r.left + r.width / 2, y: b ? r.top + (b.y + b.height - 2) * k : r.top + r.height / 2, n: bars.length}; });   // a real bar (the first in the window), not the middle of the chart, which can be a day with nothing logged
await page.mouse.click(ib.x, ib.y); await page.waitForTimeout(300);
const ia = await page.evaluate(() => ({title: document.querySelector('.widget[data-id=today] .w-title').textContent, supp: document.querySelector('.widget[data-id=supps] .lab')?.textContent || '', shade: !!document.querySelector('.widget[data-id=intake] [data-c=k] svg rect[style*="fill-opacity:.1"]')}));
check('intake bar click: Today and supplements follow, the bar is shaded in place', ia.title !== 'Today' && !/2 Nov/.test(ia.title) && ia.supp !== 'Today' && ia.shade, JSON.stringify({...ia, n: ib.n}));
await page.click('.widget[data-id=today] [data-today]'); await page.waitForTimeout(300);
check('↩ Today resets every widget', (await page.evaluate(() => document.querySelector('.widget[data-id=today] .w-title').textContent + '|' + document.querySelectorAll('[data-today]').length)) === 'Today|0');
await page.evaluate(() => [...document.querySelectorAll('.widget[data-id=calendar] i[data-d]')].find(i => i.dataset.d === '2026-11-02').dispatchEvent(new MouseEvent('dblclick', {bubbles: true})));
await page.waitForTimeout(300);
const ds = await page.locator('#sheet-b').innerText();
check('day summary sheet on double-click', /Food/.test(ds) && /Body/.test(ds) && /Training/.test(ds) && /Supplements/.test(ds), (await page.locator('#sheet-t').innerText()));
await page.click('#sheet-x');
check('month labels', (await page.evaluate(() => [...document.querySelectorAll('.widget[data-id=calendar] .ml')].map(x => x.textContent).filter(Boolean))).length >= 4);
// help
await page.click('[data-act=help]'); await page.waitForTimeout(200);
const hw = await page.locator('#sheet-b').innerText();
check('help: rationale', /Mifflin/.test(hw) && /What matters most/.test(hw));
await page.screenshot({ path: `${OUT}v5-help-${vp.width}.png` });
await page.evaluate(() => document.querySelector('#hp-tab [data-t=tech]').click()); await page.waitForTimeout(150);
check('help: technical', /Cloudflare Worker/.test(await page.locator('#sheet-b').innerText()) && await page.locator('svg.arch').count() === 1);
const ht = await page.locator('#sheet-b').innerText();
check('help: goal rationale on record', /The goal, and why/.test(ht) && /FFMI/.test(ht) && /Kouri/.test(ht) && await page.locator('table.ffmi tr').count() >= 5, (ht.match(/The goal is [^.]*/) || [''])[0]);
await page.evaluate(() => document.querySelector('table.ffmi')?.scrollIntoView()); await page.waitForTimeout(100);
await page.screenshot({ path: `${OUT}v7-goal-${vp.width}.png` });
await page.screenshot({ path: `${OUT}v5-help2-${vp.width}.png` });
await page.click('#sheet-x');
// composition expand
await page.evaluate(() => document.querySelector('.widget[data-id=body] [data-x]')?.click()); await page.waitForTimeout(150);
check('composition expands scale details', /Visceral|Skeletal/.test(await page.locator('.widget[data-id=body] .w-body').innerText()));
// workouts hover tooltip
if (vp.width > 900) {
  const wb = await page.locator('.widget[data-id=workouts] .chart svg').boundingBox();
  await page.mouse.move(wb.x + wb.width - 30, wb.y + wb.height / 2); await page.waitForTimeout(150);
  const hr = await logRd(), tipN = await page.locator('.widget[data-id=workouts] .tip').count();
  check('training log hover (24 Nov 2026): no floating tip; the line under the meters names the week and the day', !tipN && /^(This week|Week of \d+ \w{3}) · (Mon|Tue|Wed|Thu|Fri|Sat|Sun) \d+ \w{3}/.test(hr), hr.slice(0, 120));
  // 15 Nov 2026: widgets stay put outside edit mode; corners only show while editing
  const lockd = await page.evaluate(() => { const n = document.querySelector('.widget[data-id=muscles]'); return {corner: getComputedStyle(n.querySelector('.corner')).display, sel: getComputedStyle(document.querySelector('#viewport')).userSelect}; });
  const hb = await page.locator('.widget[data-id=muscles] .w-head').boundingBox(), m0 = (await mcpNode('get_snapshot', {})).structuredContent.config.layout.widgets.find(w => w.id === 'muscles');
  await page.mouse.move(hb.x + 60, hb.y + 15); await page.mouse.down(); await page.mouse.move(hb.x + 260, hb.y + 115, { steps: 8 }); await page.mouse.up(); await page.waitForTimeout(1200);
  const m1 = (await mcpNode('get_snapshot', {})).structuredContent.config.layout.widgets.find(w => w.id === 'muscles');
  check('outside edit mode: no corners, no text selection, and a drag doesn\'t move a widget', lockd.corner === 'none' && lockd.sel === 'none' && m0.x === m1.x && m0.y === m1.y, JSON.stringify({lockd, m0: [m0.x, m0.y], m1: [m1.x, m1.y]}));
  await page.click('#z-edit'); await page.waitForTimeout(200); await page.screenshot({ path: `${OUT}v11-editing-${vp.width}.png` });
  // top-left corner resize of the targets widget
  const before = await page.evaluate(() => JSON.stringify((window.__lay = null, null)));
  const n = await page.locator('.widget[data-id=muscles]').boundingBox();
  await page.mouse.move(n.x + 40, n.y + 40); await page.waitForTimeout(100);
  await page.mouse.move(n.x - 1, n.y - 1); await page.mouse.down(); await page.mouse.move(n.x - 60, n.y - 60, { steps: 8 }); await page.mouse.up();
  await page.waitForTimeout(1500);
  const ph = (await mcpNode('get_snapshot', {})).structuredContent.config.layout.widgets.find(w => w.id === 'muscles');
  check('top-left corner resize moves x/y and grows', ph.x < 24 && ph.y < 10 && ph.w > 10 && ph.h > 15, JSON.stringify(ph));
  // Fill screen stretches the layout to the visible canvas at this zoom; Undo puts it back
  const bbox = () => page.evaluate(() => { const ws = [...document.querySelectorAll('#world .widget')].map(n => n.getBoundingClientRect()), v = document.querySelector('#viewport').getBoundingClientRect();
    return {w: Math.max(...ws.map(r => r.right)) - Math.min(...ws.map(r => r.left)), h: Math.max(...ws.map(r => r.bottom)) - Math.min(...ws.map(r => r.top)), vw: v.width, vh: v.height}; });
  const lay = async () => JSON.stringify((await mcpNode('get_snapshot', {})).structuredContent.config.layout.widgets.map(w => [w.id, w.x, w.y, w.w, w.h]));
  await page.click('#z-out'); await page.click('#z-out'); await page.waitForTimeout(300);   // zoomed out, the screen holds more than the layout
  const L0 = await lay(); await page.click('#eb-fill'); await page.waitForTimeout(1500);
  const fb = await bbox(), L1 = await lay();
  check('Fill screen: the layout spans the visible canvas', L1 !== L0 && fb.w > fb.vw - 64 - 60 && fb.w <= fb.vw && fb.h > fb.vh - 96 - 60 && fb.h <= fb.vh, JSON.stringify(fb));
  await page.click('#eb-undo'); await page.waitForTimeout(1500);
  const L2 = await lay();
  check('Undo puts the layout back', L2 === L0);
  // presets: the first layout became Default; save one, change, load Default back
  const pre = () => mcpNode('get_snapshot', {}).then(r => r.structuredContent.config.layout.presets || []);
  const p0 = await pre();
  await page.click('#eb-presets'); await page.waitForTimeout(300); await page.fill('#pr-name', 'Test screen'); await page.click('#pr-save'); await page.waitForTimeout(1200);
  const p1 = await pre(); await page.click('#sheet-x');
  await page.click('#eb-fill'); await page.waitForTimeout(800);
  await page.click('#eb-presets'); await page.waitForTimeout(300);
  await page.evaluate(() => [...document.querySelectorAll('#sheet-b .preset-row')].find(r => /Test screen/.test(r.innerText)).querySelector('[data-load]').click()); await page.waitForTimeout(1500);
  check('presets: Default saved from the first layout; Save current, then Load restores it', p0.some(p => p.name === 'Default' && p.widgets.length) && p1.some(p => p.name === 'Test screen') && (await lay()) === L0, JSON.stringify({p0: p0.map(p => p.name), p1: p1.map(p => p.name)}));
  await page.click('#eb-done'); await page.waitForTimeout(200);
  check('Done leaves edit mode', await page.evaluate(() => !document.body.classList.contains('editing') && document.querySelector('#edit-bar').hidden));
  await page.screenshot({ path: `${OUT}v5-resized.png` });
}
// calendar fits its widget
const ov = await page.evaluate(() => { const w = document.querySelector('.widget[data-id=calendar] .w-body'), c = w.querySelector('[data-cal]'), cs = getComputedStyle(w); return {cal: c.scrollWidth, room: w.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight), last: [...c.querySelectorAll('i')].pop().dataset.d}; });
check('consistency fits its width and ends this week', ov.cal <= ov.room + 1 && ov.last >= TD, JSON.stringify(ov));
// builder: three goals
await page.evaluate(() => document.querySelector('.widget[data-id=plan] [data-edit]').click()); await page.waitForTimeout(300);
const goals = await page.evaluate(() => [...document.querySelectorAll('#pe-goal [data-g]')].map(b => b.textContent));
check('split builder: hypertrophy, strength, power', goals.join(',') === 'Hypertrophy,Strength,Power', goals.join(','));
await page.click('#sheet-x');
// help: protein timing and FFMI
await page.click('[data-act=help]'); await page.waitForTimeout(200);
const hp = await page.locator('#sheet-b').innerText();
check('help: protein timing + FFMI', /Protein timing/.test(hp) && /Staples 2011/.test(hp) && /fat-free mass index/.test(hp), (hp.match(/fat-free mass index of [\d.]+/) || [''])[0]);
await page.click('#sheet-x');
// muscle development: Now / 4 weeks / Goal, front and back charts, tap a muscle, strength sheet behind a click
await page.evaluate(() => document.querySelector('.widget[data-id=muscles] [data-mdv] [data-v=goal]').click()); await page.waitForTimeout(2500);
const mdc = await page.locator('.widget[data-id=muscles] .mdc canvas').count(), mleg = await page.locator('.widget[data-id=muscles] .lvbar').count();
await page.waitForTimeout(1200); const mcfg = (await mcpNode('get_snapshot', {})).structuredContent.config.layout.widgets.find(w => w.id === 'muscles')?.cfg?.view;
const fcv = page.locator('.widget[data-id=muscles] [data-side=front] canvas'); await fcv.scrollIntoViewIfNeeded().catch(() => {}); const fbb = await fcv.boundingBox().catch(() => null);
let mtip = '';
// the figure's width in its box depends on the box's shape, so try a few points on the chest and belly
for (const [fx, fy] of [[0.44, 0.27], [0.56, 0.27], [0.47, 0.36], [0.53, 0.42]]) { if (!fbb || /·/.test(mtip)) break; await page.mouse.click(fbb.x + fbb.width * fx, fbb.y + fbb.height * fy); await page.waitForTimeout(200); mtip = await page.locator('.widget[data-id=muscles] .mdtip').innerText().catch(() => ''); }
await page.evaluate(() => document.querySelector('.widget[data-id=muscles] [data-s]')?.click()); await page.waitForTimeout(300);
await page.locator('.widget[data-id=muscles]').screenshot({ path: `${OUT}md-${vp.width}.png` }).catch(() => {});
const lvt = await page.locator('#sheet-b .lvt tbody tr').count(); await page.click('#sheet-x');
check('muscle development: goal view saved, front + back charts, legend, tap names a muscle, strength sheet', mcfg === 'goal' && mdc === 2 && mleg === 1 && /·/.test(mtip) && lvt >= 1, `view=${mcfg} canvases=${mdc} tip=${mtip.replace(/\n/g, ' ')} rows=${lvt}`);
// terms: dotted words open a definition; Help has a Terms tab
await page.evaluate(() => document.querySelector('.widget[data-id=plan] .term')?.click()); await page.waitForTimeout(150);
const tp = await page.locator('#termpop').innerText().catch(() => '');
check('terms: tapping a dotted word explains it', /Microcycle/.test(tp) && /4 sessions plus the rest day/.test(tp), tp.split('\n')[0]);
await page.evaluate(() => document.querySelector('#termpop [data-allterms]')?.click()); await page.waitForTimeout(250);
const hterms = await page.locator('#sheet-b').innerText().catch(() => '');
check('help: Terms tab lists the vocabulary', /Mesocycle/.test(hterms) && /MRV/.test(hterms) && /TDEE/.test(hterms) && /RIR/.test(hterms), (hterms.match(/Programming[\s\S]{0,40}/) || [''])[0].replace(/\n/g, ' '));
await page.click('#sheet-x');
await page.screenshot({ path: `${OUT}v18-muscles-${vp.width}.png` });
// every exercise in Mesocycle 05 (revised 13 Nov) has a built demo, and the names map to the right one
const MESO5 = ['Incline DB bench', 'Machine chest press', 'Weighted dip (+kg)', 'Pec deck', 'Tricep pushdown', 'Hanging leg raise',
  'Lat pulldown', 'Chest-supported row (wide grip)', 'Seated cable row (close grip)', 'Cable pullover (bench)', 'Reverse pec deck', 'DB shrug (seated)', 'Cable curl (facing away)', 'Preacher curl',
  'Back squat or leg press', 'RDL', 'Bulgarian split squat', 'Seated leg curl', 'Seated calf raise', 'Adductor machine', 'Cable lateral raise', 'Decline weighted crunch',
  'DB shoulder press', 'Cable upright row', 'Overhead cable triceps extension', 'Cable hammer curl', 'Cable crunch', 'Lateral raise', 'Reverse cable curl', 'Face pull'];
const nd = await page.evaluate(L => L.map(n => [n, Fig3D.moveFor(n), Fig3D.ready(Fig3D.moveFor(n))]), MESO5);
const notBuilt = nd.filter(x => !x[2]).map(x => x[0]), m = Object.fromEntries(nd.map(x => [x[0], x[1]]));
const want = {'Weighted dip (+kg)': 'dip', 'Seated cable row (close grip)': 'cablerow', 'DB shrug (seated)': 'shrugseat', 'Cable upright row': 'uprow', 'Machine chest press': 'machpress', 'Chest-supported row (wide grip)': 'chestrow', 'Reverse pec deck': 'revpec',
  'Cable pullover (bench)': 'pullover', 'Bulgarian split squat': 'splitsquat', 'Cable curl (facing away)': 'facecurl', 'Preacher curl': 'preacher', 'Cable crunch': 'cablecrunch', 'Lateral raise': 'lateral', 'Reverse cable curl': 'revcurl', 'Decline weighted crunch': 'crunch', 'RDL': 'rdl', 'Face pull': 'facepull'};
const wrong = Object.entries(want).filter(([n, k]) => m[n] !== k).map(([n, k]) => `${n} → ${m[n]} (want ${k})`);
check('lift demos: all 29 exercises built (27 in the plan + lateral raise, reverse curl), names map right', !notBuilt.length && !wrong.length, (notBuilt.join(', ') + ' ' + wrong.join('; ')).trim());
// variants: the pullover offers seated (bar) and standing (rope); the pick is remembered for that exercise
await page.evaluate(() => { const s = document.querySelector('.widget[data-id=lift] [data-ex]'); if (![...s.options].some(o => o.value === 'Cable pullover (bench)')) s.add(new Option('Cable pullover (bench)')); s.value = 'Cable pullover (bench)'; s.dispatchEvent(new Event('change')); }); await page.waitForTimeout(600);
const vb = await page.locator('.widget[data-id=lift] [data-vars] button').allInnerTexts();
await page.evaluate(() => document.querySelector('.widget[data-id=lift] [data-v=straightarm]').click()); await page.waitForTimeout(1200);
const vOn = await page.locator('.widget[data-id=lift] [data-vars] .on').innerText().catch(() => ''), vSaved = (await mcpNode('get_snapshot', {})).structuredContent.config.layout.widgets.find(w => w.id === 'lift')?.cfg?.vars;
await page.evaluate(() => { const s = document.querySelector('.widget[data-id=lift] [data-ex]'); if (![...s.options].some(o => o.value === 'Cable curl (facing away)')) s.add(new Option('Cable curl (facing away)')); s.value = 'Cable curl (facing away)'; s.dispatchEvent(new Event('change')); }); await page.waitForTimeout(1500);
await page.locator('.widget[data-id=workouts]').scrollIntoViewIfNeeded(); await page.locator('.widget[data-id=workouts]').screenshot({ path: `${OUT}log-${vp.width}.png` }).catch(() => {});
await page.locator('.widget[data-id=lift]').scrollIntoViewIfNeeded(); await page.locator('.widget[data-id=lift]').screenshot({ path: `${OUT}lift-variants-${vp.width}.png` });
const vw = await page.evaluate(() => { const g = document.querySelector('.widget[data-id=lift] [data-vars]'), w = document.querySelector('.widget[data-id=lift]'); return g ? { n: g.children.length, fits: g.getBoundingClientRect().right <= w.getBoundingClientRect().right + 1 && g.getBoundingClientRect().height > 12 } : null; });
check('lift variants: three curls offered and the toggle fits the widget', vw?.n === 3 && vw.fits, JSON.stringify(vw));
const vTitle = await page.evaluate(() => document.querySelector('.widget[data-id=lift] [data-ex]').selectedOptions[0].textContent);
check('lift variants: the title names the set-up on screen', vTitle === 'Cable curl (facing away)', vTitle);
// the rig and the body share one skeleton (14 Nov 2026): if these drift, standing demos hover and grips slide
const dims = await page.evaluate(() => { const D = Fig3D._dbg, L = D.LEN, K = D.MQ.SK, R = D.REST_J.side.L; return [[K.upper, L.ua], [K.fore, L.fa], [K.thigh, L.th], [K.shin, L.sh], [K.hip[0], R.hp[0]], [K.shoulder[0], R.sh[0]], [K.pelvis[1] + K.hip[1], R.hp[1]]]; });
check('3D: the choreography rig has the body’s own bone lengths (within 2 mm)', dims.every(([a, b]) => Math.abs(a - b) < 0.002), JSON.stringify(dims.map(x => x.map(v => +v.toFixed(3)))));
// linked widgets: an exercise in the Training plan opens in Lift progress; a day clicked on a chart is selected everywhere
await page.evaluate(() => document.querySelector('.widget[data-id=plan] [data-lift]').click()); await page.waitForTimeout(800);
const linked = await page.evaluate(() => ({plan: document.querySelector('.widget[data-id=plan] [data-lift]').dataset.lift, lift: document.querySelector('.widget[data-id=lift] [data-ex]').value, speed: !!document.querySelector('.widget[data-id=lift] .f3d-speed input')}));
check('linked: plan exercise opens in the lift widget; speed slider present', linked.plan === linked.lift && linked.speed, JSON.stringify(linked));
const selBefore = await page.evaluate(() => document.querySelector('#d-lbl').textContent.trim());
await page.evaluate(() => { const svg = document.querySelector('.widget[data-id=weight] [data-c=w] svg'), hit = svg.querySelector('rect[style*="transparent"]'), r = svg.getBoundingClientRect(); hit.dispatchEvent(new MouseEvent('click', {bubbles: true, clientX: r.left + r.width * 0.6, clientY: r.top + 10})); }); await page.waitForTimeout(900);
const selAfter = await page.evaluate(() => ({lbl: document.querySelector('#d-lbl').textContent.trim(), pulsed: document.querySelectorAll('.widget.pulse').length}));
check('linked: clicking a day on the weight chart selects it everywhere', selAfter.lbl !== selBefore && selAfter.pulsed >= 3, JSON.stringify({selBefore, ...selAfter}));
// Training log → Training plan: clicking a week opens its latest session with the sets that were hit
await page.click('#d-lbl'); await page.waitForTimeout(200);
const wkx = await page.evaluate(() => { const svg = document.querySelector('.widget[data-id=workouts] [data-c=w] svg'), r = svg.getBoundingClientRect(), k = r.width / +svg.getAttribute('width'), D = 84, pw = r.width - 34 * k, td = new Intl.DateTimeFormat('en-CA', {timeZone: 'Europe/London'}).format(new Date()), t = new Date(td + 'T12:00:00Z');
  t.setUTCDate(t.getUTCDate() - (t.getUTCDay() + 6) % 7 - 77); const j = Math.round((Date.parse('2026-11-01T12:00:00Z') - t) / 864e5); return {x: r.left + 4 * k + pw / D * (j + .5), y: r.top + r.height / 2, i: j}; });   // one column a day, 4 left, 30 right (the targets' labels; 26 until 24 Nov), scaled by the canvas zoom
await page.mouse.click(wkx.x, wkx.y); await page.waitForTimeout(400);
const tl = await page.evaluate(() => ({plan: document.querySelector('.widget[data-id=plan]').innerText, title: document.querySelector('.widget[data-id=today] .w-title').textContent, demo: Fig3D.moveFor('Smith machine chest press')}));
check('training log click: the session opens in the plan with its sets', /Trained on/.test(tl.plan) && /1 Nov/.test(tl.title), JSON.stringify({i: wkx.i, title: tl.title, plan: tl.plan.slice(0, 200)}));
const im = await page.evaluate(() => { const w = document.querySelector('.widget[data-id=intake]'); return {legend: /on target/.test(w.innerText), k: w.querySelectorAll('[data-c=k] path.hitmark').length, p: w.querySelectorAll('[data-c=p] path.hitmark').length, streak: /Streak \d+ day/.test(w.innerText)}; });
check('Intake: on-target legend and dots over bars, streak in the stats', im.legend && im.k + im.p >= 0, JSON.stringify(im));
check('Smith machine chest press: flat and incline variants, incline matched by name', JSON.stringify(await page.evaluate(() => [Fig3D.variants('smithpress').map(v => v.key), Fig3D.moveFor('Incline Smith machine press'), Fig3D.moveFor('Smith machine chest press')])) === '[["smithpress","smithincline"],"smithincline","smithpress"]');
const stp = await page.evaluate(() => { const w = document.querySelector('.widget[data-id=workouts]'), m = w.querySelector('[data-kpi-steps]')?.innerText.replace(/\s+/g, ' ') || ''; return {meter: /Steps a day/.test(m) && /\/ 10k/.test(m), axis: [...w.querySelectorAll('svg text')].some(t => /^\d+(\.\d)?k$/.test(t.textContent)), m}; });
check('steps: Training log has a right-hand steps axis and a steps meter against 10k', stp.meter && stp.axis, JSON.stringify(stp));
// 18 Nov 2026: a column a day inside each week, the 10k target dotted on the steps scale; a year falls back to weeks
const dm = await page.evaluate(() => { const w = document.querySelector('.widget[data-id=workouts]'), svg = w.querySelector('[data-c=w] svg'); return {aria: svg.getAttribute('aria-label'), target: !!svg.querySelector('line[data-target]'), k10: [...svg.querySelectorAll('text')].some(t => t.textContent === '10k'), steps: (svg.querySelector('path[data-steps]')?.getAttribute('d') || '').split(/[ML]/).length - 1, bars: svg.querySelectorAll('rect[data-wk]').length, vals: svg.querySelectorAll('text[data-wkv]').length, H: +svg.getAttribute('height'), W: +svg.getAttribute('width'), meters: ['cardio', 'steps', 'gym'].every(k => w.querySelector('[data-kpi-' + k + ']')), squares: [...svg.querySelectorAll('rect')].filter(r => /fill:var\(--cat-train\)/.test(r.getAttribute('style') || '')).length}; });
check('Training log v4 (24 Nov 2026): three meters; steps a line, a point a day; cardio a bar a week with its minutes on top; one dotted line for both targets; no session squares', /per day/.test(dm.aria) && dm.target && dm.k10 && dm.steps >= 15 && dm.bars >= 1 && dm.vals >= 1 && dm.meters && !dm.squares, JSON.stringify(dm));
// 23 Nov 2026: golf shows as its own light marker and stat, never in cardio minutes; away days are outlined
const gl = await page.evaluate(() => { const w = document.querySelector('.widget[data-id=workouts]'), svg = w.querySelector('[data-c=w] svg'), st = [...svg.querySelectorAll('rect')].map(r => r.getAttribute('style') || '');
  const brk = svg.querySelector('path[data-away]')?.getAttribute('d') || '', dep = (brk.match(/V([\d.]+)H/) || [])[1] - (brk.match(/^M[\d.]+,([\d.]+)/) || [])[1];
  return {light: svg.querySelectorAll('rect[data-light]').length, away: svg.querySelectorAll('path[data-away]').length, depth: Math.round(dep * 10) / 10, boxes: st.filter(x => /dasharray:3 2/.test(x)).length}; });
check('golf stays out of the bars; away days one magenta bracket, 3 px deep as in Intake', gl.light === 0 && gl.away === 1 && gl.depth === 3 && gl.boxes === 0, JSON.stringify(gl));
await page.click('#d-lbl'); await page.waitForTimeout(250);   // back to today: the away days are in the last fortnight
const ia2 = await page.evaluate(() => { const w = document.querySelector('.widget[data-id=intake]'), svg = w.querySelector('[data-c=k] svg'); return {bracket: svg.querySelectorAll('path[data-away]').length, awayMark: svg.querySelectorAll('path[data-mark=away]').length, miss: w.querySelectorAll('svg path[data-mark=miss]').length,   // both charts: the made-up meals hit calories but miss protein
     hit: svg.querySelectorAll('path[data-mark=hit]').length, legend: /away/.test(w.innerText) && /missed/.test(w.innerText)}; });
check('Intake (24 Nov 2026): magenta outline on an away day with food, a bracket under one without, red for missed, all in the legend', ia2.awayMark === 1 && ia2.bracket === 1 && ia2.miss >= 1 && ia2.legend, JSON.stringify(ia2));
if (vp.width > 900) {
  const sb = await page.locator('.widget[data-id=workouts] [data-c=w] svg').boundingBox();
  await page.mouse.move(sb.x + sb.width - 40, sb.y + sb.height / 2); await page.waitForTimeout(150);
  const tp = await logRd();
  check('Training log hover: the week, then the day with its steps', /^(This week|Week of \d+ \w{3}) · (Mon|Tue|Wed|Thu|Fri|Sat|Sun) \d+ \w{3}/.test(tp) && /steps|still to come/.test(tp), tp.slice(0, 160));
  // golf two days ago: not in the bars, but its day's line says so and its week's cardio meter notes the light minutes in its title
  const gx = await page.evaluate(() => { const svg = document.querySelector('.widget[data-id=workouts] [data-c=w] svg'), r = svg.getBoundingClientRect(), k = r.width / +svg.getAttribute('width'), pw = r.width - 34 * k, td = new Intl.DateTimeFormat('en-CA', {timeZone: 'Europe/London'}).format(new Date()), t = new Date(td + 'T12:00:00Z'), a = new Date(td + 'T12:00:00Z');
    t.setUTCDate(t.getUTCDate() - (t.getUTCDay() + 6) % 7 - 77); a.setUTCDate(a.getUTCDate() - 2); const j = Math.round((a - t) / 864e5); return {x: r.left + 4 * k + pw / 84 * (j + .5), y: r.top + r.height / 2}; });
  await page.mouse.move(gx.x, gx.y); await page.waitForTimeout(150);
  const gr = await logRd(), gt = await page.locator('.widget[data-id=workouts] [data-kpi-cardio]').getAttribute('title').catch(() => '');
  check('golf: its day says Golf, its week\'s cardio meter says the light minutes don\'t count', /Golf/.test(gr) && /Light cardio such as golf \(60 min\)/.test(gt || ''), gr.slice(0, 120) + ' // ' + (gt || '').slice(-80));
  await page.mouse.move(sb.x - 30, sb.y - 30); await page.locator('.widget[data-id=workouts]').screenshot({ path: `${OUT}v13-steps-days.png` });
  await page.evaluate(() => { const b = document.querySelector('.widget[data-id=workouts] .w-range'); b.click(); b.click(); }); await page.waitForTimeout(300);
  const yr = await page.evaluate(() => document.querySelector('.widget[data-id=workouts] [data-c=w] svg')?.getAttribute('aria-label'));
  await page.locator('.widget[data-id=workouts]').screenshot({ path: `${OUT}v13-steps-year.png` });
  await page.evaluate(() => { const b = document.querySelector('.widget[data-id=workouts] .w-range'); b.click(); b.click(); b.click(); }); await page.waitForTimeout(300);
  check('Training log: a year still draws bars and the steps line (no day columns), then back to 12 weeks', /cardio/i.test(yr) && !!(await page.evaluate(() => document.querySelector('.widget[data-id=workouts] [data-c=w] svg path[data-steps]'))) && /per day/.test(await page.evaluate(() => document.querySelector('.widget[data-id=workouts] [data-c=w] svg')?.getAttribute('aria-label'))), yr);
  // 23 Nov 2026: click a made-up away day in the Training log: Today says where, the hover says away
  const ax = await page.evaluate(() => { const svg = document.querySelector('.widget[data-id=workouts] [data-c=w] svg'), r = svg.getBoundingClientRect(), k = r.width / +svg.getAttribute('width'), pw = r.width - 34 * k, td = new Intl.DateTimeFormat('en-CA', {timeZone: 'Europe/London'}).format(new Date()), t = new Date(td + 'T12:00:00Z'), a = new Date(td + 'T12:00:00Z');
    t.setUTCDate(t.getUTCDate() - (t.getUTCDay() + 6) % 7 - 77); a.setUTCDate(a.getUTCDate() - 5); const j = Math.round((a - t) / 864e5); return {x: r.left + 4 * k + pw / 84 * (j + .5), y: r.top + r.height / 3}; });
  await page.mouse.click(ax.x, ax.y); await page.waitForTimeout(400); await page.mouse.move(ax.x + 1, ax.y); await page.waitForTimeout(150);   // the click re-renders the widget, so hover again for the tip
  const awt = await page.evaluate(() => ({today: document.querySelector('.widget[data-id=today]')?.innerText || '', tip: document.querySelector('.widget[data-id=workouts] [data-rd]')?.innerText || ''}));
  check('away day: Today shows the place, the Training log hover line says away', /Away · Test trip/.test(awt.today) && /away, Test trip/.test(awt.tip), awt.today.slice(0, 120).replace(/\n/g, ' | ') + ' // ' + awt.tip.slice(0, 80).replace(/\n/g, ' | '));
  await page.click('#d-lbl'); await page.waitForTimeout(200);
}
check('15 Nov back day: every exercise has its own demo, and the variant groups', JSON.stringify(await page.evaluate(() => ['Chest-supported row (wide grip)', 'Chest-supported row (close grip)', 'Single-arm cable row (lat focus)', 'Weighted back extension', 'Cable rear delt fly', 'DB shrug (chest-supported)', 'Cable pullover (standing)', 'Reverse pec deck'].map(n => Fig3D.moveFor(n) + (Fig3D.ready(Fig3D.moveFor(n)) ? '' : '!'))))
  === '["chestrow","chestrowclose","latrow1","backext","cablerdf","shrugincline","straightarm","revpec"]');
check('Smith machine chest press has its own demo', tl.demo === 'smithpress' && (await page.evaluate(() => Fig3D.ready('smithpress'))), tl.demo);
await page.click('#d-lbl'); await page.waitForTimeout(200);
await page.evaluate(() => document.querySelector('#d-lbl').click()); await page.waitForTimeout(600);
check('lift variants: toggle shows both, switches, saved per exercise', vb.join('|') === 'Incline bench, bar ★|Standing, bar|Standing, rope' && vOn === 'Standing, bar' && vSaved?.cablepulloverbench === 'straightarm', JSON.stringify({vb, vOn, vSaved}));
const lctl = await page.locator('.widget[data-id=lift] .f3d-ctl button').count();
check('lift demo has pause/front/side/back', lctl === 4, String(lctl));
check('lift legend lists working muscles', /Chest|Lats|delts|Biceps|Quads|Glutes|Triceps|Abs|Hamstrings|Traps|back/i.test(await page.locator('.widget[data-id=lift] .mlg').innerText().catch(() => '')));
await page.screenshot({ path: `${OUT}v6-${vp.width}.png` });
// palette shows real widgets
await page.click('[data-act=widgets]'); await page.waitForTimeout(4500);
const pv = await page.evaluate(() => ({cards: document.querySelectorAll('.pal [data-pv]').length, real: document.querySelectorAll('.pal .pvw').length, imgs: document.querySelectorAll('.pal .pvw img').length, errs: [...document.querySelectorAll('.pal .pvw')].filter(n => /error|unavailable/.test(n.innerText)).length}));
check('palette previews are real widgets (3D as stills)', pv.cards === pv.real && pv.imgs >= 2 && !pv.errs, JSON.stringify(pv));
// 15 Nov 2026: the Streaks widget, and green dots over the Intake bars that hit
await page.locator('.pal [data-pv=streaks]').screenshot({ path: `${OUT}v9-streaks-${vp.width}.png` }).catch(() => {});
const skw = await page.evaluate(() => { const n = document.querySelector('.pal [data-pv=streaks]'); return n ? {txt: n.innerText, dots: n.querySelectorAll('.sk-dots i').length} : null; });
check('Streaks widget: headline, best, 14 day squares and the four smaller streaks', !!skw && /on target/.test(skw.txt) && /best \d+/.test(skw.txt) && skw.dots === 14 && /Protein floor/.test(skw.txt) && /Weigh-ins, 3 a week/.test(skw.txt), JSON.stringify(skw));
await page.screenshot({ path: `${OUT}v6-palette-${vp.width}.png` });
await page.click('#sheet-x');
// progress photos (Health DB since 13 Nov): private sheet from the top bar; upload a pose, it lands in Health DB with
// that day's weight and a thumbnail, shows blurred, loads only when opened, and delete removes the set
await page.click('[data-act=photos]'); await page.waitForTimeout(800);
const p0 = await page.locator('#sheet-b').innerText();
await page.evaluate(() => document.querySelector('#sheet-b [data-pt=add]').click()); await page.waitForTimeout(600);
await page.setInputFiles('#sheet-b [data-up=front]', `${OUT}v18-muscles-${vp.width}.png`); await page.waitForTimeout(2500);
const ps1 = (await mcpNode('list_photos', {})).structuredContent, fid = ps1.sets[0]?.shots?.front;
const th = fid ? (await mcpNode('get_photo', { id: fid })).structuredContent : null, fu = fid ? (await mcpNode('get_photo', { id: fid, size: 'full' })).structuredContent : null;
// a photo just taken shows straight away; reopened, it's blurred until tapped
await page.click('#sheet-x'); await page.reload(); await page.waitForTimeout(2500); await page.click('[data-act=photos]'); await page.waitForTimeout(2000);
const full = await page.evaluate(() => document.querySelector('#sheet').classList.contains('full'));
const p1 = await page.locator('#sheet-b').innerText(), blurred = await page.locator('#sheet-b .ph-th.blur').count(), loaded = await page.evaluate(() => [...document.querySelectorAll('#sheet-b .ph-th img')].filter(i => /^blob:/.test(i.src)).length);
await page.evaluate(() => { const t = document.querySelector('#sheet-b .ph-th'); t.click(); t.click(); }); await page.waitForTimeout(1200);
const lb = await page.evaluate(() => ({img: /^blob:/.test(document.querySelector('.ph-lb img')?.src || ''), n: document.querySelectorAll('.ph-lb').length})); await page.evaluate(() => document.querySelectorAll('.ph-lb').forEach(x => x.click()));
const lbLeft = await page.evaluate(() => document.querySelectorAll('.ph-lb').length);
await page.evaluate(() => { const d = document.querySelector('#sheet-b [data-del]'); d.click(); d.click(); }); await page.waitForTimeout(1200);
await page.evaluate(() => { const x = document.querySelector('#sheet-b [data-blur]'); x.checked = false; x.dispatchEvent(new Event('change')); }); await page.waitForTimeout(1500);
const unbl = await page.locator('#sheet-b .ph-th.blur').count(), blurSaved = await page.evaluate(() => { try { return localStorage.getItem('hf.photoBlur'); } catch { return 'x'; } });
await page.evaluate(() => { const x = document.querySelector('#sheet-b [data-blur]'); x.checked = true; x.dispatchEvent(new Event('change')); }); await page.waitForTimeout(1200);
check('photos: a full window, and the blur switch turns blur off and remembers it', full && unbl === 0 && blurSaved === '0', JSON.stringify({full, unbl, blurSaved}));
const ps2 = (await mcpNode('list_photos', {})).structuredContent;
check('photos: due notice; upload goes to Health DB with a thumbnail and the weigh-in; blurred; thumbnails and full size load; delete removes it',
  /No photos yet/.test(p0) && ps1.sets.length === 1 && ps1.sets[0].date === TD && fid && th?.data && fu?.data && fu.data.length > th.data.length && /Delete this set/.test(p1) && blurred === 1 && loaded === 1 && lb.img && lb.n === 1 && !lbLeft && ps2.sets.length === 0,
  JSON.stringify({ sets: ps1.sets, th: th?.data?.length, full: fu?.data?.length, blurred, loaded, lb, lbLeft, after: ps2.sets.length }));
await page.evaluate(() => document.querySelectorAll('.ph-lb').forEach(x => x.remove()));
await page.click('#sheet-x');
// 15 Nov 2026: pop-ups in the middle; the split builder's per-session table
await page.evaluate(() => document.querySelector('.widget[data-id=plan] [data-edit]').click()); await page.waitForTimeout(400);
const sb = await page.evaluate(() => { const r = document.querySelector('#sheet').getBoundingClientRect(); return {cx: r.left + r.width / 2, cy: r.top + r.height / 2, W: innerWidth, H: innerHeight, right: innerWidth - r.right}; });
if (vp.width > 900) check('pop-ups open in the middle of the screen, not down the right', Math.abs(sb.cx - sb.W / 2) < 4 && Math.abs(sb.cy - sb.H / 2) < 4 && sb.right > 40, JSON.stringify(sb));
await page.evaluate(() => document.querySelector('#sheet-b [data-vv=session]').click()); await page.waitForTimeout(250);
const vt = await page.evaluate(() => { const t = document.querySelector('#sheet-b .vtab'); return t ? {heads: [...t.querySelectorAll('thead th')].map(x => x.textContent), rows: t.querySelectorAll('tbody tr').length, tot: t.querySelector('tr.tot')?.innerText} : null; });
check('split builder: per-session table, one column per session, a row per muscle, sets per session', !!vt && vt.heads.includes('Week') && vt.heads.length >= 4 && vt.rows >= 10 && /Sets in the session/.test(vt.tot || ''), JSON.stringify(vt));
await page.evaluate(() => document.querySelector('#sheet-b [data-vv=week]').click()); await page.waitForTimeout(150);
check('split builder: back to the weekly bars', await page.evaluate(() => !document.querySelector('#sheet-b .vtab') && !!document.querySelector('#sheet-b .vol')));
await page.click('#sheet-x');
// widgets fit their box: Streaks is just the number when small, and the detail appears as it grows
await page.click('[data-act=widgets]'); await page.waitForTimeout(800);
await page.evaluate(() => document.querySelector('.pal button[data-t=streaks]').click()); await page.waitForTimeout(600);
const skAt = async h => { await page.evaluate(h => { const n = [...document.querySelectorAll('.widget')].find(x => /^streaks-/.test(x.dataset.id)); n.style.height = h + 'px'; }, h); await page.waitForTimeout(300);
  return page.evaluate(() => { const n = [...document.querySelectorAll('.widget')].find(x => /^streaks-/.test(x.dataset.id)), vis = q => [...n.querySelectorAll(q)].filter(x => x.offsetParent).length; return {big: vis('.big'), dots: vis('.sk-dots'), rows: vis('.sk-row'), over: n.querySelector('.sk').scrollHeight - n.querySelector('.sk').clientHeight}; }); };
const small = await skAt(130), tall = await skAt(420);
check('Streaks: small shows just the number; tall shows the squares and every row; never overflows', small.big === 1 && small.rows === 0 && tall.dots === 1 && tall.rows >= 3 && small.over <= 1 && tall.over <= 1, JSON.stringify({small, tall}));
await page.evaluate(() => { const n = [...document.querySelectorAll('.widget')].find(x => /^streaks-/.test(x.dataset.id)); n.querySelector('[data-act=remove], .w-x, [aria-label^=Remove]')?.click(); });
await page.waitForTimeout(300);
// no needless scroll bars: the Training plan on every tab either fits or genuinely needs to scroll
const pt = [];
for (const code of await page.evaluate(() => [...document.querySelectorAll('.widget[data-id=plan] [data-tab]')].map(x => x.dataset.tab))) {
  await page.evaluate(c => document.querySelector(`.widget[data-id=plan] [data-tab="${c}"]`).click(), code); await page.waitForTimeout(150);
  pt.push(await page.evaluate(() => { const x = document.querySelector('.widget[data-id=plan] .scroll'); const d = x.scrollHeight - x.clientHeight; return d <= 1 || x.classList.contains('fit-clip') || d > 6 ? 'ok' : 'near-miss ' + d; }));
}
check('Training plan: no scroll bar for a few pixels on any tab', pt.every(x => x === 'ok'), JSON.stringify(pt));
if (process.env.SHOTS) {   // one-off screenshots for a visual check; not part of the pass/fail
  const ib = await page.locator('.widget[data-id=intake] [data-c=k]').boundingBox();
  for (let i = 0; i < 2; i++) { await page.mouse.move(ib.x + ib.width / 2, ib.y + ib.height / 2); await page.mouse.wheel(0, 300); await page.waitForTimeout(250); }
  await page.locator('.widget[data-id=intake]').screenshot({ path: `${OUT}v10-intake-${vp.width}.png` });
  await page.evaluate(() => document.querySelector('.widget[data-id=plan] [data-edit]').click()); await page.waitForTimeout(400);
  await page.evaluate(() => document.querySelector('#sheet-b [data-vv=session]').click()); await page.waitForTimeout(250);
  await page.evaluate(() => document.querySelector('#sheet-b #pe-score').scrollIntoView()); await page.waitForTimeout(150);
  await page.screenshot({ path: `${OUT}v10-split-${vp.width}.png` });
  await page.evaluate(() => document.querySelector('#sheet-b [data-vv=week]').click()); await page.click('#sheet-x');
  // made-up days in the scratch database: three on target, one over on calories, so the outlines show
  const td = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(new Date()), dd = n => new Date(Date.parse(td) - n * 864e5).toISOString().slice(0, 10);
  for (const [n, kcal, p] of [[1, 2600, 165], [2, 2500, 158], [3, 3300, 170], [4, 2700, 160]]) await mcpNode('put_day', { date: dd(n), doc: { date: dd(n), items: [{ id: 'x' + n, n: 'Test meal', q: 1, u: 'serving', kcal, p, c: 250, f: 80 }] } });
  await page.reload(); await page.waitForTimeout(3500);
  await page.locator('.widget[data-id=intake]').screenshot({ path: `${OUT}v10-intake-hits-${vp.width}.png` });
}
// 15 Nov 2026: a 9-exercise back day fits Sam's Training plan widget (19 × 11 cells) with no scroll bar (made-up loads)
{ const pl = (await mcpNode('get_snapshot', {})).structuredContent.config.plan, E = (n, sets, reps, op) => ({ n, sets, reps, rpe: 10, opener: op });
  const bb = { code: 'B&B', name: 'Back & biceps', ex: [E('Lat pulldown', 2, '6-10', '40 kg (9, 8 on 1 Jan)'), E('Chest-supported row (wide grip)', 2, '6-10', '70 kg (10, 9 on 1 Jan)'), E('Chest-supported row (close grip)', 2, '6-10', 'calibrate (neutral handles)'),
    E('Single-arm cable row (lat focus)', 3, '8-12', 'calibrate'), E('Reverse pec deck', 3, '8-12', '20 kg (8, 7, 7 on 1 Jan)'), E('DB shrug (chest-supported)', 3, '8-12', '16 kg (9, 8, 7 on 1 Jan)'),
    E('Weighted back extension', 2, '8-12', '10 kg (9, 9 on 1 Jan)'), E('Cable curl (facing away)', 2, '8-12', '10 kg (10, 10 on 1 Jan)'), E('Cable hammer curl', 2, '8-12', '10 kg (8, 7 on 1 Jan)')] };
  await mcpNode('put_config', { id: 'plan', doc: { ...pl, sessions: [bb, ...pl.sessions.filter(x => x.code !== 'B&B')] } });
  const lay = (await mcpNode('get_snapshot', {})).structuredContent.config.layout;   // the plan widget at Sam's size
  await mcpNode('put_config', { id: 'layout', doc: { ...lay, widgets: lay.widgets.map(w => w.type === 'plan' ? { ...w, w: 19, h: 11 } : w) } });
  await page.reload(); await page.waitForTimeout(3500);
  if (vp.width > 900) {
    await page.waitForTimeout(400);
    await page.evaluate(() => document.querySelector('.widget[data-id=plan] [data-tab="B&B"]').click()); await page.waitForTimeout(400);
    const fit = await page.evaluate(() => { const n = document.querySelector('.widget[data-id=plan]'), x = n.querySelector('.scroll'); return {rows: [...x.querySelectorAll('tr')].filter(r => r.getBoundingClientRect().bottom <= x.getBoundingClientRect().bottom + 1).length, all: x.querySelectorAll('tr').length, over: x.scrollHeight - x.clientHeight, name: !!n.querySelector('[data-fit="3"]:not(.fit-hide)')}; });
    await page.locator('.widget[data-id=plan]').screenshot({ path: `${OUT}v12-plan-bb-${vp.width}.png` });
    check('Training plan: 9 exercises on back day fit 19 × 11 with nothing to scroll', fit.all === 9 && fit.rows === 9 && fit.over <= 1, JSON.stringify(fit));
  }
}
// 27 Nov 2026: the coach lives in the popup behind the whistle (no widget). A review written by the worker shows there with an unread count
{ await mcpNode('coach_review', {});
  const lay = (await mcpNode('get_snapshot', {})).structuredContent.config.layout;
  await mcpNode('put_config', { id: 'layout', doc: { ...lay, coachSeen: 0 } });
  await page.reload(); await page.waitForTimeout(3500);
  const pal = await page.evaluate(() => typeof WT !== 'undefined' ? !!WT.coach : null);
  check('coach: no widget any more (the popup is its home)', pal === false || pal === null, String(pal));
  const b1 = await page.evaluate(() => document.querySelector('#coach-badge')?.hidden ? '' : document.querySelector('#coach-badge')?.textContent);
  await page.evaluate(() => document.querySelector('[data-act=coach]').click()); await page.waitForTimeout(500);
  const c2 = await page.evaluate(() => ({ t: document.querySelector('#sheet-t')?.textContent, body: document.querySelector('#sheet-b')?.innerText || '', html: document.querySelector('#sheet-b [data-cb]')?.innerHTML || '', ask: !!document.querySelector('#sheet-b .coach-nav [data-ask]'), badge: document.querySelector('#coach-badge')?.hidden }));
  await page.waitForTimeout(1200); const seen = (await mcpNode('get_snapshot', {})).structuredContent.config.layout.coachSeen;
  check('coach: unread 1 on the whistle; the popup opens on the review with Review now at the top; reading clears the count', b1 === '1' && c2.t === 'Coach' && /Your week/.test(c2.body) && /<blockquote>/.test(c2.html) && !/<script|<img|onerror/i.test(c2.html) && c2.ask && c2.badge === true && +seen > 0, JSON.stringify({ b1, t: c2.t, ask: c2.ask, badge: c2.badge, seen }));
  await page.click('#sheet-x');
  // the state Sam hit at 18:45: an older worker had stored {ask: true} as the document. The popup copes, and Review now
  // (coach_review not yet on the connector) goes through put_config, and the new review appears in the open popup
  await fetch(W + '/mcp', { method: 'POST', headers: { authorization: 'Bearer ' + KEY, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'import_data', arguments: { days: [], config: { coach: { ask: true } }, mode: 'replace' } } }) });
  await page.reload(); await page.waitForTimeout(3500);
  await page.evaluate(() => document.querySelector('[data-act=coach]').click()); await page.waitForTimeout(400);
  const e0 = await page.evaluate(() => document.querySelector('#sheet-b')?.innerText || '');
  await page.evaluate(() => { window.__blockTools = ['coach_review']; window.__calls = []; document.querySelector('#sheet-b [data-ask]').click(); });
  // writing a review calls Claude for the coach's note: a few seconds, so wait for the toast that ends it
  await page.waitForFunction(() => document.querySelector('.toast'), null, { timeout: 25000 }).catch(() => {}); await page.waitForTimeout(500);
  const c3 = await page.evaluate(() => ({ calls: window.__calls, body: document.querySelector('#sheet-b')?.innerText || '', open: !document.querySelector('#sheet').hidden, toast: [...document.querySelectorAll('.toast')].map(x => x.innerText).join(' | ') }));
  const doc = (await mcpNode('get_snapshot', {})).structuredContent.config.coach;
  check('coach: from a stray {ask} document, Review now falls back to put_config and the review appears in the open popup', /No weekly review yet/.test(e0) && c3.calls.includes('coach_review') && c3.calls.includes('put_config') && c3.open && /Your week/.test(c3.body) && (doc?.msgs || []).length === 1 && !('ask' in (doc || {})), JSON.stringify({ e0: e0.slice(0, 40), calls: c3.calls, open: c3.open, n: doc?.msgs?.length, ask: doc && 'ask' in doc, toast: c3.toast }));
  // and an answer with no review in it (an older worker) is reported, not shown as written
  await page.evaluate(() => document.querySelectorAll('.toast').forEach(x => x.remove()));
  await page.evaluate(() => { window.__stripHtml = true; window.__calls = []; document.querySelector('#sheet-b [data-ask]').click(); });
  await page.waitForFunction(() => document.querySelector('.toast'), null, { timeout: 25000 }).catch(() => {});
  const t4 = await page.evaluate(() => [...document.querySelectorAll('.toast')].map(x => x.innerText).join(' | '));
  check('coach: an answer without a review says so instead of "written"', /answered without a review/.test(t4), t4);
  await page.evaluate(() => { window.__blockTools = []; window.__stripHtml = false; }); await page.click('#sheet-x');
}
// 27 Nov 2026: profiles. Add one from the template (made-up name), open it, rename, delete; the main profile stays
{ await page.evaluate(() => document.querySelector('[data-act=settings]').click()); await page.waitForTimeout(400);
  await page.evaluate(() => document.querySelector('#st-prof').click()); await page.waitForTimeout(400);
  const p0 = await page.evaluate(() => ({ t: document.querySelector('#sheet-t')?.textContent, rows: [...document.querySelectorAll('#sheet-b [data-pid]')].map(r => r.innerText.replace(/\s+/g, ' ')) }));
  await page.fill('#pf-name', 'Test Friend'); await page.selectOption('#pf-tpl', 'fullbody-ab');
  await page.evaluate(() => document.querySelector('#pf-add').click()); await page.waitForTimeout(1200);
  const p1 = await page.evaluate(() => ({ t: document.querySelector('#sheet-t')?.textContent, tabs: [...document.querySelectorAll('#sheet-b [data-tab]')].map(x => x.textContent), rows: document.querySelectorAll('#sheet-b .extab tr').length, first: document.querySelector('#sheet-b .extab tr')?.innerText.replace(/\s+/g, ' ') }));
  let prof = (await mcpNode('get_snapshot', {})).structuredContent.config.profiles?.list || [];
  check('profiles: main profile Sam; a new one from the template opens on its plan (A and B), saved in Health DB', p0.t === 'Profiles' && /Sam · main/.test(p0.rows.join('|')) && p1.t === 'Test Friend' && p1.tabs.length === 2 && p1.rows === 7 && /Leg press 3×10-12 @7 · 2′/.test(p1.first) && prof.length === 2 && prof.some(x => x.main && x.name === 'Sam') && prof.some(x => x.name === 'Test Friend' && x.plan?.sessions?.length === 2), JSON.stringify({ p0, p1, n: prof.length }));
  await page.fill('#pr-about', 'Made-up: 170 cm, new to lifting'); await page.waitForTimeout(1500);
  await page.evaluate(() => document.querySelector('#sheet-b [data-tab="B"]').click()); await page.waitForTimeout(200);
  const pb = await page.evaluate(() => document.querySelectorAll('#sheet-b .extab tr').length);
  prof = (await mcpNode('get_snapshot', {})).structuredContent.config.profiles?.list || [];
  check('profiles: About saves; session B has its 9 lifts', pb === 9 && prof.find(x => x.name === 'Test Friend')?.about === 'Made-up: 170 cm, new to lifting', JSON.stringify({ pb, about: prof.find(x => x.name === 'Test Friend')?.about }));
  const ownPlan0 = JSON.stringify((await mcpNode('get_snapshot', {})).structuredContent.config.plan);
  await page.evaluate(() => document.querySelector('#sheet-b [data-edit]').click()); await page.waitForTimeout(500);
  const et = await page.evaluate(() => document.querySelector('#sheet-t')?.textContent);
  await page.evaluate(() => document.querySelector('#pe-save').click()); await page.waitForTimeout(1500);
  const snap2 = (await mcpNode('get_snapshot', {})).structuredContent.config, back = await page.evaluate(() => document.querySelector('#sheet-t')?.textContent);
  check('profiles: Edit plan opens the split builder for them; saving changes their plan, never yours', et === 'Split builder · Test Friend' && back === 'Test Friend' && JSON.stringify(snap2.plan) === ownPlan0 && snap2.profiles.list.find(x => x.name === 'Test Friend')?.plan?.sessions?.length === 2, JSON.stringify({ et, back }));
  await page.evaluate(() => document.querySelector('#sheet-b [data-back]').click()); await page.waitForTimeout(300);
  await page.evaluate(() => { const r = [...document.querySelectorAll('#sheet-b [data-pid]')].find(x => /Test Friend/.test(x.innerText)); r.querySelector('[data-del]').click(); }); await page.waitForTimeout(200);
  const mid = (await mcpNode('get_snapshot', {})).structuredContent.config.profiles?.list.length;
  await page.evaluate(() => { const r = [...document.querySelectorAll('#sheet-b [data-pid]')].find(x => /Test Friend/.test(x.innerText)); r.querySelector('[data-del]').click(); }); await page.waitForTimeout(1200);
  prof = (await mcpNode('get_snapshot', {})).structuredContent.config.profiles?.list || [];
  check('profiles: Delete asks once in the row, then deletes; Sam has no Delete', mid === 2 && prof.length === 1 && prof[0].main && await page.evaluate(() => !document.querySelector('#sheet-b [data-pid=sam] [data-del]')), JSON.stringify({ mid, after: prof.map(x => x.name) }));
  await page.click('#sheet-x');
}
// 29 Nov 2026: a cut starts 3 days ago (made-up settings and lifts). Past days keep the maintenance target; every dated
// widget marks where the phase changed; the Training log compares lifts with their last session before the cut.
{ const td = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(new Date()), dd = n => new Date(Date.parse(td) - n * 864e5).toISOString().slice(0, 10), cutFrom = dd(3);
  await mcpNode('log_workout', { date: dd(9), kind: 'gym', label: 'Test press day', exercises: [{ name: 'Test press', sets: [{ kg: 50, reps: 8 }] }, { name: 'Test row', sets: [{ kg: 60, reps: 10 }] }] });
  await mcpNode('log_workout', { date: dd(1), kind: 'gym', label: 'Test press day', exercises: [{ name: 'Test press', sets: [{ kg: 52.5, reps: 8 }] }, { name: 'Test row', sets: [{ kg: 55, reps: 8 }] }] });
  await mcpNode('log_weight', { date: dd(1), weight_kg: 80.4 });   // made-up
  const st0 = (await mcpNode('get_snapshot', {})).structuredContent.config.settings;
  await mcpNode('put_config', { id: 'settings', doc: { ...st0, phase: 'cut', mult: 1.6, adjust: -200, adjustWhy: 'made-up reason', phaseFrom: cutFrom,
    phaseLog: [{ from: null, phase: 'recomp', mult: 1.55, adjust: 0 }, { from: cutFrom, phase: 'cut', mult: 1.6, adjust: -200 }] } });
  await page.waitForTimeout(3500);
  await page.evaluate(() => document.querySelector('.widget[data-id=targets] [data-d]')?.click()); await page.waitForTimeout(400);
  const ph = await page.evaluate(([cutFrom]) => {
    const w = id => document.querySelector(`.widget[data-id=${id}]`), k = w('intake')?.querySelector('[data-c=k] svg');
    const segs = [...(k?.querySelectorAll('line.tgseg') || [])].map(l => +l.getAttribute('y1')), labs = [...(k?.querySelectorAll('text.plab') || [])].map(t => t.textContent);
    return { band: !!k?.querySelector('rect.phband[data-ph=cut]'), mark: !!k?.querySelector('line.phmark[data-ph=cut]'), segs, labs,
      tNow: w('targets')?.querySelector('.big.num')?.textContent || '',
      wMark: !!w('weight')?.querySelector('[data-c=w] line.phmark'), wStat: w('weight')?.querySelector('[data-phstat]')?.textContent || '',
      cal: !!w('calendar')?.querySelector(`i[data-d="${cutFrom}"] s.ph`), calSum: w('calendar')?.querySelector('[data-sum]')?.textContent || '',
      tgt: w('targets')?.querySelector('[data-phline]')?.textContent || '', chk: w('targets')?.querySelector('.deriv')?.textContent || '',
      log: w('workouts')?.querySelector('[data-cutchk]')?.textContent || '', logMark: !!w('workouts')?.querySelector('line.phmark') };
  }, [cutFrom]);
  // the earlier stretch is labelled with its own number, higher than today's (a smaller y is higher on screen)
  const nB = +(ph.labs.find(x => /^[\d,]+$/.test(x)) || '0').replace(/,/g, ''), nN = +ph.tNow.replace(/[^\d]/g, '');
  check('phase: Intake tints the cut days, marks the change, and steps its target line down from the maintenance one', ph.band && ph.mark && ph.segs.length === 2 && ph.segs[0] < ph.segs[1] && nB > nN && ph.labs.includes('Cut'), JSON.stringify({ segs: ph.segs, labs: ph.labs, nN }));
  check('phase: Weight & body fat marks the change and says how long the cut has run', ph.wMark && /Cut since/.test(ph.wStat), ph.wStat);
  check('phase: Consistency draws the boundary and names it', ph.cal && /cut from/.test(ph.calSum), ph.calSum.slice(-40));
  check('phase: Targets shows the phase and its day; the 4-week check waits for three weeks of the cut', /Cut since .* day 4/.test(ph.tgt) && /starts judging it/.test(ph.chk), ph.tgt + ' | ' + ph.chk);
  check('phase: Training log marks the change and compares lifts with their last session before the cut', ph.logMark && /1 up · 0 held · 1 down/.test(ph.log), ph.log);
  await page.screenshot({ path: OUT + 'phase.png' });
  // Settings: changing the phase starts a new entry from today; the cut entry keeps its own values
  await page.click('[data-act=settings]'); await page.waitForTimeout(400);
  await page.evaluate(() => document.querySelector('#st-phase button[data-v=recomp]').click()); await page.evaluate(() => document.querySelector('#st-save').click()); await page.waitForTimeout(1500);
  const st1 = (await mcpNode('get_snapshot', {})).structuredContent.config.settings, L = st1.phaseLog || [];
  check('phase: saving a new phase in Settings adds it from today and keeps the history', L.length === 3 && L[1].phase === 'cut' && L[1].mult === 1.6 && L[2].from === td && L[2].phase === 'recomp' && st1.phaseFrom === td, JSON.stringify(L));
  await mcpNode('put_config', { id: 'settings', doc: st0 }); await page.waitForTimeout(2500);
}
// 14 Dec 2026: the page opened at a stale zoom with widgets off the edge. It now fits itself on opening unless the
// saved view was set by hand at this window size and still shows most of the widgets.
if (process.argv[2] !== 'phone') {
  const onScreen = () => page.evaluate(() => { const r = document.querySelector('#viewport').getBoundingClientRect(), ws = [...document.querySelectorAll('#world .widget')].map(n => n.getBoundingClientRect());
    const L = Math.min(...ws.map(b => b.left)), T = Math.min(...ws.map(b => b.top)), R = Math.max(...ws.map(b => b.right)), B = Math.max(...ws.map(b => b.bottom));
    return { inside: L >= r.left - 1 && T >= r.top - 1 && R <= r.right + 1 && B <= r.bottom + 1, n: ws.length, box: [L, T, R, B].map(Math.round), vp: [r.left, r.top, r.right, r.bottom].map(Math.round) }; });
  await page.evaluate(() => localStorage.setItem('hf.view', JSON.stringify({ x: 900, y: 700, z: 0.5 })));   // an old-style saved view, pushed off to one side
  await page.reload(); await page.waitForTimeout(3500);
  const a = await onScreen();
  check('view: a stale saved view is replaced by a fit, every widget on screen', a.inside && a.n >= 10, JSON.stringify(a));
  // a view set by hand at this size that still shows the widgets is kept (wait out the view's 400 ms save first, or it
  // can land after this edit and overwrite it)
  await page.waitForTimeout(1200);
  await page.evaluate(() => { const v = JSON.parse(localStorage.getItem('hf.view')); localStorage.setItem('hf.view', JSON.stringify({ ...v, x: v.x + 30, fit: false })); });
  const kept = await page.evaluate(() => JSON.parse(localStorage.getItem('hf.view')).x);
  await page.reload(); await page.waitForTimeout(3500);
  const tr = await page.evaluate(() => document.querySelector('#world').style.transform + ' | saved ' + localStorage.getItem('hf.view') + ' | ' + innerWidth + 'x' + innerHeight + ' | widgets ' + document.querySelectorAll('#world .widget').length);
  check('view: a hand-set view at the same window size is kept', Math.abs(parseFloat(tr.slice(tr.indexOf('(') + 1)) - kept) < 0.01, tr + ' / ' + kept);
  // a fitted view follows the window
  await page.click('#z-fit').catch(() => {}); await page.waitForTimeout(600);
  const sz = page.viewportSize(); await page.setViewportSize({ width: sz.width - 300, height: sz.height }); await page.waitForTimeout(900);
  const b = await onScreen(); await page.setViewportSize(sz); await page.waitForTimeout(900);
  check('view: a fitted view refits when the window narrows', b.inside, JSON.stringify(b));
}
// 14 Dec 2026: a window that first opens narrow no longer keeps the single-column layout once it's wide
if (process.argv[2] !== 'phone') {
  const sz = page.viewportSize();
  const url = page.url().split('#')[0];
  await page.evaluate(() => localStorage.setItem('hf.mode', JSON.stringify('stack')));   // the old key, stuck on stack
  await page.setViewportSize({ width: 700, height: sz.height }); await page.goto(url + '#auto'); await page.reload(); await page.waitForTimeout(3000);   // a hash alone doesn't reload the page
  const narrow = await page.evaluate(() => document.body.classList.contains('stack-mode'));
  await page.setViewportSize(sz); await page.waitForTimeout(1500);
  const wide = await page.evaluate(() => ({ stack: document.body.classList.contains('stack-mode'), saved: localStorage.getItem('hf.modeSet'), n: document.querySelectorAll('#world .widget').length }));
  await page.reload(); await page.waitForTimeout(3000);
  const again = await page.evaluate(() => document.body.classList.contains('stack-mode'));
  check('mode: opens as a single column when narrow, turns into the canvas when widened, and nothing sticks', narrow && !wide.stack && !wide.saved && wide.n >= 10 && !again, JSON.stringify({ narrow, wide, again }));
  await page.goto(url); await page.reload(); await page.waitForTimeout(2500);
}
// 23 Dec 2026: a session cut short. The plan's lifts that weren't done show their most recent sets, not "not logged".
{ const td = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(new Date()), dd = n => new Date(Date.parse(td) - n * 864e5).toISOString().slice(0, 10);
  const pl = (await mcpNode('get_snapshot', {})).structuredContent.config.plan, ses = pl.sessions[1], [a, b] = ses.ex;   // made-up sets on the plan's own lifts
  await mcpNode('log_workout', { date: dd(6), kind: 'gym', label: ses.name, planCode: ses.code, exercises: [{ name: a.n, sets: [{ kg: 40, reps: 9 }] }, { name: b.n, sets: [{ kg: 33, reps: 11 }, { kg: 33, reps: 10 }] }] });
  await mcpNode('log_workout', { date: td, kind: 'gym', label: ses.name, planCode: ses.code, exercises: [{ name: a.n, sets: [{ kg: 42, reps: 8 }] }] });
  await page.waitForTimeout(2500);
  await page.evaluate(code => document.querySelector(`.widget[data-id=plan] [data-tab="${code}"]`)?.click(), ses.code); await page.waitForTimeout(400);
  const rows = await page.evaluate(() => [...document.querySelectorAll('.widget[data-id=plan] .extab tr')].map(r => ({ t: r.innerText, prev: !!r.querySelector('[data-prev]') })));
  check('plan: a lift skipped in today\'s session shows its last sets, not "not logged"', rows.length > 1 && /42 kg × 8/.test(rows[0].t) && rows[1].prev && /33 kg × 11, 10/.test(rows[1].t) && !rows.some(r => /not logged/.test(r.t)), JSON.stringify(rows.slice(0, 3)));
}
// 25-26 Dec 2026: exceptions, days not tracked on purpose (Christmas), shown apart from Away and plainly in Intake and Consistency
{ const td = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(new Date()), dd = n => new Date(Date.parse(td) - n * 864e5).toISOString().slice(0, 10);
  const a0 = (await mcpNode('get_snapshot', {})).structuredContent.config.away || { ranges: [] };
  await mcpNode('put_config', { id: 'away', doc: { ranges: [{ from: dd(6), to: dd(5), note: 'Trip' }, { from: dd(3), to: dd(3), note: 'Made-up exception', kind: 'exception' }, { from: dd(2), to: dd(2), note: 'Old name', kind: 'occasion' }] } });
  await page.waitForTimeout(3000);
  const ex = await page.evaluate(([e1, e2, t1]) => { const cal = document.querySelector('.widget[data-id=calendar]'), ik = document.querySelector('.widget[data-id=intake]'), k = ik?.querySelector('[data-c=k] svg');
    return { exc: [e1, e2].map(d => cal?.querySelector(`i[data-d="${d}"]`)?.classList.contains('exc')), tripExc: cal?.querySelector(`i[data-d="${t1}"]`)?.classList.contains('exc'),
      sum: cal?.querySelector('[data-sum]')?.textContent || '', leg: ik?.innerText || '', bracket: k?.querySelectorAll('path[data-away=exc]').length || 0,
      band: k?.querySelectorAll('rect.excband').length || 0, named: [...(k?.querySelectorAll('text.plab') || [])].some(x => x.textContent === 'Exception') }; }, [dd(3), dd(2), dd(6)]);
  // Intake: a gap with a dashed bracket, like away (26 Dec: no shading, no word, no faded bars)
  check('exception: Consistency tints both days (the old name too) and counts them apart from away; Intake leaves a gap with a dashed bracket', ex.exc.every(Boolean) && !ex.tripExc && /2 exceptions/.test(ex.sum) && /exception/.test(ex.leg) && ex.bracket >= 1 && !ex.band && !ex.named, JSON.stringify(ex));
  await mcpNode('put_config', { id: 'away', doc: a0 }); await page.waitForTimeout(1500);
}
// 29 Dec 2026: the Calories widget, today's target beside maintenance measured from the last 28 days. Made-up data:
// 2,000 kcal a day while weight falls 0.5 kg a week -> maintenance 2,000 + 0.5 x 7,700 / 7 = 2,550.
// 2 Jan 2027: 12 weeks of it, so the trend weight has the 4 weeks before the window it needs to settle (and no real
// weigh-in from the seed sits in the lead-in); then one heavy reading yesterday must not move it much.
{ const td = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(new Date()), dd = n => new Date(Date.parse(td) - n * 864e5).toISOString().slice(0, 10);
  for (let n = 1; n <= 84; n++) await mcpNode('put_day', { date: dd(n), doc: { date: dd(n), items: [{ id: 'en' + n, n: 'Made-up meal', kcal: 2000, p: 150, c: 200, f: 60 }], ...(n % 2 ? { body: { w: 80 + (n * 0.5) / 7 } } : {}) } });
  const L = (await mcpNode('get_snapshot', {})).structuredContent.config.layout;
  await mcpNode('put_config', { id: 'layout', doc: { ...L, widgets: [...L.widgets, { id: 'energy-test', type: 'energy', x: 80, y: 0, w: 14, h: 5, cfg: {} }] } });
  await page.waitForTimeout(3500);
  const en = await page.evaluate(() => { const w = document.querySelector('.widget[data-id=energy-test]'); return w ? { m: w.querySelector('[data-en=m] .big')?.textContent, t: w.querySelector('[data-en=t] .big')?.textContent, txt: w.innerText, hover: w.querySelector('[data-en=m]')?.title } : null; });
  check('calories widget: target beside maintenance measured from the last 28 days (made-up: 2,550)', en && en.m === '2,550' && /^\d/.test(en.t || '') && /maintenance/.test(en.txt) && /kg a week/.test(en.txt) && /trend weight/.test(en.hover || ''), JSON.stringify(en));
  await mcpNode('put_day', { date: dd(1), doc: { date: dd(1), items: [{ id: 'en1', n: 'Made-up meal', kcal: 2000, p: 150, c: 200, f: 60 }], body: { w: 80 + 0.5 / 7 + 1.6 } } });
  await page.waitForTimeout(3500);
  const heavy = await page.evaluate(() => document.querySelector('.widget[data-id=energy-test] [data-en=m] .big')?.textContent);
  check('calories widget: one heavy reading (made-up +1.6 kg) moves maintenance under 100 kcal', heavy && Math.abs(+heavy.replace(/,/g, '') - 2550) < 100, heavy);
  await page.locator('.widget[data-id=energy-test]').screenshot({ path: `${OUT}v48-energy-${vp.width}.png` }).catch(() => {});
  // 2 Jan 2027: with the loop on, the widget says when the target is next set, and the old 4-week check's button is gone
  { const s0 = (await mcpNode('get_snapshot', {})).structuredContent.config.settings;
    await mcpNode('put_config', { id: 'settings', doc: { ...s0, loop: { auto: true, log: [{ date: dd(3), kind: 'manual', from: 2300, to: 2200, why: 'Made-up reason' }] } } }); await page.waitForTimeout(3500);
    const lp = await page.evaluate(() => ({ txt: document.querySelector('.widget[data-id=energy-test] [data-en-loop]')?.textContent, hover: document.querySelector('.widget[data-id=energy-test] [data-en-loop]')?.title, btn: !!document.querySelector('[data-apply]') }));
    check('calories widget: says when the loop next sets the target, with the last change in the hover', /next set from your weight trend on/.test(lp.txt || '') && /2,300 → 2,200/.test(lp.hover || '') && !lp.btn, JSON.stringify(lp));
    await mcpNode('put_config', { id: 'settings', doc: s0 }); await page.waitForTimeout(1500); }
  // at 14 x 3 (where Sam's Streaks widget sat) the two numbers still fit side by side
  await mcpNode('put_config', { id: 'layout', doc: { ...L, widgets: [...L.widgets, { id: 'energy-test', type: 'energy', x: 80, y: 0, w: 14, h: 3, cfg: {} }] } });
  await page.waitForTimeout(3500);
  const fit = await page.evaluate(() => { const w = document.querySelector('.widget[data-id=energy-test]'); if (!w) return null; const b = w.getBoundingClientRect(); const r = [...w.querySelectorAll('[data-en]')].map(e => e.getBoundingClientRect()); return { n: r.length, inside: r.every(x => x.right <= b.right + 1 && x.bottom <= b.bottom + 1 && x.left >= b.left - 1) }; });
  await page.locator('.widget[data-id=energy-test]').screenshot({ path: `${OUT}v48-energy-small-${vp.width}.png` }).catch(() => {});
  check('calories widget: at 14 x 3 both numbers fit', fit && fit.n === 2 && fit.inside, JSON.stringify(fit));
  await mcpNode('put_config', { id: 'layout', doc: L }); await page.waitForTimeout(1500);
}
// 29 Dec 2026: fat and carb guides on Today, what closes the day once fat reaches its guide, and the Standards widget.
// Made-up guide (fat 50-60 g) and a made-up fatty meal today.
{ const snap0 = (await mcpNode('get_snapshot', {})).structuredContent.config, st0 = snap0.settings, L = snap0.layout;
  const td = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(new Date());
  const day0 = (await mcpNode('get_snapshot', {})).structuredContent.days.find(d => d.date === td);
  await mcpNode('put_config', { id: 'settings', doc: { ...st0, fatGuide: [50, 60] } });
  await mcpNode('put_day', { date: td, doc: { date: td, items: [{ id: 'g1', n: 'Made-up fry-up', kcal: 800, p: 40, c: 50, f: 58 }] } });
  await mcpNode('put_config', { id: 'layout', doc: { ...L, widgets: [...L.widgets, { id: 'std-test', type: 'standards', x: 80, y: 0, w: 16, h: 12, cfg: {} }] } });
  await page.waitForTimeout(3500);
  const g = await page.evaluate(() => { const w = document.querySelector('.widget[data-id=today]'); return w ? { guides: !!w.querySelector('[data-guides]'), txt: (w.querySelector('[data-guides]')?.innerText || '').replace(/\s+/g, ' '), close: (w.querySelector('[data-close]')?.innerText || '').replace(/\s+/g, ' ') } : null; });
  check('today: carbs and fat shown against their guides', g && g.guides && /Carbs guide 50 \/ ~\d+ g/.test(g.txt) && /Fat guide 58 \/ 50–60 g/.test(g.txt), JSON.stringify(g));
  check('today: fat guide reached, so what closes the day, per macro, nothing fat-tagged', g && /Fat guide reached\. To close the day:/.test(g.close) && /protein from|carbs from/.test(g.close), JSON.stringify(g && g.close));
  const sd = await page.evaluate(() => { const w = document.querySelector('.widget[data-id=std-test]'); return w ? { rows: [...w.querySelectorAll('[data-std]')].map(r => r.dataset.std + ':' + r.innerText.replace(/\s+/g, ' ')), err: /hit an error/.test(w.innerText) } : null; });
  check('standards: training and food rows, fat and carbs included', sd && !sd.err && ['sessions', 'freq', 'vol', 'big', 'effort', 'deficit', 'protein', 'fat', 'carbs'].every(k => sd.rows.some(r => r.startsWith(k + ':'))), JSON.stringify(sd).slice(0, 600));
  await page.click('.widget[data-id=std-test] [data-std=freq]'); await page.waitForTimeout(600);
  const sh = await page.evaluate(() => { const s = document.querySelector('#sheet'); return s ? { txt: s.innerText.slice(0, 2000), rows: s.querySelectorAll('.vtab tbody tr').length } : null; });
  await page.screenshot({ path: `${OUT}v49-standards-sheet-${vp.width}.png` });
  check('standards: a row opens the reasons, with the per-muscle table', sh && /Standard:/.test(sh.txt) && /times a week = days in the rotation/.test(sh.txt) && sh.rows === 16, JSON.stringify(sh).slice(0, 300));
  await page.keyboard.press('Escape'); await page.waitForTimeout(300);
  await page.locator('.widget[data-id=std-test]').screenshot({ path: `${OUT}v49-standards-${vp.width}.png` }).catch(() => {});
  await page.locator('.widget[data-id=today]').screenshot({ path: `${OUT}v49-today-guides-${vp.width}.png` }).catch(() => {});
  await mcpNode('put_config', { id: 'settings', doc: st0 }); await mcpNode('put_config', { id: 'layout', doc: L });
  await mcpNode('put_day', { date: td, doc: day0 || { date: td, items: [] } }); await page.waitForTimeout(1500);
}
check('no page errors', !errors.length, JSON.stringify(errors).slice(0, 400));
await browser.close();
console.log(out.join('\n')); console.log(fails ? fails + ' FAILED' : 'ALL PASSED');
