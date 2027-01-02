/* Health DB · loop.js: the calorie target sets itself from the weight trend.

   2 Jan 2027, Sam: "I want the truest way to know my maintenance and… my deficit calories… that should be the thing that
   drives everything", then picked "fully automatic". WHY: the target had been a formula plus a correction measured once,
   when the cut began. Walking, creatine water and a holiday all moved after that, and nothing compared the result with
   the scale, so a planned deficit ran for weeks at a fraction of its size.

   The rule, at the Sunday review, at least 13 days after the last change (so every second Sunday):
     maintenance = logged intake − the trend weight's change, over the last 28 days (energyBalance in weekly.js)
     target      = maintenance + the phase's aim (kg a week × 7,700 ÷ 7)
   Maintenance is in LOGGED calories, and so is the target, so steady under- or over-logging cancels out.

   The limits, and why each one is there:
   - at most 200 kcal a step: four weeks of weigh-ins pin maintenance to about ±90 kcal at best, and the trend trails a
     change in eating by about 9 days, so one check may be somewhat off; the next one puts it right;
   - under 50 kcal is left alone: smaller than the measurement can see;
   - 20 complete food days and a settled trend weight, or no change: a thin log would be steering on a guess;
   - no cut with 3+ away or exception days in the window: what they added is on the scale but not in the average, so
     maintenance reads low and the cut would be too deep;
   - no cut while 2+ lifts are down two sessions running (phaseLifts): keeping the lifts is the point of a slow cut;
   - never under BMR.
   Raising the target is never held back by the last three. A hold is looked at again the next Sunday.
   Every change is a new phaseLog entry, so past days keep the target they had. settings.loop.auto = false stops it. */
import { addDays, diffDays, fmt, esc, dLong, today } from './util.js';
import { targets, engineAt, PHASES } from './model.js';
import { getConfig, putConfig } from './store.js';
import { awayOn } from './extras.js';
import { energyBalance, phaseLifts } from './weekly.js';

export const LOOP = { every: 13, step: 200, least: 50, days: 20, untracked: 3 };
const r10 = v => Math.round(v / 10) * 10;
const isSunday = d => new Date(d + 'T12:00:00Z').getUTCDay() === 0;
export function lastChange(st) {
  return [...(st?.phaseLog || []).map(x => x.from), ...(st?.loop?.log || []).filter(x => x.kind !== 'hold').map(x => x.date)].filter(Boolean).sort().pop() || null;
}
// the next Sunday the loop looks at the target (dashboard's loopNext is the same rule)
export function nextCheck(st, td) {
  const last = lastChange(st), ran = (st?.loop?.log || []).some(x => x.date === td);
  let d = ran ? addDays(td, 1) : td; if (last && addDays(last, LOOP.every) > d) d = addDays(last, LOOP.every);
  while (!isSunday(d)) d = addDays(d, 1);
  return d;
}
// what the loop would do on td: null when it's off or not due, else { kind: 'cut' | 'raise' | 'hold', from, to, why, ... }
export function loopDecision(ctx, td = today()) {
  const st = ctx.settings || {}; if (!st.loop?.auto) return null;
  const last = lastChange(st); if (last && diffDays(last, td) < LOOP.every) return null;
  const T = targets(ctx, td); if (!T.ok) return null;
  const end = addDays(td, -1), E = engineAt(st, td), aim = PHASES[E.phase].aim || 0, b = energyBalance(ctx, end), base = { date: td, from: T.kcal, to: T.kcal, aim };
  const hold = (why, x = {}) => ({ ...base, ...x, kind: 'hold', why });
  if (!b || b.how !== 'trend' || b.n < LOOP.days) return hold(`not enough data: it needs ${LOOP.days} complete food days and 6 weigh-ins in the last 28 days${b ? ` (${b.n} food days, ${b.weighins} weigh-ins)` : ''}`);
  let untracked = 0; for (let d = addDays(end, -27); d <= end; d = addDays(d, 1)) if (awayOn(ctx, d)) untracked++;
  const facts = { maint: r10(b.maint), rate: +b.slope.toFixed(2), intake: Math.round(b.intake), untracked };
  const want = Math.max(b.maint + aim * 7700 / 7, T.bmr), to = r10(Math.max(T.kcal - LOOP.step, Math.min(T.kcal + LOOP.step, want)));
  const kg = v => `${v > 0 ? '+' : v < 0 ? '−' : ''}${fmt(Math.abs(v), 2)} kg a week`, seen = `trend ${kg(facts.rate)} on ${fmt(facts.intake)} a day, so maintenance is about ${fmt(facts.maint)}; the aim is ${kg(aim)}`;
  if (Math.abs(to - T.kcal) < LOOP.least) return hold(`${seen}. The target already fits`, facts);
  if (to < T.kcal) {
    if (untracked >= LOOP.untracked) return hold(`${untracked} away or exception days in the last 28 make maintenance read low, so no cut yet`, facts);
    const deep = phaseLifts(ctx, E.since, end).deep;
    if (deep.length >= 2) return hold(`${deep.length} lifts are down two sessions running (${deep.slice(0, 3).map(x => x.n).join(', ')}), so no cut yet`, facts);
  }
  return { ...base, ...facts, to, kind: to < T.kcal ? 'cut' : 'raise', why: seen };
}
// the settings document with the decision in it
export function withDecision(st, D) {
  const log = [...(st.loop?.log || []).filter(x => x.date !== D.date), D].slice(-12), out = { ...st, loop: { ...st.loop, log } };
  if (D.kind === 'hold') return out;
  const live = { phase: st.phase || 'recomp', mult: st.mult, adjust: +st.adjust || 0 }, adjust = live.adjust + D.to - D.from;
  const ph = (Array.isArray(st.phaseLog) && st.phaseLog.length ? st.phaseLog : [{ from: null }]).slice().sort((a, b) => (a.from || '') < (b.from || '') ? -1 : 1);
  ph[ph.length - 1] = { ...ph[ph.length - 1], ...live };
  return { ...out, adjust, adjustWhy: `set by the loop on ${dLong(D.date)}: ${D.why}`, phaseLog: [...ph, { from: D.date, ...live, adjust, note: `Loop: ${fmt(D.from)} → ${fmt(D.to)}. ${D.why}.` }] };
}
export async function runLoop(env, ctx, td = today()) {
  const D = loopDecision(ctx, td); if (!D) return null;
  await putConfig(env, 'settings', withDecision((await getConfig(env, 'settings')) || ctx.settings, D));
  return D;
}
// one line for the weekly review: today's decision, or when the next one is
export function loopLine(st, td, kcal) {
  if (!st?.loop?.auto) return '';
  const D = (st.loop.log || []).find(x => x.date === td && x.kind !== 'manual');
  if (!D) return `🎚 Target ${fmt(kcal)}: next check ${dLong(nextCheck(st, td))}`;
  return D.kind === 'hold' ? `🎚 Target stays ${fmt(D.to)}: ${esc(D.why)}` : `🎚 <b>Target ${fmt(D.from)} → ${fmt(D.to)}</b>: ${esc(D.why)}`;
}
