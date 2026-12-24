// Fixed-rules replay on daily bars. The analyst cannot be replayed: it would already know the outcomes.
import { UNIVERSE, COST } from "./config.mjs";
import { analyze } from "./structure.mjs";
import { dailySetup, rankSetups } from "./setups.mjs";
import { buildTicket, equityOf, ticketHash } from "./ticket.mjs";
import { applyAction, expireOrders, openAccount, stepBar } from "./broker.mjs";

export function replay(book, actions, capital) {
  const spy = book.SPY, first = 252, tier1 = new Set(Object.values(UNIVERSE).filter(u => u.tier === 1).map(u => u.symbol)), aRisk = new Set();
  if (!spy || spy.dates.length < first + 40) return null;
  const account = openAccount(spy.dates[first], capital), quiet = () => {};
  const points = [[spy.dates[first], capital, capital]], bench = capital / (spy.o[first + 1] * (1 + COST));
  let shares = bench;
  for (let i = first; i < spy.dates.length - 1; i++) {
    const date = spy.dates[i], next = spy.dates[i + 1], setups = [];
    for (const symbol of tier1) { const a = analyze(book, symbol, date), found = a && dailySetup(a).setup; if (found) setups.push([found, a]); }
    const by = new Map(setups.map(([s, a]) => [s.symbol, a]));
    for (const setup of rankSetups(setups.map(x => x[0]))) {
      const a = by.get(setup.symbol), { ticket } = buildTicket(setup, { account, tier1, aRisk, analysis: a, last: a.close, now: new Date(date + "T22:00:00Z"), source: { origin: "REPLAY", sha256: "replay" } });
      if (ticket) account.orders[setup.symbol] = { ticket, hash: ticketHash(ticket), placedAt: 0, session: next, triggered: false };
    }
    const t = Date.parse(next + "T21:00:00Z") / 1000;
    for (const symbol of new Set([...Object.keys(account.positions), ...Object.keys(account.orders)])) {
      const s = book[symbol], k = s.at.get(next), act = actions[symbol]?.[next];
      if (k === undefined) continue;
      if (act?.dividend) applyAction(account, symbol, next, { dividend: act.dividend }, quiet); // Prices are already split-adjusted.
      stepBar(account, symbol, { t, date: next, o: s.o[k], h: s.h[k], l: s.l[k], c: s.c[k] }, quiet);
    }
    expireOrders(account, next, quiet);
    shares += shares * (actions.SPY?.[next]?.dividend || 0) / spy.c[i + 1];
    points.push([next, equityOf(account), shares * spy.c[i + 1]]);
  }
  return { capital, points, ...summarize(points, account.closed), open: Object.keys(account.positions).length };
}
export function summarize(points, closed) {
  const dd = k => { let peak = -Infinity, low = 0; for (const p of points) { peak = Math.max(peak, p[k]); low = Math.min(low, p[k] / peak - 1); } return low; };
  const wins = closed.filter(t => t.pnl > 0).length;
  return { ret: points.at(-1)[1] / points[0][1] - 1, spy: points.at(-1)[2] / points[0][2] - 1, drawdown: dd(1), spyDrawdown: dd(2),
    trades: closed.length, winRate: closed.length ? wins / closed.length : null, averageR: closed.length ? closed.reduce((s, t) => s + t.r, 0) / closed.length : null };
}
