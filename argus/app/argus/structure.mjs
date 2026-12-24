// Daily structure and the deterministic scores of blueprint section 5.6.
import { ARISK, HIGH_RISK, PROMOTION, UNIVERSE } from "./config.mjs";

const average = (a, from, to) => { let s = 0; for (let i = from; i <= to; i++) s += a[i]; return s / (to - from + 1); };
function rolling(values, n, pick) {
  return values.map((_, i) => {
    if (i < n - 1) return null;
    let best = values[i];
    for (let j = i - n + 1; j < i; j++) best = pick(best, values[j]);
    return best;
  });
}
function sma(values, n) {
  let sum = 0;
  return values.map((v, i) => { sum += v; if (i >= n) sum -= values[i - n]; return i >= n - 1 ? sum / n : null; });
}
// bars: [[date, open, high, low, close, volume], ...] ascending, completed sessions only.
export function makeSeries(bars) {
  const col = k => bars.map(b => b[k]);
  const s = { dates: col(0), o: col(1), h: col(2), l: col(3), c: col(4), v: col(5) };
  s.at = new Map(s.dates.map((d, i) => [d, i]));
  s.sma20 = sma(s.c, 20); s.sma50 = sma(s.c, 50); s.sma200 = sma(s.c, 200);
  const tr = s.c.map((c, i) => i ? Math.max(s.h[i], s.c[i - 1]) - Math.min(s.l[i], s.c[i - 1]) : s.h[i] - s.l[i]);
  s.atr = sma(tr, 14);
  s.dollar = sma(s.c.map((c, i) => c * s.v[i]), 20);
  s.vol20 = sma(s.v, 20); s.vol10 = sma(s.v, 10);
  s.low5 = rolling(s.l, 5, Math.min); s.low10 = rolling(s.l, 10, Math.min); s.low20 = rolling(s.l, 20, Math.min);
  s.high5 = rolling(s.h, 5, Math.max); s.high10 = rolling(s.h, 10, Math.max); s.high20 = rolling(s.h, 20, Math.max);
  s.high252 = s.h.map((_, i) => { let m = 0; for (let j = Math.max(0, i - 251); j <= i; j++) m = Math.max(m, s.h[j]); return m; });
  return s;
}
const change = (s, i, n) => i >= n ? s.c[i] / s.c[i - n] - 1 : null;
function returnOn(book, symbol, date, n) {
  const s = book[symbol], i = s?.at.get(date);
  return i === undefined ? null : change(s, i, n);
}

export function analyze(book, symbol, date) {
  const s = book[symbol], i = s?.at.get(date);
  if (i === undefined || i < 63) return null;
  const close = s.c[i], adv = s.dollar[i], prior20 = average(s.v, Math.max(0, i - 39), i - 20);
  const day = change(s, i, 1), r21 = change(s, i, 21), r63 = change(s, i, 63);
  const beats = (other, n, own) => { const r = returnOn(book, other, date, n); return r !== null && own > r; };
  const bench = UNIVERSE[symbol].benchmark;
  const rs = [beats("SPY", 21, r21), beats("SPY", 63, r63), beats(bench, 21, r21), beats(bench, 63, r63)];
  const volumeRatio = s.vol20[i] ? s.v[i] / s.vol20[i] : 0;
  const trend = (close > s.sma50[i] ? 3 : 0) + (s.sma200[i] !== null && s.sma50[i] > s.sma200[i] ? 3 : 0)
    + (s.sma50[i - 20] && s.sma50[i] > s.sma50[i - 20] ? 2 : 0) + (close >= s.high252[i] * 0.9 ? 2 : 0);
  const momentum = rs.filter(Boolean).length * 2 + (r21 > 0 ? 1 : 0) + (r63 > 0 ? 1 : 0);
  const volume = (adv >= PROMOTION.adv ? 4 : 0) + (adv >= 500e6 ? 1 : 0) + (s.vol20[i] >= prior20 ? 2 : 0)
    + (volumeRatio >= 1.2 ? 2 : 0) + (volumeRatio >= 1.2 && day > 0 ? 1 : 0);
  const liquidity = adv >= 1e9 ? 10 : adv >= 500e6 ? 9 : adv >= 250e6 ? 8 : adv >= PROMOTION.adv ? 7 : adv >= 50e6 ? 4 : 1;
  return {
    symbol, date, i, bars: i + 1, close, day, r21, r63, atr: s.atr[i], adv, volumeRatio,
    // Full-session volume against the prior ten sessions: "same-time RVOL" measured at the close.
    rvol: s.vol10[i - 1] ? s.v[i] / s.vol10[i - 1] : null,
    sma20: s.sma20[i], sma50: s.sma50[i], sma200: s.sma200[i], low: s.l[i], high: s.h[i],
    low5: s.low5[i], low10: s.low10[i], low20: s.low20[i], high5: s.high5[i], high10: s.high10[i], high20: s.high20[i],
    priorHigh20: s.high20[i - 1], olderHigh20: s.high20[i - 5], high252: s.high252[i],
    wasAbove20: [1, 2, 3, 4, 5].some(k => s.c[i - k] > s.sma20[i - k]),
    trend, momentum, volume, liquidity, relativeStrength: rs.every(Boolean),
    score: Math.min(100, 3.5 * trend + 3.5 * momentum + 1.5 * volume + 1.5 * liquidity),
  };
}
function persistence(book, symbol, date, test, max) {
  const s = book[symbol]; let n = 0;
  for (let i = s.at.get(date); i >= 0 && n < max; i--) {
    const a = analyze(book, symbol, s.dates[i]);
    if (!a || !test(a)) break;
    n++;
  }
  return n;
}
export function promotionReview(book, symbol, date) {
  const a = analyze(book, symbol, date), p = PROMOTION;
  if (!a) return { symbol, pass: false, reasons: ["Not enough price history"] };
  const sessions = persistence(book, symbol, date, x => x.score >= p.score, p.sessions);
  const breakout = a.score >= p.breakoutScore && a.close >= a.priorHigh20 * (1 - p.breakoutNear) && a.volumeRatio >= p.breakoutVolume;
  const reasons = [
    a.bars < p.bars && `Under ${p.bars} sessions of history`,
    a.adv < p.adv && "Average dollar volume under $100M",
    a.close > p.price && "Share price above $1,500",
    a.trend < p.trend && `Trend ${a.trend}/10`,
    a.momentum < p.momentum && `Momentum ${a.momentum}/10`,
    !breakout && sessions < p.sessions && `Score at 72+ for ${sessions} of ${p.sessions} sessions`,
    !a.relativeStrength && "Relative strength not positive on all four tests",
    HIGH_RISK.has(symbol) && "Flagged high-risk",
  ].filter(Boolean);
  return { ...a, pass: !reasons.length, reasons };
}
export function aRiskReview(book, symbol, date) {
  const a = analyze(book, symbol, date), p = ARISK;
  if (!a || UNIVERSE[symbol].kind !== "STK") return { symbol, pass: false };
  const sessions = persistence(book, symbol, date, x => x.score >= p.score, p.sessions);
  const exceptional = a.score >= p.exceptional && a.volumeRatio >= p.exceptionalVolume;
  return { symbol, score: a.score, sessions, pass: a.bars >= p.bars && a.adv >= p.adv && a.close <= p.price
    && Math.min(a.trend, a.momentum, a.liquidity) >= p.lens && (sessions >= p.sessions || exceptional) };
}
