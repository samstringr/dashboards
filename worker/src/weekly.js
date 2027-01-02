/* Health DB · weekly.js: the coach's weekly review (Telegram on Sunday evening, /review, and the dashboard's Coach).

   27 Nov 2026, Sam: "every week he would give like feedback… a kind of retrospective of how the week has gone… typical
   coach style advice… to set you up for the next week", and of the retrospective written that day: "this
   justification for maintenance is really cool and important, and it's insights like that that emphasize that I'm
   sticking to the plan and doing it correctly, that I'd like the coach to be able to say in his weekly updates."

   So the review now works out what the numbers MEAN, not only what they were:
   - energy balance: four weeks of intake against the weight trend (see energyBalance). Steady weight on the target = maintenance,
     which a recomp runs on, so the plan is being executed; a trend outside the phase's zone gives the size of the gap
     (1 kg of body tissue taken as about 7,700 kcal, an approximation);
   - which planned sessions were missed this week, not only how many;
   - lift progress with the numbers, and the lifts ready for more load;
   - cardio in WHO-equivalent minutes (vigorous ×2, model.js cardioIntensity) against 150, and steps against 10k.
   Each review is also kept in the 'coach' config document (the last 26), so the dashboard can show it with an unread
   count. Written by code from the log; Claude only writes the coach's paragraph, from these facts and no others. */
import { esc, fmt, mean, uid, addDays, diffDays, dLong, normName, today } from './util.js';
import { dayTotals, targets, weighins, rollAvg, allWorkouts, lastPerf, cardioIntensity, addLoadDue, engineAt, PHASES } from './model.js';
import { getConfig, putConfig } from './store.js';
import { awayOn } from './extras.js';
import { coachNote } from './coach.js';
import { loopLine } from './loop.js';

const e1 = s => s && s.r > 0 ? (s.kg > 0 ? s.kg * (1 + s.r / 30) : s.r) : null;   // Epley, as in coach.js
const kgS = k => k == null ? 'BW' : fmt(k, k % 1 ? 1 : 0);
export const CARDIO_TARGET = 150, STEP_TARGET = 10000;
// kg per week each phase aims for (the dashboard's PHASES zones, per 4 weeks, divided by 4)
// cut (29 Nov 2026): −0.3 to −0.6 a week around the 0.5 kg a week Sam chose (it was −0.125 to −0.375, centred on a −300 cut)
const ZONE = { recomp: [-0.125, 0.25], gain: [0.125, 0.375], cut: [-0.6, -0.3] };

/* Energy balance over the 28 days to `end` (27 Nov 2026, second version). The first compared two 7-day averages two
   weeks apart, and one high weigh-in standing alone in its week made a month that was really flat read as a large
   deficit. Then: the trend was the median of the slopes between every pair of weigh-ins in four weeks (Theil–Sen), and
   it needs 6 weigh-ins spanning 14 days; intake is the mean of the full, non-away days in the same four weeks (10 at
   least). Four weeks also matches the dashboard's 4-week check in Targets.
   Third version (2 Jan 2027, Sam: the dashboard showed target and maintenance as the same number): Theil–Sen on
   8-10 raw readings was still too jumpy. One heavy reading a few days after a holiday moved the dashboard's maintenance
   by hundreds of kcal overnight. The slope now comes from the trend weight (The Hacker's Diet): kept weigh-ins as a daily
   line, smoothed 10% a day, then Theil–Sen on that line. Simulated, it halves the spread (±160 kcal to ±90) with no bias,
   given 4 weeks of readings before the window to settle; without them the raw readings are used, as before. Kept
   weigh-ins: not on an away or exception day, nor in the 3 days after one (the coach had kept them all). Same method
   and numbers as the dashboard's maintenance(): see the comment there. */
const TREND_A = 0.1, TREND_WARM = 28, TREND_LEAD = 56;
export function medianSlope(pts) {
  const sl = []; for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) { const dx = pts[j][0] - pts[i][0]; if (dx) sl.push((pts[j][1] - pts[i][1]) / dx); }
  if (!sl.length) return null; sl.sort((p, q) => p - q); const m = sl.length >> 1;
  return sl.length % 2 ? sl[m] : (sl[m - 1] + sl[m]) / 2;
}
const keptWeighIn = (ctx, d) => !awayOn(ctx, d) && ![1, 2, 3].some(k => awayOn(ctx, addDays(d, -k)));
export function trendLine(ctx, from, end) {
  const wl = weighins(ctx.days).filter(x => x.w && x.date >= addDays(from, -TREND_LEAD) && x.date <= end && keptWeighIn(ctx, x.date)).sort((p, q) => p.date < q.date ? -1 : 1);
  if (!wl.length || diffDays(wl[0].date, from) < TREND_WARM) return null;
  const out = []; let t = null, i = 0;
  for (let d = wl[0].date; d <= end; d = addDays(d, 1)) {
    while (i + 1 < wl.length && wl[i + 1].date <= d) i++;
    const a = wl[i], b = wl[i + 1], v = b ? a.w + (b.w - a.w) * diffDays(a.date, d) / diffDays(a.date, b.date) : a.w;
    t = t == null ? v : t + TREND_A * (v - t);
    if (d >= from) out.push({ date: d, t });
  }
  return out;
}
/* THE FOOD THE TREND HAS SEEN (2 Jan 2027). The trend weight trails the scale by about 9 days, so for weeks after a
   change in eating a plain average holds food the trend hasn't shown yet: a target just lowered reads as maintenance
   lower still. Simulated, that made the loop cut about 120 kcal too deep by its second check. Smoothing the food the same
   10% a day gives both sides the same lag, and the error goes. Days that don't count are skipped. */
function foodSeen(ctx, from, end) {
  const td = today(), by = new Map(ctx.days.map(d => [d.date, d])); let e = null, sum = 0, n = 0;
  for (let d = addDays(from, -TREND_LEAD); d <= end; d = addDays(d, 1)) {
    const t = d < td && !awayOn(ctx, d) && by.has(d) ? dayTotals(by.get(d)) : null;
    if (t && t.kcal != null && !t.void && !t.partial) e = e == null ? t.kcal : e + TREND_A * (t.kcal - e);
    if (d >= from && e != null) { sum += e; n++; }
  }
  return n ? sum / n : null;
}
export function energyBalance(ctx, end) {
  const from = addDays(end, -27), td = today(), wl = weighins(ctx.days).filter(x => x.w && x.date >= from && x.date <= end && keptWeighIn(ctx, x.date)).sort((p, q) => p.date < q.date ? -1 : 1);
  const food = ctx.days.filter(d => d.date >= from && d.date <= end && d.date < td && !awayOn(ctx, d.date)).map(d => dayTotals(d)).filter(t => t && t.kcal != null && !t.void && !t.partial);
  if (food.length < 10 || wl.length < 6 || diffDays(wl[0].date, wl[wl.length - 1].date) < 14) return null;
  const tr = trendLine(ctx, from, end);
  const perDay = tr ? medianSlope(tr.map(p => [diffDays(from, p.date), p.t])) : medianSlope(wl.map(x => [diffDays(from, x.date), x.w]));
  const E = engineAt(ctx.settings, end), intake = mean(food.map(t => t.kcal)), slope = perDay * 7, phase = ZONE[E.phase] ? E.phase : 'recomp', z = ZONE[phase];
  // a phase younger than three weeks isn't judged on its rate (29 Nov 2026): the four weeks are mostly the phase before
  // it, so a new cut would read as "not losing". Maintenance still stands: it's intake against the trend, whatever the plan.
  const early = E.since && diffDays(E.since, end) < 21;
  return { intake, n: food.length, weighins: wl.length, slope, how: tr ? 'trend' : 'raw', maint: (tr ? foodSeen(ctx, from, end) : intake) - slope * 7700 / 7, phase, since: E.since, verdict: early ? 'early' : slope < z[0] ? 'below' : slope > z[1] ? 'above' : 'in' };
}
/* Lifts on a cut (29 Nov 2026, Sam: "make sure that I'm still progressing and not cutting too much so that the lifts are
   being sacrificed"). Each lift trained since the phase began against its last session before it (within 6 weeks), by
   the best set's Epley estimate, reps for a bodyweight lift. Up +1%, down −3% (a session-to-session wobble is about 2%).
   Two or more lifts down two sessions running: the deficit is costing muscle, so eat 150 more, keep the loads. The
   dashboard's Training log runs the same rule. */
export function phaseLifts(ctx, since, end) {
  const out = { up: [], held: [], down: [], deep: [] }; if (!since) return out;
  const best = sets => Math.max(0, ...(sets || []).filter(x => x.r > 0).map(x => x.kg > 0 ? x.kg * (1 + x.r / 30) : +x.r));
  const by = new Map();
  for (const w of allWorkouts(ctx.days)) if (w.kind === 'gym' && w.date <= end) for (const e of (w.ex || [])) {
    const v = best(e.sets); if (!v || !e.n) continue; const k = normName(e.n);
    (by.get(k) || by.set(k, { n: e.n, h: [] }).get(k)).h.push({ date: w.date, v });
  }
  for (const { n, h } of by.values()) {
    h.sort((a, b) => a.date < b.date ? -1 : 1);
    const pre = h.filter(x => x.date < since && diffDays(x.date, since) <= 42).pop(), inP = h.filter(x => x.date >= since);
    if (!pre || !inP.length) continue;
    const r = inP.map(x => x.v / pre.v - 1), L = { n, pct: r[r.length - 1] };
    (L.pct >= 0.01 ? out.up : L.pct <= -0.03 ? out.down : out.held).push(L);
    if (r.length >= 2 && r.slice(-2).every(x => x <= -0.03)) out.deep.push(L);
  }
  return out;
}
function creatineDays(ctx, end) {
  const first = ctx.days.filter(d => d.supps?.creatine).map(d => d.date).sort()[0];
  return first && first <= end ? diffDays(first, end) + 1 : null;
}

/* ---------- the seven days ending on `end` ---------- */
/* BLOCK CHECK (29 Dec 2026, Sam: "when it should be nearing that time for a true mesocycle change, it'd be nice to know
   and have it explained by the coach"). A mesocycle is a planned block (the plan's length in sessions, the last
   microcycle a deload), so where the block stands is counted, not guessed. A plateau doesn't end a block; it decides what
   the next one changes. A lift has stalled when it has been done 4+ times in the block and none of its last 3 sessions
   beat its best (estimated 1RM, Epley, +0.5%); 2 sessions without a new best is one to watch. From 8 sessions before
   the deload (about two weeks) the review says what the next block keeps and what it changes. */
export function blockFacts(ctx, end) {
  const P = ctx.plan; if (!P?.sessions?.length || !P.length) return null;
  const codes = P.sessions.map(s => s.code), n = codes.length;
  const done = allWorkouts(ctx.days).filter(w => w.planCode && codes.includes(w.planCode) && (!P.start || w.date >= P.start) && w.date <= end);
  const count = done.length, len = +P.length, dl0 = len - n + 1, next = count + 1;
  const best = sets => Math.max(0, ...(sets || []).map(e1).filter(v => v != null));
  const lifts = [...new Set(P.sessions.flatMap(s => s.ex.map(e => e.n)))].map(name => {
    const k = normName(name), h = done.slice().reverse().map(w => (w.ex || []).find(e => normName(e.n) === k)).filter(Boolean).map(e => best(e.sets)).filter(v => v > 0);
    let top = 0, since = 0; for (const v of h) { if (v > top * 1.005) { top = v; since = 0; } else since++; }
    return { n: name, times: h.length, since };
  });
  const from = addDays(end, -27), gym = allWorkouts(ctx.days).filter(w => w.kind === 'gym' && w.date >= from && w.date <= end).length;
  const pace = gym / 4, toDeload = Math.max(0, dl0 - next), inDeload = next >= dl0 && count < len;
  return { name: String(P.name || 'Plan').split(' — ')[0], count, len, dl0, next, toDeload, inDeload, ended: count >= len, pace,
    eta: pace > 0 && toDeload > 0 ? addDays(end, Math.round(toDeload / pace * 7)) : null,
    stalled: lifts.filter(l => l.times >= 4 && l.since >= 3).map(l => l.n), watch: lifts.filter(l => l.times >= 3 && l.since === 2).map(l => l.n),
    rising: lifts.filter(l => l.times >= 2 && l.since <= 1).length, tracked: lifts.filter(l => l.times >= 2).length };
}
export function weeklyFacts(ctx, end) {
  const from = addDays(end, -6), prevFrom = addDays(from, -7), T = targets(ctx, end), td = today();
  const inWk = d => d >= from && d <= end, days = ctx.days.filter(d => inWk(d.date));
  /* 15 Nov 2026 (Sam: the week's average food was 2,119 because a holiday day and an unfinished day counted).
     Food counts only days that are over and not away. Gym sessions planned scale down by the days away. */
  const wkDays = Array.from({ length: 7 }, (_, i) => addDays(from, i)), away = wkDays.filter(d => awayOn(ctx, d)), open = wkDays.filter(d => !awayOn(ctx, d) && d < td);
  const food = days.filter(d => open.includes(d.date)).map(d => ({ d, t: dayTotals(d) })).filter(x => x.t && x.t.kcal != null && !x.t.void && !x.t.partial);
  const tots = food.map(x => x.t);
  const kg = T.ok ? T.w : null, ws = allWorkouts(ctx.days).filter(w => inWk(w.date)), gym = ws.filter(w => w.kind === 'gym');
  const card = ws.filter(w => w.kind !== 'gym').map(w => ({ w, I: cardioIntensity(w, kg) })), other = card.filter(x => x.I.band !== 'light'), light = card.filter(x => x.I.band === 'light');
  const wl = weighins(ctx.days).filter(x => x.w), wNow = wl.some(x => inWk(x.date)) ? rollAvg(wl, end, 'w') : null, wPrev = rollAvg(wl, addDays(end, -7), 'w');
  // lifts: the first set of each exercise this week against the last time it was done before this week
  const before = ctx.days.filter(d => d.date < from), ups = [], downs = [], seen = new Set();
  for (const w of gym.slice().reverse()) for (const e of (w.ex || [])) {
    const k = normName(e.n); if (seen.has(k)) continue; seen.add(k);
    const p = lastPerf(before, e.n), a = e1(p?.sets?.[0]), b = e1(e.sets?.[0]); if (a == null || b == null) continue;
    const said = `${e.n} ${kgS(p.sets[0].kg)}×${p.sets[0].r} → ${kgS(e.sets[0].kg)}×${e.sets[0].r}`;
    if (b > a * 1.005) ups.push({ n: e.n, said, gain: b / a }); else if (b < a * 0.995) downs.push({ n: e.n, said });
  }
  ups.sort((p, q) => q.gain - p.gain);
  // the plan's lifts done this week whose first set reached the top of the range
  const loadDue = [];
  for (const w of gym) { const s = ctx.plan?.sessions?.find(x => x.code === w.planCode); if (!s) continue;
    for (const pe of s.ex) { const lg = (w.ex || []).find(x => normName(x.n) === normName(pe.n)); if (addLoadDue(pe, lg) && !loadDue.includes(pe.n)) loadDue.push(pe.n); } }
  const done = new Set(gym.map(w => w.planCode || String(w.label || '').split(' · ')[0]).filter(Boolean)),   // a session logged without its code still carries it in the label ("L · Legs")
    missed = (ctx.plan?.sessions || []).filter(s => !done.has(s.code)).map(s => s.name || s.code);
  const want = ctx.plan?.perWeek ? Math.floor(ctx.plan.perWeek * (7 - away.length) / 7) : null;
  const stepT = +ctx.settings?.stepTarget > 0 ? +ctx.settings.stepTarget : STEP_TARGET, stepD = days.filter(d => d.steps != null && d.stepsAt !== d.date);
  return { from, end, T, open: open.length, away: away.length, occ: away.filter(d => ['exception', 'occasion'].includes(awayOn(ctx, d)?.kind)).length, awayFrom: away[0], awayTo: away[away.length - 1], logged: tots.length,
    hit: T.ok ? food.filter(x => { const t = targets(ctx, x.d.date); return t.ok && x.t.p >= t.protein - 0.5; }).length : null, kcal: mean(tots.map(t => t.kcal)), prot: mean(tots.map(t => t.p)),
    gym: gym.length, want, codes: gym.map(w => w.planCode || w.label || 'gym').reverse(), missed,
    cardioMin: other.reduce((a, x) => a + (+x.w.min || 0), 0), cardioEq: other.reduce((a, x) => a + x.I.eq, 0), cardioVig: other.filter(x => x.I.band === 'vigorous').reduce((a, x) => a + (+x.w.min || 0), 0),
    cardioN: other.length, cT: +ctx.plan?.cardioMin > 0 ? +ctx.plan.cardioMin : CARDIO_TARGET, lightN: light.length, lightMin: light.reduce((a, x) => a + (+x.w.min || 0), 0),
    steps: mean(stepD.map(d => +d.steps)), stepDays: stepD.length, stepHit: stepD.filter(d => +d.steps >= stepT).length, stepT,
    wNow, wPrev: wNow != null ? wPrev : null, weighed: wl.filter(x => inWk(x.date)).length, ups, downs, loadDue, lifts: seen.size, prevFrom,
    eb: energyBalance(ctx, end), creatine: creatineDays(ctx, end), block: blockFacts(ctx, end), ph: (() => { const E = engineAt(ctx.settings, end);
      return E.phase !== 'recomp' && E.since && E.since <= end ? { key: E.phase, label: PHASES[E.phase].label, since: E.since, day: diffDays(E.since, end) + 1, lifts: phaseLifts(ctx, E.since, end) } : null; })() };
}
// what the energy balance means, in a sentence (null when there isn't enough to say)
export function balanceLine(F) {
  const b = F.eb; if (!b) return null;   // not enough weigh-ins or logged days in four weeks: say nothing rather than guess
  if (b.verdict === 'early') return { good: true, text: `${b.phase === 'cut' ? 'Cut' : 'Lean gain'} since ${dLong(b.since)}: too early to judge its rate (from ${dLong(addDays(b.since, 21))}). Over the last four weeks, mostly before it: weight ${b.slope >= 0 ? '+' : '−'}${fmt(Math.abs(b.slope), 2)} kg a week on ${fmt(b.intake)} kcal a day, so maintenance is about ${fmt(Math.round(b.maint / 10) * 10)}.` };
  const kgw = v => `${v >= 0 ? '+' : '−'}${fmt(Math.abs(v), 2)} kg a week`, trend = `${kgw(b.slope)} over four weeks, ${b.weighins} weigh-ins`;
  const cr = F.creatine && F.creatine <= 28 && b.slope >= -0.05 ? ` Creatine (day ${F.creatine}) holds a little extra water at first, so a steady scale can hide some fat loss.` : '';
  // steady weight says maintenance is what he ATE; that only vouches for the target when he ate about the target
  const off = F.T?.ok ? b.intake - F.T.kcal : 0;
  if (b.verdict === 'in' && b.phase === 'recomp' && Math.abs(off) > 150) return { good: true, text: `Weight steady (${trend}) on ${fmt(b.intake)} kcal a day: that's your maintenance, about ${fmt(Math.round(Math.abs(off) / 10) * 10)} ${off < 0 ? 'under' : 'over'} the ${fmt(F.T.kcal)} target. A recomp runs on maintenance, so either eat to the target or let the next target check move it.${cr}` };
  if (b.verdict === 'in') return { good: true, text: b.phase === 'recomp'
    ? `Weight steady (${trend}) on ${fmt(b.intake)} kcal a day: that's your maintenance, which is exactly what a recomp runs on. The calorie target is right and you're executing the plan.${cr}`
    : `Weight ${trend}, on ${fmt(b.intake)} kcal a day: inside the ${b.phase === 'gain' ? 'lean-gain' : 'cut'} zone, so the target is doing its job.${cr}` };
  const gap = Math.round(Math.abs(b.intake - b.maint) / 10) * 10;
  return { good: false, text: `Weight ${trend}, on ${fmt(b.intake)} kcal a day: about ${fmt(gap)} kcal a day ${b.slope < 0 ? 'under' : 'over'} maintenance (≈ ${fmt(Math.round(b.maint / 10) * 10)}), ${b.verdict === 'below' ? 'more of a deficit' : 'more of a surplus'} than ${b.phase === 'recomp' ? 'a recomp wants' : 'this phase wants'}.${F.T.ok ? ` Aim for the full ${fmt(F.T.kcal)}.` : ''}${cr}` };
}
export function weeklyHtml(F) {
  const good = [], fix = [], bl = balanceLine(F), short = F.cT - F.cardioEq;
  if (F.want != null) (F.gym >= F.want ? good : fix).push(F.gym >= F.want ? `Trained ${F.gym} times (plan: ${F.want}–${F.want + 1} a week)` : `${F.gym} gym session${F.gym === 1 ? '' : 's'} against ${F.want}–${F.want + 1} planned${F.gym && F.missed.length ? `; not trained this week: ${F.missed.map(esc).join(', ')}` : ''}`);
  if (bl) (bl.good ? good : fix).push(esc(bl.text));
  if (F.ups.length) good.push(`${F.ups.length} lift${F.ups.length === 1 ? '' : 's'} up on last time: ${F.ups.slice(0, 3).map(u => esc(u.said)).join('; ')}`);
  const PL = F.ph?.lifts, nPL = PL ? PL.up.length + PL.held.length + PL.down.length : 0;
  if (PL && PL.deep.length >= 2) fix.push(`${PL.deep.length} lifts down two sessions running on the ${F.ph.label.toLowerCase()} (${PL.deep.slice(0, 3).map(x => esc(x.n)).join(', ')}): the deficit is costing strength. Add 150 kcal a day and keep the loads`);
  else if (nPL) (PL.down.length > PL.up.length ? fix : good).push(`Lifts on the ${F.ph.label.toLowerCase()}, each against its last session before ${dLong(F.ph.since)}: ${PL.up.length} up, ${PL.held.length} held, ${PL.down.length} down${PL.down.length ? ` (${PL.down.slice(0, 3).map(x => esc(x.n)).join(', ')})` : ''}`);
  if (F.loadDue.length) good.push(`Ready for more load next time: ${F.loadDue.slice(0, 4).map(esc).join(', ')}`);
  const B = F.block;
  if (B && B.tracked) {
    if (B.stalled.length) fix.push(`No new best in 3 sessions: ${B.stalled.slice(0, 4).map(esc).join(', ')}. In the next block, swap ${B.stalled.length === 1 ? 'it' : 'them'} for a variation or change the rep range`);
    else good.push(`${B.rising} of ${B.tracked} lifts set a best in their last 2 sessions${B.watch.length ? `; watch ${B.watch.slice(0, 3).map(esc).join(', ')} (2 sessions without one)` : ': no plateau'}`);
    if (B.toDeload <= 8 || B.inDeload || B.ended) (B.ended ? fix : good).push(B.ended ? `${esc(B.name)} is done: start the next mesocycle. Keep the lifts still rising${B.stalled.length ? `; change ${B.stalled.slice(0, 3).map(esc).join(', ')}` : ''}`
      : B.inDeload ? `Deload now (sessions ${B.dl0}–${B.len}): same exercises, about half the sets, 3 reps in reserve. The next mesocycle starts after it`
      : `Deload in ${B.toDeload} session${B.toDeload === 1 ? '' : 's'}${B.eta ? ` (about ${dLong(B.eta)})` : ''}, then the next mesocycle: it keeps what is still rising${B.stalled.length || B.watch.length ? ` and changes ${[...B.stalled, ...B.watch].slice(0, 3).map(esc).join(', ')} if ${B.stalled.length + B.watch.length === 1 ? 'it hasn’t' : 'they haven’t'} moved by then` : ''}`);
  }
  if (F.open && F.logged >= F.open - 1) good.push(`Food logged on ${F.logged} of ${F.open} days`); else if (F.open) fix.push(`Food logged on ${F.logged} of ${F.open} days: the targets are only as good as the log`);
  if (F.hit != null && F.logged) (F.hit >= Math.max(1, F.logged - 1) ? good : fix).push(`Protein floor (${F.T.protein} g) hit on ${F.hit} of ${F.logged} logged days`);
  if (short <= 0) good.push(`Cardio ${fmt(F.cardioEq)} of ${F.cT} min${F.cardioVig ? ` (${fmt(F.cardioVig)} vigorous, counted twice)` : ''}`);
  else fix.push(`Cardio ${fmt(F.cardioEq)} of ${F.cT} min: ${fmt(short)} more, or ${fmt(Math.ceil(short / 2))} if it's vigorous`);
  // a brisk walk is about 100 steps a minute, so the gap in steps ÷ 100 is the walk that closes it (to the next 5 min, at most 60)
  if (F.steps != null) (F.steps >= F.stepT ? good : fix).push(`Steps ${fmt(F.steps)} a day against ${fmt(F.stepT)}${F.steps < F.stepT ? `: a ${fmt(Math.min(60, Math.ceil((F.stepT - F.steps) / 100 / 5) * 5))}-minute walk a day closes it` : ''}`);
  if (!F.weighed) fix.push('No weigh-in this week: Mon, Wed and Fri mornings keep the trend honest');
  if (F.downs.length && !F.ups.length) fix.push(`${F.downs.length} lift${F.downs.length === 1 ? '' : 's'} down on last time`);
  const focus = PL && PL.deep.length >= 2 ? 'Eat 150 more a day and keep every load: two lifts falling twice in a row means the deficit is eating into muscle.'
    : F.want != null && F.gym < F.want ? `Get to ${F.want} sessions${F.missed.length ? `, starting with ${esc(F.missed[0])}` : ''}: the plan only works at its frequency.`
    : F.hit != null && F.logged && F.hit < F.logged - 1 ? `Protein: ${F.T.protein} g every day. Front-load it: 40 g by lunch makes the floor easy.`
    : F.open && F.logged < F.open - 1 ? 'Log every day, even roughly.'
    : short > 30 ? `Cardio: ${fmt(Math.ceil(short / 2))} vigorous minutes, about 20 after each of your next sessions.`
    : F.ups.length ? 'Same again: one more rep or the next load on every first set.' : 'One more rep on the first set of each lift.';
  /* FORMAT B, "clean list" (29 Dec 2026, Sam picked it from four mock-ups): the week in three or four short lines, the
     lists folded into quotes that open with a tap, the coach's verdict as the headline. Fits one phone screen. */
  const k = v => v >= 1000 ? fmt(v / 1000, 1) + 'k' : fmt(v);
  const stats = [`🏋️ ${F.gym} gym · 🏃 ${fmt(F.cardioEq)}/${F.cT} min${F.steps != null ? ` · 👟 ${k(F.steps)}` : ''}${F.lightN ? ` · ${F.lightN} light cardio${F.lightMin ? ', ' + fmt(F.lightMin) + ' min' : ''}` : ''}`,
    `🍽 ${F.logged ? `${fmt(F.kcal)} kcal · ${fmt(F.prot)} g P` : 'nothing complete logged'}${F.wNow != null ? ` · ⚖️ ${fmt(F.wNow, 2)} kg${F.wPrev != null ? ` (${F.wNow - F.wPrev >= 0 ? '+' : '−'}${fmt(Math.abs(F.wNow - F.wPrev), 2)})` : ''}` : ''}`,
    B ? (B.ended ? '🧱 Block done: the next mesocycle starts' : `🧱 Session ${B.count} of ${B.len} · ${B.inDeload ? 'deload now' : `deload in ${B.toDeload}${B.eta ? ` (~${dShortW(B.eta)})` : ''}`}`) : '',
    F.away ? `${F.occ === F.away ? `⏸ Exception${F.away > 1 ? 's' : ''}` : '🏝 Away'} ${rangeW(F.awayFrom, F.awayTo)}: not counted` : ''].filter(Boolean);
  return { head: `📊 <b>Your week</b> · ${rangeW(F.from, F.end)}${F.ph ? ` · ${esc(F.ph.label.toLowerCase())} day ${F.ph.day}` : ''}`, stats: stats.join('\n'), good, fix, focus };
}
const MONW = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dShortW = s => { const [, m, d] = String(s).split('-').map(Number); return `${d} ${MONW[m - 1]}`; };
const rangeW = (a, b) => { if (!b || a === b) return dShortW(a); const [, m1, d1] = a.split('-').map(Number), [, m2] = b.split('-').map(Number); return m1 === m2 ? `${d1}–${dShortW(b)}` : `${dShortW(a)} – ${dShortW(b)}`; };
/* The coach's first sentence is the verdict and goes under the title in bold (the prompt asks for a one-sentence
   verdict first); the rest of the paragraph folds into a Coach quote. With no note: a count of the two lists. */
export const joinWeekly = (H, note) => {
  const n = String(note || '').trim(), m = n.match(/^[^.!?]+[.!?]/), verdict = m ? m[0] : H.fix.length ? `${H.good.length} went well, ${H.fix.length} to improve.` : 'On track.', rest = m ? n.slice(m[0].length).trim() : '';
  const fold = (title, list) => list.length ? `<blockquote expandable><b>${title} · ${list.length}</b>\n${list.map(x => '• ' + x).join('\n')}</blockquote>` : '';
  return [`${H.head}\n<b>${esc(verdict)}</b>`, H.stats, [fold('✅ Went well', H.good), fold('🛠 To improve', H.fix), rest ? `<blockquote expandable><b>🧭 Coach</b>\n${esc(rest)}</blockquote>` : ''].filter(Boolean).join('\n'), `🎯 <b>Next week:</b> ${H.focus}`].filter(Boolean).join('\n\n');
};
const WEEKLY_SYSTEM = `You are Sam's coach writing the retrospective at the bottom of his weekly review; the numbers are listed above it, so don't repeat them line by line. British English, plain text only (no markdown, lists or emoji), four to six sentences. Open with a one-sentence verdict on the week (it is shown on its own, in bold, as the headline). Then say what the numbers MEAN, picking the one or two that matter most: for example weight steady on the target calories means maintenance is confirmed and he is executing the recomp correctly; lifts going up means progressive overload is working; missed sessions mean those muscles got less than the plan needs. Then what to do next week and why, and end with one short line of encouragement, like a good coach: direct, warm, never gushing. Use ONLY the facts given: never state a number, load or target that is not in them, and never contradict them. Sam's aim is muscle growth with strength rising, at about 12% body fat. When the facts say he's on a cut, the aim for now is to get leaner while keeping every lift: strength held or rising is the win, and lifts falling means eat a little more, never lift lighter. When the facts mention the deload, the next mesocycle or lifts without a new best, explain in a sentence or two what that means: a mesocycle is a planned block that ends in a deload so fatigue drops and fitness shows; a plateau doesn't end the block, it decides what the next one changes (lifts still rising stay, stalled ones get a variation or a new rep range).`;
export async function weeklyReview(env, ctx, end, { store = true } = {}) {
  const F = weeklyFacts(ctx, end), H = weeklyHtml(F), loop = F.T.ok ? loopLine(ctx.settings, end, F.T.kcal) : '';
  if (loop) H.stats += '\n' + loop;
  const note = await coachNote(env, 'weekly review', [H.stats, 'Went well:\n' + H.good.join('\n'), 'To improve:\n' + H.fix.join('\n'), 'Focus: ' + H.focus].join('\n').replace(/<[^>]+>/g, ''), WEEKLY_SYSTEM, 25000);
  const html = joinWeekly(H, note);
  if (store && env.DB) await saveCoach(env, { kind: 'weekly', from: F.from, end: F.end, title: `${dLong(F.from)} – ${dLong(F.end)}`, html, note, focus: H.focus.replace(/<[^>]+>/g, '') });
  return html;
}
// the 'coach' config document: the last 26 reviews, newest last; a new review of the same week replaces the old one
export async function saveCoach(env, msg) {
  // { ask } is a request, never part of the document (an older worker once stored it, 27 Nov 2026)
  const { ask, ...doc } = (await getConfig(env, 'coach')) || { msgs: [] };
  const msgs = (doc.msgs || []).filter(m => !(m.kind === msg.kind && m.end === msg.end));
  msgs.push({ id: uid(), at: Date.now(), ...msg });
  msgs.sort((a, b) => a.end < b.end ? -1 : a.end > b.end ? 1 : a.at - b.at);
  await putConfig(env, 'coach', { ...doc, msgs: msgs.slice(-26) });
}
