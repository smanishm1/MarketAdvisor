// Deterministic stand-in for the Yahoo feed. No network, no real prices.
import { SYMBOLS } from "../argus/config.mjs";
import { eastern, isWeekend } from "../argus/clock.mjs";
export function rng(seed) { let x = seed >>> 0 || 1; return () => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x / 2 ** 32; }; }
const HOLIDAYS = new Set(["2026-11-26", "2026-12-25", "2027-01-01"]);
export function makeMarket({ end = "2026-12-31", years = 5.2 } = {}) {
  const days = []; for (let t = Date.parse(end + "T12:00:00Z") - years * 365.25 * 864e5; t <= Date.parse(end + "T12:00:00Z"); t += 864e5) { const d = new Date(t).toISOString().slice(0, 10); if (!isWeekend(d) && !HOLIDAYS.has(d)) days.push(d); }
  const series = {}, index = rng(7), shared = days.map(() => (index() + index() + index() - 1.5) * 0.011 + 0.0004);
  SYMBOLS.forEach((symbol, n) => {
    const r = rng(1000 + n * 77), beta = 0.7 + r() * 0.9, own = 0.004 + r() * 0.011, start = 40 + r() * 260; let px = start;
    series[symbol] = days.map((d, i) => { const o = px * (1 + (r() - .5) * own * .5), c = o * (1 + shared[i] * beta + (r() + r() + r() - 1.5) * own + 0.0002); const w = c * (0.002 + r() * own); px = c; return { d, o, c, h: Math.max(o, c) + w, l: Math.min(o, c) - w, v: Math.round((4e8 + r() * 2.5e9) / c) }; });
  });
  const openOf = d => { const base = Date.parse(d + "T14:30:00Z") / 1000; return eastern(new Date(base * 1000)).minute === 570 ? base : base - 3600; };
  const path = (b, n, seed) => { const r = rng(seed), pts = [b.o]; for (let i = 1; i < n; i++) pts.push(Math.min(b.h, Math.max(b.l, b.o + (b.c - b.o) * i / n + (r() - .5) * (b.h - b.l) * .5))); pts.push(b.c); return pts; };
  const market = { series, days, openOf, vix: 16, futures: 0.001, calls: 0 };
  market.fetcher = clock => async url => {
    market.calls++;
    const u = new URL(url), symbol = decodeURIComponent(u.pathname.split("/").at(-1)), now = clock().getTime() / 1000, q = u.searchParams, reply = r => ({ ok: true, json: async () => ({ chart: { result: [r] } }) });
    if (market.down) return { ok: false, status: 503 };
    if (symbol === "^VIX") return reply({ meta: { symbol, regularMarketPrice: market.vix, chartPreviousClose: 16, regularMarketTime: now - 60 }, timestamp: [now] });
    if (symbol === "ES=F") return reply({ meta: { symbol, regularMarketPrice: 7000 * (1 + market.futures), chartPreviousClose: 7000, regularMarketTime: now - 60 }, timestamp: [now] });
    const rows = series[symbol]; if (!rows) return { ok: false, status: 404 };
    const step = { "1d": 0, "5m": 300, "1m": 60 }[q.get("interval")], T = [], O = [], H = [], L = [], C = [], V = [];
    const past = rows.filter(b => openOf(b.d) <= now), use = step ? past.slice(-({ "1d": 1, "5d": 5, "1mo": 21 }[q.get("range")])) : past.filter(b => openOf(b.d) >= Number(q.get("period1")));
    for (const b of use) {
      const open = openOf(b.d);
      if (!step) { T.push(open); O.push(b.o); H.push(b.h); L.push(b.l); C.push(b.c); V.push(b.v); continue; }
      const n = 23400 / step, pts = path(b, n, symbol.charCodeAt(0) * 31 + rows.indexOf(b));
      for (let i = 0; i < n && open + i * step <= now; i++) { T.push(open + i * step); O.push(pts[i]); C.push(pts[i + 1]); H.push(Math.max(pts[i], pts[i + 1])); L.push(Math.min(pts[i], pts[i + 1])); V.push(b.v / n * (b.surge || 1)); }
    }
    const live = past.at(-1), prev = past.at(-2), started = openOf(live.d), closed = now >= started + 23400, px = closed ? live.c : C.at(-1);
    return reply({ meta: { symbol, currency: "USD", gmtoffset: -18000, regularMarketPrice: px, regularMarketTime: closed ? started + 23400 : now - 5, chartPreviousClose: prev.c }, timestamp: T, indicators: { quote: [{ open: O, high: H, low: L, close: C, volume: V }] }, events: {} });
  };
  return market;
}
