import seed from "./data/seed.json" with { type: "json" };
import { CAPITAL, CASH_COLOR, CORE_WEIGHT, COST, FUNDS, SYMBOLS } from "./config.mjs";
import { advancePaper, backtest, makeTape, markOpenSession, observeSession, openAccount, rankings, schedule, snapshot } from "./engine.mjs";
import { eastern, fetchMarket, regularHours, shiftDate } from "./market.mjs";

if (String(seed.symbols) !== String(SYMBOLS)) throw new Error("Market snapshot columns do not match the strategy.");
let cachedResearch;

async function read(db) {
  const [engine, bars, marks] = await db.batch([
    db.prepare("SELECT revision, data FROM engine WHERE id = 1"),
    db.prepare("SELECT data FROM market_sessions ORDER BY day"),
    db.prepare("SELECT data FROM paper_marks ORDER BY day"),
  ]);
  const decoded = q => q.results.map(r => JSON.parse(r.data));
  const lastSeed = seed.rows.at(-1)[0];
  // Existing forward-recorded bars take precedence over any replacement seed.
  const extra = decoded(bars);
  const rows = !extra.length || extra[0][0] > lastSeed ? seed.rows.concat(extra) :
    [...new Map([...seed.rows, ...extra].map(r => [r[0], r])).values()].sort((a, b) => a[0].localeCompare(b[0]));
  const row = engine.results[0];
  return { rows, marks: decoded(marks), revision: row?.revision, state: row && JSON.parse(row.data) };
}
async function load(db, now) {
  let data = await read(db);
  if (!data.state) {
    const account = openAccount(now.toISOString(), data.rows.at(-1)[0]);
    schedule(account, makeTape(data.rows), now);
    const state = { account, checkedAt: null, lastSuccess: null, error: null };
    await db.prepare("INSERT OR IGNORE INTO engine(id, revision, data) VALUES(1, 0, ?)").bind(JSON.stringify(state)).run();
    data = await read(db);
  }
  // Earlier ledgers all opened at $100,000. A pending instruction has no
  // quantities yet, so an untouched account can take the new opening deposit.
  while (data.state.account.startingCapital === undefined) {
    const account = data.state.account;
    const originalDeposit = 100_000;
    const untouched = account.cash === originalDeposit && data.marks.length === 0 &&
      !account.lastRebalance && account.benchQty === 0 && Object.keys(account.positions).length === 0;
    account.startingCapital = untouched ? CAPITAL : originalDeposit;
    if (untouched) account.cash = CAPITAL;
    const saved = await db.prepare("UPDATE engine SET data = ?, revision = revision + 1 WHERE id = 1 AND revision = ?")
      .bind(JSON.stringify(data.state), data.revision).run();
    if (saved.meta.changes === 1) return { ...data, revision: data.revision + 1 };
    data = await read(db);
  }
  return data;
}
function writeBatch(db, data, newBars, days) {
  const { state, revision } = data, statements = [];
  // Every write in the transaction checks the same revision. Losing a race
  // leaves prices, account, and fills untouched, then the caller retries.
  for (const [table, records] of [["market_sessions", newBars.map(r => [r[0],r])], ["paper_marks", days.map(d => [d.point[0], d])]]) {
    for (let i = 0; i < records.length; i += 100) {
      const chunk = JSON.stringify(records.slice(i, i + 100));
      statements.push(db.prepare("INSERT INTO " + table + "(day,data) SELECT json_extract(value,'$[0]'),json_extract(value,'$[1]') FROM json_each(?) WHERE (SELECT revision FROM engine WHERE id=1)=?")
        .bind(chunk, revision));
    }
  }
  statements.push(db.prepare("UPDATE engine SET revision = revision + 1, data = ? WHERE id = 1 AND revision = ?").bind(JSON.stringify(state), revision));
  return db.batch(statements);
}
export async function sync(db, { clock = () => new Date(), source = fetchMarket } = {}) {
  let data = await load(db, clock()), downloaded, quote;
  try {
    const through = data.rows.at(-1)[0];
    const feed = await source(shiftDate(through, -7), clock());
    downloaded = Array.isArray(feed) ? feed : feed.rows;
    quote = feed.live;
    if (!downloaded.some(r => r[0] === through)) throw new Error("The latest stored session is missing from the market feed.");
    if (downloaded.at(-1)[0] < shiftDate(eastern(clock()).date, -4)) throw new Error("The provider has not supplied a recent complete session.");
    for (let attempt = 0; attempt < 4; attempt++) {
      const now = clock();
      const newBars = downloaded.filter(row => row[0] > data.rows.at(-1)[0]);
      const tape = makeTape(data.rows.concat(newBars));
      const prior = data.state.live;
      const days = advancePaper(data.state.account, tape, now, prior);
      const settled = prior && prior.row[0] <= data.state.account.cursor;
      const current = settled ? null : prior;
      data.state.live = observeSession(data.state.account, quote, current) || null;
      // Finalizing a session moves its existing fills into the daily ledger.
      // Only fills first published by this revision count as new executions.
      let fillsAdded = days.reduce((n, d) => n + d.fills.length, 0);
      if (settled) fillsAdded -= prior.booked.fills.length;
      if (!current && data.state.live) fillsAdded += data.state.live.booked.fills.length;
      Object.assign(data.state, { checkedAt: now.toISOString(), lastSuccess: now.toISOString(), error: null });
      const result = await writeBatch(db, data, newBars, days);
      if (result.at(-1).meta.changes === 1) {
        return { through: tape.rows.at(-1)[0], checkedAt: data.state.checkedAt, quoteAt: data.state.live?.asOf || null, sessionsAdded: newBars.length, fillsAdded };
      }
      data = await load(db, clock());
    }
    throw new Error("Another update is being saved. Retry shortly.");
  } catch (err) {
    // Report the failure against the last committed account, never the partially updated copy.
    await db.prepare("UPDATE engine SET revision=revision+1, data=json_set(data,'$.checkedAt',?,'$.error',?) WHERE id=1 AND revision=?")
      .bind(clock().toISOString(), err.message, data.revision).run();
    throw err;
  }
}
function period(points, from, to, column) {
  const before = points.filter(p => p[0] < from).at(-1) || points[0];
  let peak = before[column], drawdown = 0, last = before;
  for (const p of points) if (p[0] >= from && p[0] <= to) {
    peak = Math.max(peak, p[column]); drawdown = Math.min(drawdown, p[column] / peak - 1); last = p;
  }
  return { ret: last[column] / before[column] - 1, drawdown };
}
function research(rows) {
  const through = rows.at(-1)[0];
  if (cachedResearch?.through === through) return cachedResearch;
  const tape = makeTape(rows), replay = backtest(tape), sectorOnly = backtest(tape, 0);
  const comparisons = [["2020–2022", "2020-01-01", "2022-12-31"], ["2023 onward", "2023-01-01", through], ["Full period", "2020-01-01", through]].map(([label, from, to]) => ({
    label, from, to, strategy: period(replay.points, from, to, 1), sector: period(sectorOnly.points, from, to, 1), spy: period(replay.points, from, to, 2),
  }));
  cachedResearch = { through, replay, comparisons, rankings: rankings(tape, rows.length - 1) };
  return cachedResearch;
}
export async function dashboard(db, now = new Date()) {
  const { rows, marks, state } = await load(db, now);
  const { live } = state;
  const open = live && markOpenSession(state.account, live);
  const account = open?.account || state.account, baseline = eastern(new Date(account.startedAt)).date;
  const points = marks.map(m => m.point);
  const fills = marks.flatMap(m => m.fills);
  if (open) { points.push(open.point); fills.push(...open.fills); }
  // An intraday opening deposits cash before the first close on that date.
  if (!points.length || points[0][0] !== baseline) points.unshift([baseline, account.startingCapital, account.startingCapital]);
  const paper = snapshot(account, live?.row || rows.at(-1), points, fills);
  paper.quoteAt = live?.asOf || null;
  const result = research(rows);
  return { ...result, paper, funds: FUNDS, cashColor: CASH_COLOR, capital: CAPITAL, cost: COST, coreWeight: CORE_WEIGHT,
    checkedAt: state.checkedAt, lastSuccess: state.lastSuccess, error: state.error, regularHours: regularHours(now),
    delayed: result.through < shiftDate(eastern(now).date, -4) };
}
export async function status(db, now = new Date()) {
  const { rows, marks, state } = await load(db, now);
  const open = state.live && markOpenSession(state.account, state.live);
  const account = open?.account || state.account;
  return { through: rows.at(-1)[0], checkedAt: state.checkedAt, lastSuccess: state.lastSuccess,
    error: state.error, startedAt: account.startedAt, pending: account.plan, quoteAt: state.live?.asOf || null,
    startingCapital: account.startingCapital, cash: account.cash, lastRebalance: account.lastRebalance,
    fills: marks.reduce((n, m) => n + m.fills.length, open?.fills.length || 0) };
}
export async function tradingApi(request, db) {
  const url = new URL(request.url);
  const json = (data, code = 200) => Response.json(data, { status: code, headers: { "Cache-Control": "no-store" } });
  try {
    if (request.method === "GET" && url.pathname === "/api/dashboard") return json(await dashboard(db));
    if (request.method === "GET" && url.pathname === "/api/status") return json(await status(db));
    if (url.pathname === "/api/sync") {
      if (request.method !== "POST") return json({ error: "Use POST to sync the account." }, 405);
      if (request.headers.has("Origin") && request.headers.get("Origin") !== url.origin) return json({ error: "Invalid request origin." }, 403);
      return json(await sync(db));
    }
    return json({ error: "Unknown route." }, 404);
  } catch (err) {
    return json({ error: err.message || "The paper account could not be updated." }, 503);
  }
}
