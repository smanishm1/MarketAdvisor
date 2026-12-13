import test from "node:test";
import assert from "node:assert/strict";
import seed from "../trading/data/seed.json" with { type: "json" };
import { CAPITAL, CORE_WEIGHT, COST, SYMBOLS } from "../trading/config.mjs";
import { advancePaper, backtest, makeTape, markOpenSession, observeSession, openAccount, rankings, schedule } from "../trading/engine.mjs";
import { completedThrough, fetchMarket, fetchRows, parseChart, shiftDate } from "../trading/market.mjs";
import { localDatabase } from "../trading/local-db.mjs";
import { dashboard, status, sync } from "../trading/service.mjs";

const last = seed.rows.at(-1), base = last[0];
const at = (day, time = "23:00:00") => new Date(day + "T" + time + "Z");
function following(day) {
  let next = shiftDate(day, 1);
  while ([0,6].includes(at(next).getUTCDay())) next = shiftDate(next, 1);
  return next;
}
const nextDay = following(base);
const flat = (date, price = 100) => [date, ...SYMBOLS.map(() => [price, price, 0, 1])];
function setup(rows = seed.rows) {
  const tape = makeTape(rows), day = rows.at(-1)[0], acc = openAccount(at(day).toISOString(), day);
  schedule(acc, tape, at(day)); return { tape, acc };
}
test("daily cut-off uses New York time on summer and winter dates", () => {
  assert.equal(completedThrough(new Date("2026-07-08T20:59:59Z")), "2026-07-07");
  assert.equal(completedThrough(new Date("2026-07-08T21:00:00Z")), "2026-07-08");
  assert.equal(completedThrough(new Date("2026-11-24T21:59:59Z")), "2026-11-23");
});
test("Yahoo quote parsing restores actual pre-split prices and distributions", () => {
  const dates = ["2026-11-23","2026-11-24","2026-11-25"].map(d => at(d, "14:30:00").getTime() / 1000);
  const chart = { meta: { symbol:"QQQ",currency:"USD" }, timestamp:dates,
    indicators:{quote:[{open:[50,51,53],close:[51,52,54]}]},
    events:{dividends:{a:{date:dates[0],amount:.5}},splits:{b:{date:dates[1],numerator:2,denominator:1}}} };
  const bars = parseChart({chart:{result:[chart]}}, "QQQ", "2026-11-24");
  assert.deepEqual([...bars.keys()].sort(), ["2026-11-23","2026-11-24"]);
  assert.deepEqual(bars.get("2026-11-23"), [100,102,1,1]);
  assert.deepEqual(bars.get("2026-11-24"), [51,52,0,2]);
});
test("a provider with a missing ETF session cannot advance the tape", async () => {
  const dates = [at(base, "14:30:00").getTime()/1000, at(nextDay, "14:30:00").getTime()/1000];
  const source = async url => {
    const symbol = url.pathname.split("/").at(-1), timestamp = symbol === "XLE" ? dates.slice(1) : dates;
    return Response.json({ chart: { result: [{ meta:{ symbol,currency:"USD" }, timestamp, indicators:{quote:[{open:[100,100],close:[100,100]}]} }] } });
  };
  await assert.rejects(fetchRows(base, at(nextDay), source), /line up/);
});
test("the replay and ranking at a cutoff are independent of later market prices", () => {
  const i = seed.rows.findIndex(x => x[0] >= "2023-01-03");
  const cutoff = seed.rows.slice(0,i), earlier = makeTape(cutoff), whole = makeTape(seed.rows);
  assert.deepEqual(rankings(earlier,i-1), rankings(whole,i-1));
  const a = backtest(earlier), b = backtest(whole);
  assert.deepEqual(a.points,b.points.slice(0,a.points.length));
  assert.deepEqual(a.fills,b.fills.filter(f => f.date <= cutoff.at(-1)[0]));
  assert.ok(b.fills.every(f => f.signalDate < f.date));
});
test("a funded paper account buys only at a future eligible open, at modeled cost", () => {
  const {acc} = setup();
  assert.deepEqual(acc.positions,{}); assert.equal(acc.cash,CAPITAL);
  const next = flat(nextDay);
  const [{point, fills}] = advancePaper(acc, makeTape([...seed.rows,next]), at(nextDay));
  assert.equal(fills.length, Object.keys(acc.positions).length);
  assert.ok(fills.some(f => f.symbol === "QQQ")); assert.ok(fills.every(f => f.price === 100 * (1+COST) && f.signalDate === base));
  assert.ok(acc.cash >= 0);
  assert.ok(Math.abs(acc.positions.QQQ.qty * 100 - CORE_WEIGHT * CAPITAL) < .01);
  assert.ok(Math.abs(point[1] - (CAPITAL - fills.reduce((s,f) => s + f.qty*100*COST,0))) < .01);
  assert.ok(Math.abs(point[2] - CAPITAL/(1+COST)) < .01);
});
test("a queued legacy account and both benchmarks start at $1,000 across reloads", async () => {
  const db = localDatabase(":memory:");
  try {
    const { acc } = setup();
    const plan = structuredClone(acc.plan);
    delete acc.startingCapital;
    acc.cash = 100_000;
    db.prepare("INSERT INTO engine(id, revision, data) VALUES(1, 5, ?)").bind(JSON.stringify({account: acc})).run();
    const reads = await Promise.all([dashboard(db,at(base)), dashboard(db,at(base))]);
    for (const view of reads) {
      assert.equal(view.paper.startingCapital, 1_000);
      assert.equal(view.paper.cash, 1_000);
      assert.equal(view.paper.value, 1_000);
      assert.deepEqual(view.paper.points, [[base, 1_000, 1_000]]);
      assert.deepEqual(view.replay.points[0].slice(1), [1_000, 1_000]);
      assert.deepEqual(view.paper.plan, plan);
    }
    assert.equal(db.prepare("SELECT revision FROM engine").execute().results[0].revision, 6);
    await sync(db, {clock: () => at(nextDay), source: async () => [last, flat(nextDay)]});
    const {paper} = await dashboard(db,at(nextDay));
    assert.ok(Math.abs(paper.holdings.find(p => p.symbol === "QQQ").value - 650) < .01);
    assert.ok(Math.abs(paper.points.at(-1)[2] - 1_000 / (1 + COST)) < .01);
  } finally { db.close(); }
});
test("a legacy ledger with recorded performance keeps its original return basis", async () => {
  const db = localDatabase(":memory:");
  try {
    const {acc} = setup();
    delete acc.startingCapital;
    acc.lastRebalance = base;
    acc.cash = 10_000;
    acc.positions.QQQ = { qty: 100, basis: 90_000 };
    db.prepare("INSERT INTO engine(id, revision, data) VALUES(1, 2, ?)").bind(JSON.stringify({account: acc})).run();
    const mark = {point: [base, 95_000, 100_400], fills: []};
    db.prepare("INSERT INTO paper_marks(day,data) VALUES(?,?)").bind(base,JSON.stringify(mark)).run();
    const {paper} = await dashboard(db,at(base));
    assert.equal(paper.startingCapital, 100_000);
    assert.equal(paper.cash, 10_000);
    assert.equal(paper.holdings[0].qty, 100);
    assert.deepEqual(paper.points, [mark.point]);
    assert.ok(Math.abs(paper.drawdown + .05) < 1e-10);
  } finally { db.close(); }
});
test("an instruction placed after the open cannot earn that day's return", () => {
  const now = at(nextDay,"16:00:00"), acc = openAccount(now.toISOString(), base);
  schedule(acc,makeTape(seed.rows),now);
  const next = flat(nextDay), tape = makeTape([...seed.rows,next]);
  const [d] = advancePaper(acc,tape,at(nextDay));
  assert.deepEqual(d.fills,[]); assert.deepEqual(d.point,[nextDay,CAPITAL,CAPITAL]);
  assert.equal(acc.plan.signalDate,nextDay);
});
test("missing a month-end signal never invents a backdated rebalance", () => {
  const end = seed.rows.findIndex(r => r[0] === "2025-11-26");
  const {acc} = setup(seed.rows.slice(0,end+1));
  acc.lastRebalance = "2025-11-03"; acc.plan = null;
  schedule(acc,makeTape(seed.rows.slice(0,end+1)),at("2025-11-26"));
  const later = seed.rows.filter(r => r[0] <= "2025-12-02");
  const days = advancePaper(acc,makeTape(later),at("2025-12-02"));
  assert.ok(days.every(d => d.fills.length === 0)); assert.equal(acc.plan.signalDate,"2025-12-02");
});
test("splits preserve basis and value; dividends go to cash and reinvest in SPY", () => {
  const acc = openAccount(at(base).toISOString(),base);
  acc.cash = 10; acc.positions.QQQ = { qty:5,basis:400 }; acc.benchQty = 5;
  const next = flat(nextDay,50);
  next[SYMBOLS.indexOf("QQQ")+1]=[50,50,1,2]; next[SYMBOLS.indexOf("SPY")+1]=[50,50,1,2];
  const [d] = advancePaper(acc,makeTape([...seed.rows,next]),at(nextDay));
  assert.deepEqual(acc.positions.QQQ,{qty:10,basis:400}); assert.equal(acc.cash,20);
  assert.deepEqual(d.point,[nextDay,520,510]); assert.equal(acc.distributions,10);
});
test("retries, concurrent refreshes and a feed failure preserve one ledger", async () => {
  const db = localDatabase(":memory:");
  try {
    await dashboard(db,at(base));
    const next = flat(nextDay), options = { clock:() => at(nextDay), source:async () => [last,next] };
    const results = await Promise.all([sync(db,options),sync(db,options)]);
    assert.equal(results.reduce((n,r) => n + r.sessionsAdded,0),1);
    const first = await dashboard(db,at(nextDay));
    assert.equal((await sync(db,options)).fillsAdded,0);
    await assert.rejects(sync(db,{...options,source:async () => {throw new Error("feed offline");}}),/feed offline/);
    const after = await dashboard(db,at(nextDay));
    assert.deepEqual(after.paper, first.paper); assert.equal(after.error,"feed offline");
    assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM paper_marks").execute()).results[0].n,1);
    await sync(db,options); assert.equal((await status(db,at(nextDay))).error,null);
  } finally { db.close(); }
});

test("only an aligned, recent, regular-session feed can mark the portfolio", async () => {
  const today = "2026-11-27", previous = "2026-11-25";
  const seconds = (d, t) => at(d, t).getTime() / 1000;
  const start = seconds(today, "14:30:00"), end = seconds(today, "18:00:00");
  async function run(now, staleSymbol = null) {
    return fetchMarket(previous, at(today, now), async url => {
      const symbol = url.pathname.split("/").at(-1);
      const meta = { symbol, currency: "USD", regularMarketPrice: 102,
        regularMarketTime: symbol === staleSymbol ? start - 1 : start + 60,
        currentTradingPeriod: { regular: {start, end} } };
      return Response.json({chart: {result: [{meta, timestamp: [seconds(previous,"14:30:00"), start],
        indicators: {quote: [{open: [99,100],close: [98,101]}]}}]}});
    });
  }
  const good = await run("14:32:00");
  assert.deepEqual(good.rows.map(r => r[0]), [previous]);
  assert.deepEqual(good.live.row[1], [100,102,0,1]);
  assert.equal(good.live.asOf, at(today,"14:31:00").toISOString());
  assert.equal(good.live.previousDate, previous);
  assert.equal((await run("14:32:00", "QQQ")).live, null);
  assert.equal((await run("15:05:00")).live, null);
  assert.equal((await run("13:30:00")).live, null);
  assert.equal((await run("18:01:00")).live, null);
});

test("the opening batch books once, marks to fresh quotes, and retains its fills at the close", async () => {
  const db = localDatabase(":memory:");
  try {
    await dashboard(db, at(base));
    function intraday(time, open, price) {
      const row = flat(nextDay, open);
      for (const bar of row.slice(1)) bar[1] = price;
      return {clock: () => at(nextDay,time), source: async () => ({rows: [last], live: {
        row, previousDate: base, asOf: at(nextDay,time).toISOString(), openAt: at(nextDay,"14:30:00").toISOString(),
        times: SYMBOLS.map(() => at(nextDay,time).getTime() / 1000),
      }})};
    }
    const morning = intraday("14:32:00",100,102);
    const runs = await Promise.all([sync(db,morning),sync(db,morning)]);
    const early = (await dashboard(db,morning.clock())).paper;
    assert.ok(early.fills.length > 0);
    assert.equal(runs.reduce((n,r) => n+r.fillsAdded,0), early.fills.length);
    assert.equal(early.plan,null);
    assert.equal(early.holdings.find(h => h.symbol === "QQQ").qty,6.5);
    assert.ok(early.holdings.every(h => h.price === 102));
    assert.ok(early.fills.every(f => f.price === 100*(1+COST) && f.executedAt === at(nextDay,"14:30:00").toISOString()));
    const noon = intraday("17:00:00",105,110);
    assert.equal((await sync(db,noon)).fillsAdded,0);
    await sync(db,morning);
    const mid = (await dashboard(db,noon.clock())).paper;
    assert.equal(mid.quoteAt,noon.clock().toISOString());
    assert.deepEqual(mid.fills,early.fills); assert.equal(mid.cash,early.cash);
    assert.ok(mid.value > early.value);
    const close = flat(nextDay,105);
    for (const bar of close.slice(1)) bar[1] = 112;
    const final = {clock:()=>at(nextDay), source:async()=>({rows:[last,close],live:null})};
    const saved = await sync(db, final);
    assert.equal(saved.sessionsAdded,1); assert.equal(saved.fillsAdded,0);
    const end = (await dashboard(db,at(nextDay))).paper;
    assert.equal(end.quoteAt,null); assert.deepEqual(end.fills,early.fills);
    assert.equal(end.cash,early.cash); assert.equal(end.costs,early.costs);
    assert.equal(end.points.filter(p=>p[0]===nextDay).length,1);
    assert.ok(Math.abs(end.points.at(-1)[2] - CAPITAL * 112 / (100*(1+COST))) < .01);
    assert.ok(end.holdings.every(h=>h.price===112));
    assert.equal((await status(db,at(nextDay))).fills,end.fills.length);
  } finally { db.close(); }
});

test("overnight splits and income survive intraday restarts and settle once", () => {
  const acc = openAccount(at(base).toISOString(), base);
  acc.cash=10; acc.positions.QQQ={qty:5,basis:400}; acc.benchQty=5;
  const row=flat(nextDay,50);
  for (const s of ["SPY","QQQ"]) row[SYMBOLS.indexOf(s)+1] = [50,55,1,2];
  const quote={row,previousDate:base,asOf:at(nextDay,"14:35:00").toISOString(),openAt:at(nextDay,"14:30:00").toISOString()};
  const live=observeSession(acc,quote,null);
  const mark=markOpenSession(acc,JSON.parse(JSON.stringify(live)));
  assert.equal(mark.account.cash,20); assert.equal(mark.account.positions.QQQ.qty,10);
  assert.equal(mark.account.benchQty,10); assert.deepEqual(mark.point,[nextDay,570,560]);
  const [end]=advancePaper(acc,makeTape([...seed.rows,row]),at(nextDay),live);
  assert.deepEqual(end.point,mark.point); assert.equal(acc.cash,20); assert.equal(acc.distributions,10);
  assert.ok(Math.abs(acc.benchQty-(10+10/55)) < 1e-10);
});
