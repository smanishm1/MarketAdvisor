// Yahoo Finance chart feed: the same public source Ledgerline uses.
import { eastern } from "./clock.mjs";

const dayOf = (seconds, offset) => new Date((seconds + offset) * 1000).toISOString().slice(0, 10);
export async function fetchChart(symbol, params, fetcher = fetch) {
  let failure;
  for (const host of ["query1", "query2"]) {
    const url = new URL(`https://${host}.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}`);
    url.search = new URLSearchParams(params).toString();
    try {
      const response = await fetcher(url, { headers: { "User-Agent": "Mozilla/5.0 (compatible; Argus/1.0)", Accept: "application/json" }, signal: AbortSignal.timeout(14000) });
      if (!response.ok) throw new Error("HTTP " + response.status);
      const chart = (await response.json()).chart?.result?.[0];
      if (chart?.meta?.symbol !== symbol || !chart.timestamp?.length) throw new Error("no price history");
      return chart;
    } catch (error) { failure = error; }
  }
  throw new Error(`${symbol}: ${failure.message}`);
}
function actionsOf(chart) {
  const actions = {}, offset = chart.meta.gmtoffset ?? -18000, at = s => actions[dayOf(s, offset)] ??= { dividend: 0, split: 1 };
  for (const e of [...Object.values(chart.events?.dividends || {}), ...Object.values(chart.events?.capitalGains || {})]) if (e.amount > 0) at(e.date).dividend += e.amount;
  for (const e of Object.values(chart.events?.splits || {})) { const f = e.numerator / e.denominator; if (f > 0 && Number.isFinite(f)) at(e.date).split = f; }
  return actions;
}
function rowsOf(chart) {
  const q = chart.indicators?.quote?.[0] || {};
  return chart.timestamp.map((t, i) => ({ t, o: q.open?.[i], h: q.high?.[i], l: q.low?.[i], c: q.close?.[i], v: q.volume?.[i] ?? 0 }))
    .filter(b => [b.o, b.h, b.l, b.c].every(x => Number.isFinite(x) && x > 0));
}
export async function fetchDaily(symbol, cutoff, now, fetcher) {
  const period2 = Math.floor(now.getTime() / 1000);
  const chart = await fetchChart(symbol, { interval: "1d", period1: period2 - 5 * 366 * 86400, period2, events: "div,splits,capitalGains" }, fetcher);
  if (chart.meta.currency && chart.meta.currency !== "USD") throw new Error(symbol + ": not a USD listing");
  const offset = chart.meta.gmtoffset ?? -18000, bars = new Map();
  for (const b of rowsOf(chart)) { const d = dayOf(b.t, offset); if (d <= cutoff) bars.set(d, [d, b.o, b.h, b.l, b.c, b.v]); }
  return { bars: [...bars.values()].sort((a, b) => a[0].localeCompare(b[0])), actions: actionsOf(chart) };
}
// Completed one-minute bars, regular session, grouped by Eastern date. Bar time is its end.
export async function fetchMinutes(symbol, range, now, fetcher) {
  const chart = await fetchChart(symbol, { interval: "1m", range, events: "div,splits", includePrePost: "false" }, fetcher), days = {};
  for (const b of rowsOf(chart)) {
    if ((b.t + 60) * 1000 > now.getTime()) continue;
    const { date, minute } = eastern(new Date(b.t * 1000));
    if (minute >= 570 && minute < 960) (days[date] ??= []).push({ ...b, start: b.t, t: b.t + 60, date });
  }
  return { days, actions: actionsOf(chart) };
}
export async function fetchQuote(symbol, now, maxAge, fetcher) {
  const { meta } = await fetchChart(symbol, { interval: "5m", range: "1d" }, fetcher), prior = meta.chartPreviousClose ?? meta.previousClose;
  if (!(meta.regularMarketPrice > 0) || now.getTime() / 1000 - meta.regularMarketTime > maxAge) return null;
  return { last: meta.regularMarketPrice, change: prior > 0 ? meta.regularMarketPrice / prior - 1 : null };
}
// Average cumulative volume by clock time over the prior ten full sessions. Half-days are skipped.
function baselineOf(rows, today) {
  const days = new Map();
  for (const b of rows) { const e = eastern(new Date(b.t * 1000)); if (e.date < today && e.minute >= 570 && e.minute < 960) (days.get(e.date) || days.set(e.date, []).get(e.date)).push([e.minute, b.v]); }
  const full = [...days.values()].filter(d => d.at(-1)[0] >= 945).slice(-10);
  if (full.length < 5) return null;
  return Array.from({ length: 78 }, (_, k) => full.reduce((s, d) => s + d.reduce((x, [m, v]) => m <= 570 + k * 5 ? x + v : x, 0), 0) / full.length);
}
export async function fetchLive(symbol, now, cache, staleSeconds, fetcher) {
  const today = eastern(now).date, known = cache.get(symbol), fresh = known?.date === today;
  const chart = await fetchChart(symbol, { interval: "5m", range: fresh ? "1d" : "1mo", includePrePost: "false" }, fetcher), rows = rowsOf(chart);
  if (!fresh) cache.set(symbol, { date: today, baseline: baselineOf(rows, today) });
  const bars = rows.map(b => ({ ...b, ...eastern(new Date(b.t * 1000)) })).filter(b => b.date === today && b.minute >= 570 && b.minute < 960);
  const { regularMarketPrice: last, regularMarketTime: time } = chart.meta, seconds = now.getTime() / 1000;
  if (!bars.length || !(last > 0) || seconds - time > staleSeconds) return null;
  const done = bars.filter(b => b.t + 300 <= seconds), volume = bars.reduce((s, b) => s + b.v, 0), counted = done.reduce((s, b) => s + b.v, 0);
  const base = done.length ? cache.get(symbol).baseline?.[Math.floor((done.at(-1).minute - 570) / 5)] : null;
  return { last, time, volume, rvol: base > 0 ? counted / base : null, vwap: volume ? bars.reduce((s, b) => s + (b.h + b.l + b.c) / 3 * b.v, 0) / volume : last,
    high: Math.max(...bars.map(b => b.h)), low: Math.min(...bars.map(b => b.l)), openingRange: done.length && done[0].minute === 570 ? [done[0].l, done[0].h] : null };
}
export async function inBatches(items, size, work) {
  const failed = [];
  for (let i = 0; i < items.length; i += size) await Promise.all(items.slice(i, i + size).map(x => work(x).catch(e => failed.push([x, e.message]))));
  return failed;
}
