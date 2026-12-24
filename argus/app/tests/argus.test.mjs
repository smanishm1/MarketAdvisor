import test from "node:test";
import assert from "node:assert/strict";
import { makeMarket } from "./fake.mjs";
import { Argus } from "../argus/service.mjs";
import { openStore } from "../argus/store.mjs";
import { analyze, makeSeries } from "../argus/structure.mjs";
import { breakoutSetup, gradeSetup, rewardRisk } from "../argus/setups.mjs";
import { buildTicket, equityOf, riskFraction, ticketHash, validateTicket } from "../argus/ticket.mjs";
import { expireOrders, openAccount, placeTicket, regimeOf, runGuard, stepBar, applyAction } from "../argus/broker.mjs";
import { parseReport, toSetup } from "../argus/analyst.mjs";
import { UNIVERSE } from "../argus/config.mjs";
import { eastern, isHoliday, shiftDate } from "../argus/clock.mjs";

const quiet = () => {}, tier1 = new Set(Object.values(UNIVERSE).filter(u => u.tier === 1).map(u => u.symbol));
const A = { atr: 2, adv: 2e9, close: 100, trend: 8, momentum: 8, volume: 8, score: 80, sma20: 100, sma50: 98, sma200: 90, low: 99, high: 101, low5: 98, low10: 97, low20: 96, high5: 103, high10: 104, high20: 106, olderHigh20: 105, high252: 110, rvol: 1 };
const setup = (o = {}) => ({ symbol: "XLV", type: "L", trigger: 100, cap: 100, bottom: 98, target: 107, grade: "A", score: 80, thesis: "t", ...o });
const ctx = (account = openAccount("2026-12-01T00:00:00Z", 10000), o = {}) => ({ account, tier1, aRisk: new Set(), analysis: A, last: 100.5, now: new Date("2026-12-01T15:00:00Z"), regime: { riskOff: false, vix: 16 }, source: { origin: "TEST", sha256: "x" }, ...o });
const make = (s, c) => { const r = buildTicket(s, c); assert.ok(r.ticket, r.reason); return r.ticket; };
const place = (t, c) => { const h = ticketHash(t), reg = { [h]: { status: "approved" } }; return { h, reg, result: placeTicket(c.account, t, h, reg, c, "2026-12-01") }; };
let clock = Date.parse("2026-12-01T15:00:00Z") / 1000;
const bar = (o, h, l, c, date = "2026-12-01") => ({ t: clock += 60, date, o, h, l, c });
function held(o = {}) { const c = ctx(), t = make(setup(o), c); place(t, c); stepBar(c.account, "XLV", bar(t.trigger_price, t.trigger_price + .1, t.trigger_price - .1, t.trigger_price), quiet); assert.ok(c.account.positions.XLV); return c.account; }

test("sizing by grade, volatility and approved full risk", () => {
  assert.equal(riskFraction("A+", false, false), 0.02); assert.equal(riskFraction("A", false, false), 0.01); assert.equal(riskFraction("B", false, false), 0.005);
  assert.equal(riskFraction("B", true, false), 0.0025); assert.equal(riskFraction("B", true, true), 0.01); assert.equal(riskFraction("C", false, true), 0);
  assert.equal(make(setup(), ctx()).quantity, 47); // $100 / (2.00 + 0.10)
  assert.equal(make(setup({ grade: "B" }), ctx()).quantity, 23);
});
test("notional, whole-share, share-count and cash caps", () => {
  assert.equal(make(setup({ grade: "A+" }), ctx()).quantity, 60); // 60% of equity binds
  assert.match(buildTicket(setup({ trigger: 6100, cap: 6100, bottom: 6050, target: 6300 }), ctx(undefined, { last: 6100, analysis: { ...A, atr: 60 } })).reason, /60% cap/);
  assert.match(buildTicket(setup({ trigger: 1000, cap: 1000, bottom: 890, target: 1500 }), ctx(undefined, { last: 1000 })).reason, /One share risks/);
  assert.equal(make(setup({ trigger: 20, cap: 20, bottom: 19.5, target: 23 }), ctx(undefined, { last: 20, analysis: { ...A, atr: .5 } })).quantity, 100);
  const c = ctx(); c.account.cash = 1000; c.account.positions.XLE = { qty: 90, last: 100 }; assert.equal(make(setup(), c).quantity, 8);
});
test("reward to risk uses the cap and the slippage reserve", () => {
  assert.ok(Math.abs(rewardRisk(100.10, 97.80, 107.20) - 7.1 / 2.415) < 1e-9);
  assert.match(buildTicket(setup({ target: 106.2 }), ctx()).reason, /Reward to risk/);
});
test("stop floor, breakout ceiling and no chase", () => {
  assert.match(buildTicket(setup({ bottom: 99.2 }), ctx()).reason, /stop floor/);
  assert.match(buildTicket(setup({ type: "B", cap: 100.1, bottom: 99, target: 104.5 }), ctx(undefined, { last: 100 })).reason, /ceiling/);
  assert.match(buildTicket(setup({ type: "B", cap: 100.1, bottom: 98.9, target: 104 }), ctx(undefined, { last: 100.6 })).reason, /No chase/);
  assert.match(buildTicket(setup(), ctx(undefined, { last: 102.5 })).reason, /2% above/);
});
test("universe, duplicates, position limit, clusters and correlation cap", () => {
  assert.match(buildTicket(setup({ symbol: "TSLA" }), ctx()).reason, /Tier 1/);
  const c = ctx(), p = { qty: 1, last: 10 }; c.account.positions.XLV = p; assert.match(buildTicket(setup(), c).reason, /Already held/);
  delete c.account.positions.XLV; c.account.positions.LLY = p; assert.match(buildTicket(setup(), c).reason, /cluster/);
  const d = ctx(); for (const s of ["NVDA", "MSFT", "QQQ"]) d.account.positions[s] = p; assert.match(buildTicket(setup({ symbol: "PLTR" }), d).reason, /semiconductor cap/);
  for (const s of ["XLE", "XLF"]) d.account.positions[s] = p; assert.match(buildTicket(setup(), d).reason, /Position limit/);
});
test("a changed ticket, a missing approval and a second claim are refused", () => {
  const c = ctx(), t = make(setup(), c), h = ticketHash(t);
  assert.equal(placeTicket(c.account, { ...t, quantity: t.quantity + 1 }, h, { [h]: { status: "approved" } }, c).placed, false);
  assert.equal(placeTicket(c.account, t, h, {}, c).placed, false);
  const { reg, result } = place(t, c); assert.ok(result.placed); delete c.account.orders.XLV;
  assert.equal(placeTicket(c.account, t, h, reg, c).placed, false);
});
test("the independent check catches bad size, side and bracket", () => {
  const c = ctx(), t = make(setup(), c); assert.deepEqual(validateTicket(t, c), []);
  for (const bad of [{ quantity: 90 }, { side: "SELL" }, { quantity: 1.5 }, { bracket: { ...t.bracket, stop_price: 101 } }, { order_type: "MKT" }]) assert.ok(validateTicket({ ...t, ...bad }, c).length, JSON.stringify(bad));
});
test("limit and stop-limit fills respect the cap, and a gap through the cap does not fill", () => {
  const c = ctx(undefined, { last: 99.8 }), t = make(setup({ type: "R", cap: 100.1, bottom: 98, target: 107.5 }), c); place(t, c);
  stepBar(c.account, "XLV", bar(99.8, 99.9, 99.7, 99.8), quiet); assert.ok(c.account.orders.XLV);
  stepBar(c.account, "XLV", bar(101, 101.5, 100.8, 101), quiet); assert.ok(c.account.orders.XLV, "gapped above the cap");
  stepBar(c.account, "XLV", bar(100.5, 100.6, 100, 100.2), quiet); assert.ok(c.account.positions.XLV.avg <= 100.1 * 1.0005 + 1e-9);
});
test("bottom first when a bar touches both exits, and cash reconciles", () => {
  const a = held(), start = 10000, qty = a.positions.XLV.qty; stepBar(a, "XLV", bar(100, 108, 97, 100), quiet);
  assert.equal(a.closed[0].reason, "Bottom"); assert.ok(a.closed[0].r <= -1); assert.ok(Math.abs(a.cash - (start + a.closed[0].pnl)) < 1e-6); assert.equal(a.closed[0].qty, qty);
});
test("a gap below the bottom fills at the open", () => { const a = held(); stepBar(a, "XLV", bar(95, 96, 94, 95), quiet); assert.ok(a.closed[0].exit < 95.001); });
test("the ratchet reaches breakeven at +1R, locks +1R at +2R, trails, and never falls", () => {
  const a = held(), p = a.positions.XLV, R = p.oneR, go = r => { const c = (p.avg + r * R) / (1 - .0005) + .001; stepBar(a, "XLV", bar(c, c, c, c), quiet); return p.bottom; };
  assert.equal(go(.9), 98); assert.ok(Math.abs(go(1.05) - p.avg) < .011); assert.ok(Math.abs(go(2) - (p.avg + R)) < .011); assert.ok(Math.abs(go(2.6) - (p.avg + 1.5 * R)) < .011);
  const top = p.bottom; go(2.2); assert.equal(p.bottom, top);
});
test("the target extends near the target, at most every five minutes", () => {
  const a = held(), p = a.positions.XLV; p.target = 104; stepBar(a, "XLV", bar(103.6, 103.7, 103.5, 103.6), quiet); assert.equal(p.target, 105.56);
  p.target = 104; stepBar(a, "XLV", bar(103.6, 103.7, 103.5, 103.6), quiet); assert.equal(p.target, 104);
});
test("day orders expire and splits adjust the bracket", () => {
  const c = ctx(); place(make(setup(), c), c); expireOrders(c.account, "2026-12-01", quiet); assert.equal(Object.keys(c.account.orders).length, 0);
  const a = held(), before = equityOf(a), q = a.positions.XLV.qty; applyAction(a, "XLV", "2026-12-02", { split: 2 }, quiet); applyAction(a, "XLV", "2026-12-02", { split: 2 }, quiet);
  assert.equal(a.positions.XLV.qty, q * 2); assert.equal(a.positions.XLV.bottom, 49); assert.ok(Math.abs(equityOf(a) - before) < 1e-6);
});
test("guards cancel entries only, honor the warning exception, and do nothing without data", () => {
  const c = ctx(); place(make(setup(), c), c); c.account.positions.XLE = { qty: 1, last: 10, bottom: 9 };
  runGuard(c.account, null, "g", quiet); assert.ok(c.account.orders.XLV);
  runGuard(c.account, regimeOf({ vix: 26, futures: 0 }), "g", quiet); assert.ok(!c.account.orders.XLV); assert.ok(c.account.positions.XLE);
  const d = ctx(undefined, { regime: { riskOff: true, vix: 26 } }); place(make(setup(), d), d);
  runGuard(d.account, regimeOf({ vix: 28.5, futures: -.005 }), "g", quiet); assert.ok(d.account.orders.XLV);
  runGuard(d.account, regimeOf({ vix: 29.5, futures: -.005 }), "g", quiet); assert.ok(!d.account.orders.XLV);
  assert.equal(regimeOf({ vix: null, futures: 0 }), null);
});
test("low volume caps a pullback at B; the mechanical A+ needs 5:1 and 85", () => {
  assert.equal(gradeSetup({ ...A, rvol: .8 }, "L", 3.2).grade, "B"); assert.equal(gradeSetup(A, "L", 3.2).grade, "A"); assert.equal(gradeSetup({ ...A, score: 86 }, "L", 5).grade, "A+");
});
test("breakouts need volume, VWAP and a completed opening range", () => {
  const live = { last: 106.1, rvol: 1.8, vwap: 105, high: 106.2, low: 104, openingRange: [104.6, 105.4] };
  assert.match(breakoutSetup(A, { ...live, rvol: 1.2 }).reason, /Volume/); assert.match(breakoutSetup(A, { ...live, openingRange: null }).reason, /Opening range/); assert.match(breakoutSetup(A, { ...live, vwap: 106.15 }).reason, /VWAP/); assert.match(breakoutSetup(A, { ...live, last: 107 }).reason, /No chase/);
  const { setup: s } = breakoutSetup(A, live); assert.ok(s && s.target <= 110 && s.rr >= 3 && s.bottom <= 105);
});
test("promotion scores never use later prices", () => {
  const m = makeMarket(), all = {}, cut = {}, d = m.days[700]; for (const s of ["SPY", "NVDA", "SMH"]) { const b = m.series[s].map(x => [x.d, x.o, x.h, x.l, x.c, x.v]); all[s] = makeSeries(b); cut[s] = makeSeries(b.slice(0, 701)); }
  assert.deepEqual(analyze(all, "NVDA", d), analyze(cut, "NVDA", d));
});

const report = (line, table = "| 1 | XLV | A | EXECUTE | ok | none |") => `Text\n| Rank | Symbol | Grade | Status | Evidence/gaps | Follow-up |\n|---|---|---|---|---|---|\n${table}\n### Declared setups\n\`\`\`argus-setups\n${line}\n\`\`\``;
const good = '{"s":"XLV","st":"E","g":"L","e":100,"b":98,"t":106,"a":[],"oc":0}';
test("analyst parser: strict contract, grades from the table, invented levels refused", () => {
  const ok = parseReport(report(good)); assert.equal(toSetup(ok.rows[0], A, null).setup.grade, "A");
  assert.ok(parseReport("no block").error); assert.ok(parseReport(report(good) + report(good)).error);
  for (const bad of ["{oops", good.replace('"oc":0', '"oc":0,"qty":500'), good.replace('"L"', '"X"'), good.replace("100", '"100"')]) assert.ok(parseReport(report(bad)).rows[0].error, bad);
  assert.ok(toSetup(parseReport(report(good.replace('"oc":0', '"oc":1'))).rows[0], A, null).watch);
  assert.match(toSetup(parseReport(report(good, "| 1 | XLV | A | WATCHLIST | x | y |")).rows[0], A, null).reason, /disagree/);
  assert.match(toSetup(parseReport(report(good.replace("106", "115"))).rows[0], A, null).reason, /Target is not on a level/);
  assert.match(toSetup(parseReport(report(good.replace("[]", '["VW:90"]'))).rows[0], A, { vwap: 100 }).reason, /anchor/);
  const c = parseReport("ORDER_REVIEW_BEGIN\nORDER order_id=abc symbol=XLV decision=RECOMMEND_CANCEL reason=broken\nORDER order_id=def symbol=XLE decision=KEEP reason=ok\nORDER_REVIEW_END\n" + report(good)); assert.deepEqual(c.cancels, [{ id: "abc", symbol: "XLV", reason: "broken" }]);
});

async function run(from, to, opts = {}, stepMinutes = 5) {
  const market = opts.market || makeMarket(); let now = Date.parse(from); const store = openStore(":memory:");
  const argus = new Argus({ store, clock: () => new Date(now), fetcher: market.fetcher(() => new Date(now)), readKey: async () => opts.key || null, post: opts.post });
  const invariant = () => { const a = argus.state.account; if (!a) return; assert.ok(a.cash >= -1e-6, "cash is never negative"); assert.ok(Object.keys(a.positions).length + Object.keys(a.orders).length <= 5);
    for (const p of Object.values(a.positions)) { assert.ok(p.bottom >= p.initialBottom && p.bottom < p.target && Number.isInteger(p.qty)); } };
  for (; now <= Date.parse(to); now += stepMinutes * 60000) { opts.each?.(argus, market, new Date(now)); await argus.tick(); await argus.analystRun; invariant(); }
  return { argus, store, market, set: t => { now = Date.parse(t); } };
}
test("three simulated weeks of fixed rules, including a holiday, reconcile to the cent", async () => {
  const { argus, store } = await run("2026-11-18T13:00:00Z", "2026-12-09T23:00:00Z"), a = argus.state.account;
  assert.equal(argus.state.error, null); assert.ok(a.points.length >= 14, "daily marks " + a.points.length);
  const open = Object.values(a.positions).reduce((s, p) => s + p.qty * p.avg, 0), realized = a.closed.reduce((s, t) => s + t.pnl, 0);
  assert.ok(Math.abs(a.cash - (10000 - open + realized)) < 0.01);
  const j = store.journal(5000), n = t => j.filter(e => e.type === t).length; console.log({ orders: n("order"), fills: n("fill"), exits: n("exit"), refused: n("refused"), ratchet: n("ratchet"), expired: n("expire"), equity: equityOf(a).toFixed(2) });
  assert.ok(n("order") > 0 && n("fill") > 0); assert.ok(argus.dashboard().screen.length > 70);
  assert.ok(a.points.every((p, i) => !i || p[0] > a.points[i - 1][0]), "one mark per session"); assert.ok(!a.points.some(p => p[0] === "2026-11-26"));
});
test("a restart resumes the account, and a long gap catches up on daily bars", async () => {
  const { argus, store, market, set } = await run("2026-11-18T22:30:00Z", "2026-11-20T18:00:00Z"); const before = argus.state.account.points.length;
  const later = new Argus({ store, clock: () => new Date("2026-12-08T23:00:00Z"), fetcher: market.fetcher(() => new Date("2026-12-08T23:00:00Z")) }); await later.tick();
  assert.equal(later.state.error, null); assert.equal(later.state.account.points.at(-1)[0], "2026-12-08"); assert.ok(later.state.account.points.length > before + 8);
});
test("a dead feed changes nothing and is reported", async () => {
  const { argus, market, store } = await run("2026-12-01T22:30:00Z", "2026-12-01T22:40:00Z"); const account = JSON.stringify(argus.state.account); market.down = true;
  argus.clock = () => new Date("2026-12-02T15:00:00Z"); await argus.tick(); assert.ok(argus.state.error); assert.equal(JSON.stringify(argus.state.account), account); assert.equal(store.journal()[0].type, "health");
});
const reply = (text, extra = {}) => ({ content: [{ type: "text", text, citations: [{ url: "https://example.com/a", title: "Example" }] }], stop_reason: "end_turn", usage: { input_tokens: 40000, output_tokens: 3000, server_tool_use: { web_search_requests: 3 } }, ...extra });
test("analyst runs on schedule, proposals are gated, key stays out of storage", async () => {
  const seen = []; const post = async (key, body) => { const packet = body.messages[0].content; seen.push(packet.slice(0, 40)); assert.equal(key, "sk-test-secret"); assert.ok(!("temperature" in body) && !body.tool_choice);
    const m = /MECHANICALLY[^:]*: (\S+) (\S) entry (\S+) bottom (\S+) target ([\d.]+)/.exec(packet);
    const line = m ? JSON.stringify({ s: m[1], st: "E", g: m[2], e: +m[3], b: +m[4], t: +m[5], a: [], oc: 0 }) : ""; return reply(report([line, '{"s":"TSLA","st":"E","g":"L","e":100,"b":98,"t":106,"a":[],"oc":0}'].join("\n"), `| 1 | ${m?.[1] || "XLV"} | A | EXECUTE | ok | none |\n| 2 | TSLA | A | EXECUTE | ok | none |`)); };
  const { argus, store } = await run("2026-12-01T05:30:00Z", "2026-12-03T23:30:00Z", { key: "sk-test-secret", post }), j = store.journal(5000), briefs = store.briefs(50);
  const kinds = briefs.map(b => b.kind); for (const k of ["overnight", "morning", "midday", "close"]) assert.equal(kinds.filter(x => x === k).length, 3, k);
  assert.ok(j.some(e => e.type === "order" && e.data.origin === "ANALYST")); assert.ok(!j.some(e => e.type === "order" && e.data.origin === "RULES")); assert.ok(!j.some(e => e.type === "order" && e.symbol === "TSLA"));
  assert.ok(Math.abs(argus.spentToday() - briefs.filter(b => b.at > "2026-12-03T05").reduce((s, b) => s + b.data.cost, 0)) < 1e-9);
  assert.ok(!JSON.stringify([argus.state, j, briefs, argus.dashboard()]).includes("sk-test-secret"));
});
test("spending cap stops runs, and a truncated or failed answer proposes nothing", async () => {
  let calls = 0; const { store } = await run("2026-12-01T13:40:00Z", "2026-12-01T23:30:00Z", { key: "k", post: async () => { calls++; return reply("x", { usage: { input_tokens: 1.2e6 } }); } }); assert.equal(calls, 1); assert.ok(store.journal().some(e => /spending limit/.test(e.text)));
  const b = await run("2026-12-01T13:40:00Z", "2026-12-01T14:00:00Z", { key: "k", post: async () => reply(report(good), { stop_reason: "max_tokens" }) }); assert.ok(b.store.journal().some(e => /failed/.test(e.text))); assert.ok(!b.store.journal().some(e => e.type === "order"));
});
test("a paused search turn is resumed", async () => {
  let n = 0; await run("2026-12-01T13:40:00Z", "2026-12-01T13:46:00Z", { key: "k", post: async (k, body) => { n++; if (n === 2) assert.equal(body.messages.at(-1).role, "assistant"); return n === 1 ? reply("part ", { stop_reason: "pause_turn" }) : reply(report("")); } }); assert.equal(n, 2);
});
test("a paused report stops before another call would pass the daily limit", async () => {
  let calls = 0; const { argus, store } = await run("2026-12-01T13:40:00Z", "2026-12-01T13:46:00Z", { key: "k", each: a => { a.state.settings.dailyCap = 3; }, post: async () => { calls++; return reply("part ", { stop_reason: "pause_turn", usage: { input_tokens: 3e5 } }); } });
  assert.equal(calls, 2); assert.ok(argus.spentToday() <= 3); assert.ok(store.journal().some(e => /spending limit/.test(e.text)));
});
test("market holidays match the NYSE calendar", () => {
  const listed = "2026-01-01 2026-01-19 2026-02-16 2026-04-03 2026-05-25 2026-06-19 2026-07-03 2026-09-07 2026-11-26 2026-12-25 2027-01-01 2027-01-18 2027-02-15 2027-03-26 2027-05-31 2027-06-18 2027-07-05 2027-09-06 2027-11-25 2027-12-24 2028-01-17 2028-02-21 2028-04-14 2028-05-29 2028-06-19 2028-07-04 2028-09-04 2028-11-23 2028-12-25".split(" ");
  const found = []; for (let d = "2026-01-01"; d <= "2028-12-31"; d = shiftDate(d, 1)) if (isHoliday(d)) found.push(d); assert.deepEqual(found, listed);
});
test("no paid report runs on a market holiday", async () => {
  const days = []; let now; await run("2026-12-24T18:25:00Z", "2026-12-25T23:30:00Z", { key: "k", each: (a, m, t) => { now = t; }, post: async () => { days.push(eastern(now).date); return reply(report("")); } });
  assert.ok(days.includes("2026-12-24")); assert.ok(!days.includes("2026-12-25"), "reports on the holiday: " + days.filter(d => d === "2026-12-25").length);
});
test("replay runs and reports against SPY", async () => { const { argus } = await run("2026-12-01T23:00:00Z", "2026-12-01T23:00:00Z"), t = Date.now(), r = argus.replay(); console.log({ ms: Date.now() - t, trades: r.trades, ret: r.ret.toFixed(3), avgR: r.averageR }); assert.ok(r.points.length > 900 && r.trades > 0); });
