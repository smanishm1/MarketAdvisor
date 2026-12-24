// The rule-based stand-in for the analyst. It proposes; ticket.mjs decides.
import { ALIGNED, ENTRY, MONITOR, RISK } from "./config.mjs";

export const cents = n => Math.round(n * 100) / 100;
export const reserve = (cap, bottom) => Math.max(0.05, 0.05 * (cap - bottom));
export const rewardRisk = (cap, bottom, target) => (target - cap) / (cap - bottom + reserve(cap, bottom));
export const buffer = a => a.adv >= 1e9 ? ENTRY.liquidBuffer : ENTRY.otherBuffer;
export const highVolatility = (a, price) => a.atr / price >= RISK.highVolATR;

function bottomFor(trigger, a, levels) {
  return levels.filter(l => l.px > 0 && l.px <= trigger - RISK.stopFloorATR * a.atr).sort((x, y) => y.px - x.px)[0];
}
function targetFor(cap, bottom, levels) {
  return levels.filter(l => l.px > cap && rewardRisk(cap, bottom, cents(l.px)) >= RISK.minRR).sort((x, y) => x.px - y.px)[0];
}
// Lens view: catalyst is never scored by rules, so four aligned lenses (grade A)
// is the ceiling except for the blueprint's own mechanical A+ fallback.
export function gradeSetup(a, type, rr, rvol = a.rvol) {
  const lenses = { trend: a.trend, momentum: a.momentum, volume: a.volume, rewardRisk: Math.min(10, 7 + (rr - 3) * 1.5) };
  const aligned = Object.values(lenses).filter(v => v >= ALIGNED).length;
  let grade = rr >= 5 && a.score >= 85 ? "A+" : aligned >= 4 ? "A" : aligned === 3 ? "B" : "C";
  let note = null;
  if (type === "L" && (rvol === null || rvol < ENTRY.lowRvol) && (grade === "A+" || grade === "A")) { grade = "B"; note = "Low volume caps a pullback at B"; }
  return { grade, lenses, note };
}
function finish(a, type, trigger, cap, bottom, target, rvol) {
  const b = cents(bottom.px), t = cents(target.px), rr = rewardRisk(cap, b, t);
  if (rr < RISK.minRR) return null;
  const { grade, lenses, note } = gradeSetup(a, type, rr, rvol);
  const kind = { L: "Pullback to", B: "Breakout above", R: "Reclaim of" }[type];
  return { symbol: a.symbol, type, trigger: cents(trigger.px), cap, bottom: b, target: t, rr, grade, lenses, score: a.score, rvol,
    anchors: { entry: trigger.name, bottom: bottom.name, target: target.name }, note,
    thesis: `${kind} the ${trigger.name}; bottom at the ${bottom.name}, target at the ${target.name}.` };
}
const below = a => [["5-day low", a.low5], ["10-day low", a.low10], ["20-day low", a.low20], ["prior-day low", a.low],
  ["20-day average", a.sma20], ["50-day average", a.sma50], ["200-day average", a.sma200], ["earlier 20-day high", a.olderHigh20]]
  .filter(([, px]) => px).map(([name, px]) => ({ name, px }));
const above = a => [["5-day high", a.high5], ["10-day high", a.high10], ["20-day high", a.high20], ["52-week high", a.high252]].map(([name, px]) => ({ name, px }));

// After the close: passive pullbacks and reclaims that can rest at the next open.
export function dailySetup(a) {
  if (!a || a.trend < ALIGNED || a.sma200 === null) return { setup: null, reason: !a ? "Not enough price history" : "Trend below 7/10" };
  const entries = below(a).filter(l => l.px < a.close && a.close <= l.px * (1 + ENTRY.passiveMax)).sort((x, y) => y.px - x.px);
  for (const entry of entries) {
    const cap = cents(entry.px), bottom = bottomFor(cap, a, below(a));
    if (!bottom) continue;
    const target = targetFor(cap, cents(bottom.px), above(a));
    const setup = target && finish(a, "L", entry, cap, bottom, target, a.rvol);
    if (setup) return { setup };
  }
  if (a.close < a.sma20 && a.wasAbove20 && a.sma20 / a.close - 1 <= 0.01) {
    const entry = { name: "20-day average", px: a.sma20 }, cap = cents(cents(entry.px) + buffer(a)), bottom = bottomFor(entry.px, a, below(a));
    const target = bottom && targetFor(cap, cents(bottom.px), above(a));
    const setup = target && finish(a, "R", entry, cap, bottom, target, a.rvol);
    if (setup) return { setup };
  }
  return { setup: null, reason: entries.length ? "No structure reaches 3:1" : "Price is not near an entry level" };
}
// During the session: breakouts, only with volume confirmation.
export function breakoutSetup(a, live) {
  const level = a.high20;
  if (live.last < level * (1 - ENTRY.noChase)) return { setup: null, reason: "Below the 20-day high" };
  if (live.last > level * (1 + ENTRY.noChase)) return { setup: null, reason: "No chase: more than 0.5% above the trigger", notable: true };
  if (!live.openingRange) return { setup: null, reason: "Opening range is not complete" };
  if (live.rvol === null || live.rvol < MONITOR.breakoutRvol) return { setup: null, reason: `Volume ${live.rvol === null ? "unavailable" : live.rvol.toFixed(2) + "x"}, below 1.5x`, notable: true };
  if (live.last < live.vwap) return { setup: null, reason: "Below VWAP", notable: true };
  if (a.trend < ALIGNED) return { setup: null, reason: "Trend below 7/10", notable: true };
  const cap = cents(cents(level) + buffer(a)), ceiling = level + RISK.breakoutCeilingATR * a.atr;
  const supports = below(a).concat([{ name: "VWAP", px: live.vwap }, { name: "opening-range high", px: live.openingRange[1] },
    { name: "opening-range low", px: live.openingRange[0] }, { name: "session low", px: live.low }, { name: "prior close", px: a.close }]);
  const bottom = bottomFor(level, a, supports);
  const targets = above(a).concat({ name: "2.0 x ATR ceiling", px: Math.floor(ceiling * 100) / 100 }).filter(l => l.px <= ceiling);
  const target = bottom && targetFor(cap, cents(bottom.px), targets);
  const setup = target && finish(a, "B", { name: "20-day high", px: level }, cap, bottom, target, live.rvol);
  return setup ? { setup } : { setup: null, reason: "No structure reaches 3:1 within 2.0 x ATR", notable: true };
}
export const rankSetups = setups => setups.sort((x, y) => ["A+", "A", "B", "C"].indexOf(x.grade) - ["A+", "A", "B", "C"].indexOf(y.grade) || y.score - x.score || x.symbol.localeCompare(y.symbol));
