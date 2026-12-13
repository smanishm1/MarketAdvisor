import { SYMBOLS } from "./config.mjs";
import { eastern, regularHours } from "../public/session-time.js";
export { eastern, regularHours };
export function completedThrough(now) {
  const { date, minute } = eastern(now);
  return minute >= 17 * 60 ? date : shiftDate(date, -1);
}
export function shiftDate(day, days) {
  const timestamp = Date.parse(day + "T12:00:00Z") + days * 86400000;
  return new Date(timestamp).toISOString().slice(0, 10);
}
export function beforeOpen(instant, day) {
  const { date, minute } = eastern(new Date(instant));
  return date < day || (date === day && minute < 570);
}
const rounded = x => Number(x.toFixed(6));
const isoDay = seconds => new Date(seconds * 1000).toISOString().slice(0, 10);

function corporateActions(chart, symbol) {
  const dividends = new Map();
  const splits = new Map();
  for (const event of [...Object.values(chart.events?.dividends || {}), ...Object.values(chart.events?.capitalGains || {})]) {
    const day = isoDay(event.date);
    if (!(Number.isFinite(event.amount) && event.amount >= 0)) throw new Error("Invalid distribution for " + symbol);
    dividends.set(day, (dividends.get(day) || 0) + event.amount);
  }
  for (const event of Object.values(chart.events?.splits || {})) {
    const factor = event.numerator / event.denominator;
    if (!(Number.isFinite(factor) && factor > 0)) throw new Error("Invalid split for " + symbol);
    splits.set(isoDay(event.date), factor);
  }
  return { dividends, splits };
}
// Yahoo's historical quotes and distributions use today's share basis.
// Walk splits backwards to restore the prices and dividend per share quoted on each date.
export function parseChart(payload, symbol, cutoff) {
  const chart = payload.chart?.result?.[0];
  if (chart?.meta?.symbol !== symbol || chart.meta.currency !== "USD" || !chart.timestamp?.length) {
    throw new Error("Missing USD market history for " + symbol);
  }
  const quotes = chart.indicators?.quote?.[0];
  const { dividends, splits } = corporateActions(chart, symbol);
  const bars = new Map();
  let laterSplits = 1;
  for (let i = chart.timestamp.length - 1; i >= 0; i--) {
    const day = isoDay(chart.timestamp[i]);
    const factor = splits.get(day) || 1;
    if (day <= cutoff) {
      const open = quotes?.open?.[i], close = quotes?.close?.[i];
      if (![open, close].every(x => Number.isFinite(x) && x > 0)) throw new Error("Incomplete " + symbol + " quote on " + day);
      bars.set(day, [rounded(open * laterSplits), rounded(close * laterSplits), rounded((dividends.get(day) || 0) * laterSplits), factor]);
    }
    laterSplits *= factor;
  }
  return bars;
}
function currentQuote(payload, symbol, now) {
  const chart = payload.chart.result[0], meta = chart.meta;
  const period = meta.currentTradingPeriod?.regular;
  const time = meta.regularMarketTime, price = meta.regularMarketPrice;
  const seconds = now.getTime() / 1000, today = eastern(now).date;
  if (!period || seconds < period.start || seconds >= period.end || isoDay(period.start) !== today) return null;
  if (!Number.isFinite(time) || time < period.start || time > seconds + 5 || time >= period.end || seconds - time > 1200) return null;
  if (!Number.isFinite(price) || price <= 0) return null;
  const i = chart.timestamp.findLastIndex(stamp => isoDay(stamp) === today);
  const open = chart.indicators?.quote?.[0]?.open?.[i];
  if (!Number.isFinite(open) || open <= 0) return null;
  const { dividends, splits } = corporateActions(chart, symbol);
  return { openAt: period.start, time, bar: [rounded(open), price, dividends.get(today) || 0, splits.get(today) || 1] };
}
export async function fetchMarket(from, now = new Date(), fetcher = fetch) {
  const cutoff = completedThrough(now);
  const period1 = Math.floor(Date.parse(from + "T00:00:00Z") / 1000);
  const period2 = Math.floor(now.getTime() / 1000) + 1;
  const series = new Map(), current = new Map();
  const inHours = regularHours(now);
  async function get(symbol) {
    let failure;
    for (const host of ["query1", "query2"]) {
      const url = new URL("https://" + host + ".finance.yahoo.com/v8/finance/chart/" + symbol);
      url.search = new URLSearchParams({ interval: "1d", period1, period2, events: "div,splits,capitalGains" }).toString();
      try {
        const response = await fetcher(url, { headers: { "User-Agent": "Mozilla/5.0 (compatible; Ledgerline/1.0)", Accept: "application/json" }, signal: AbortSignal.timeout(14000) });
        if (!response.ok) throw new Error(symbol + " market feed returned HTTP " + response.status);
        const payload = await response.json();
        series.set(symbol, parseChart(payload, symbol, cutoff));
        if (inHours) current.set(symbol, currentQuote(payload, symbol, now));
        return;
      } catch (error) { failure = error; }
    }
    throw new Error("Market feed unavailable for " + symbol + ". " + failure.message);
  }
  // Stay within the provider's and the Worker's concurrent connection limits.
  for (let i = 0; i < SYMBOLS.length; i += 3) await Promise.all(SYMBOLS.slice(i, i + 3).map(get));
  const dates = [...series.get("SPY").keys()].sort();
  const sessions = new Set(dates);
  if (!dates.length || [...series.values()].some(bars => bars.size !== dates.length || [...bars.keys()].some(d => !sessions.has(d)))) {
    throw new Error("ETF sessions do not line up. Waiting for the complete market feed.");
  }
  const rows = dates.map(date => [date, ...SYMBOLS.map(symbol => series.get(symbol).get(date))]);
  const quotes = SYMBOLS.map(s => current.get(s));
  let live = null;
  if (inHours && quotes.every(q => q && q.openAt === quotes[0].openAt)) {
    live = {
      row: [eastern(now).date, ...quotes.map(q => q.bar)],
      previousDate: dates.at(-1),
      times: quotes.map(q => q.time),
      asOf: new Date(Math.min(...quotes.map(q => q.time)) * 1000).toISOString(),
      openAt: new Date(quotes[0].openAt * 1000).toISOString(),
    };
  }
  return { rows, live };
}
export async function fetchRows(from, now = new Date(), fetcher = fetch) {
  return (await fetchMarket(from, now, fetcher)).rows;
}
