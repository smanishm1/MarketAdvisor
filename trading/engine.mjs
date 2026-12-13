import { CAPITAL, CORE_WEIGHT, COST, REPLAY_START, SECTORS, SYMBOLS } from "./config.mjs";
import { beforeOpen, eastern, shiftDate } from "./market.mjs";

const column = Object.fromEntries(SYMBOLS.map((s, i) => [s, i + 1]));
const cents = n => Math.round(n * 100) / 100;
const down = n => Math.floor(n * 1e6) / 1e6;
const month = day => day.slice(0, 7);
const nextMonth = day => {
  const d = new Date(day.slice(0, 7) + "-01T12:00:00Z");
  d.setUTCMonth(d.getUTCMonth() + 1);
  return month(d.toISOString());
};

export function makeTape(rows) {
  // An index built forwards avoids future price adjustments leaking into signals.
  const indices = {};
  for (const symbol of SECTORS) {
    const series = [100], k = column[symbol];
    for (let i = 1; i < rows.length; i++) {
      const [, close, dividend, split] = rows[i][k];
      series.push(series[i - 1] * split * (close + dividend) / rows[i - 1][k][1]);
    }
    indices[symbol] = series;
  }
  return { rows, indices };
}
export function rankings(tape, i) {
  if (i < 252) return [];
  return SECTORS.map(symbol => {
    const index = tape.indices[symbol];
    const momentum = index[i - 21] / index[i - 252] - 1;
    let sum = 0;
    for (let j = i - 199; j <= i; j++) sum += index[j];
    const trend = index[i] / (sum / 200) - 1;
    return { symbol, momentum, trend, eligible: momentum > 0 && trend > 0 };
  }).sort((a, b) => b.momentum - a.momentum || a.symbol.localeCompare(b.symbol));
}
function targets(tape, i) {
  return rankings(tape, i).filter(s => s.eligible).slice(0, 3).map(s => s.symbol);
}

export function openAccount(startedAt, through, coreWeight = CORE_WEIGHT) {
  return { startedAt, cursor: through, startingCapital: CAPITAL, cash: CAPITAL, positions: {}, coreWeight, benchQty: 0, lastRebalance: null, plan: null, turnoverCost: 0, distributions: 0 };
}
function equity(account, row, priceField) {
  return account.cash + Object.entries(account.positions).reduce((value, [symbol, p]) => value + p.qty * row[column[symbol]][priceField], 0);
}
function bookFill(account, { symbol, qty, price, marketPrice, side }) {
  const p = account.positions[symbol] || { qty: 0, basis: 0 };
  if (side === "Buy") {
    if (qty * price > account.cash + 1e-6) throw new Error("Insufficient paper cash to reconcile the recorded fill.");
    p.basis += qty * price;
    p.qty += qty;
    account.cash -= qty * price;
  } else {
    if (qty > p.qty + 1e-8) throw new Error("Recorded sale exceeds shares after a corporate action.");
    p.basis *= Math.max(0, 1 - qty / p.qty);
    p.qty -= qty;
    account.cash += qty * price;
  }
  if (p.qty <= 1e-8) delete account.positions[symbol];
  else account.positions[symbol] = p;
  account.turnoverCost += qty * marketPrice * COST;
}
function rebalance(account, row, selected, signalDate) {
  const fills = [], nav = equity(account, row, 0);
  const sectorWeight = (0.99 - account.coreWeight) / 3;
  const orders = [...SECTORS, "QQQ"].map(symbol => {
    const open = row[column[symbol]][0];
    const weight = symbol === "QQQ" ? account.coreWeight : selected.includes(symbol) ? sectorWeight : 0;
    const target = down(nav * weight / open);
    const qty = account.positions[symbol]?.qty || 0;
    return { symbol, open, diff: target - qty, target };
  }).sort((a, b) => a.diff - b.diff);
  // Release cash from sales before sizing purchases. Costs are embedded in fills.
  for (const { symbol, open, diff, target } of orders) {
    if (!diff || (target > 0 && Math.abs(diff) * open < 1)) continue;
    const buy = diff > 0, price = open * (buy ? 1 + COST : 1 - COST);
    const qty = buy ? Math.min(down(diff), down(Math.max(0, account.cash) / price)) : -diff;
    if (qty <= 0) continue;
    const fill = { date: row[0], signalDate, symbol, side: buy ? "Buy" : "Sell", qty, price, marketPrice: open, value: cents(qty * price), cost: cents(qty * open * COST) };
    bookFill(account, fill);
    fills.push(fill);
  }
  account.lastRebalance = row[0];
  return fills;
}

function session(account, row, plan, startBenchmark, booked = null, final = true) {
  let income = 0;
  for (const [symbol, p] of Object.entries(account.positions)) {
    const [, , dividend, split] = row[column[symbol]];
    p.qty *= split;
    income += p.qty * dividend;
  }
  account.cash += income;
  account.distributions += income;
  const [open, close, dividend, split] = row[column.SPY];
  let benchmarkIncome = 0, benchmarkEntry = 0;
  if (account.benchQty) {
    account.benchQty *= split;
    benchmarkIncome = account.benchQty * dividend;
    if (final) account.benchQty += benchmarkIncome / close;
  } else {
    benchmarkEntry = booked ? booked.benchmarkEntry : startBenchmark ? account.startingCapital / (open * (1 + COST)) : 0;
    account.benchQty = benchmarkEntry;
  }
  let fills = [];
  if (booked) {
    fills = booked.fills;
    for (const fill of fills) bookFill(account, fill);
  } else if (plan) fills = rebalance(account, row, plan.symbols, plan.signalDate);
  const rebalanced = booked ? booked.rebalanced : Boolean(plan);
  if (rebalanced) { account.lastRebalance = row[0]; account.plan = null; }
  if (final) account.cursor = row[0];
  const benchmark = account.benchQty ? account.benchQty * close + (final ? 0 : benchmarkIncome) : account.startingCapital;
  return { point: [row[0], cents(equity(account, row, 1)), cents(benchmark)], fills, benchmarkEntry, rebalanced };
}
export function schedule(account, tape, now) {
  const i = tape.rows.length - 1, day = tape.rows[i][0], today = eastern(now).date;
  if (i < 252 || day < shiftDate(today, -4)) {
    account.plan = null;
    return;
  }
  // Refresh a conditional month-opening instruction each evening. After a
  // missed update only a newly committed instruction may fill at a future open.
  const earliestMonth = account.lastRebalance && month(account.lastRebalance) === month(day) ? nextMonth(day) : month(day);
  if (account.plan?.signalDate === day && account.plan.earliestMonth === earliestMonth) return;
  account.plan = { signalDate: day, placedAt: now.toISOString(), earliestMonth, symbols: targets(tape, i) };
}
function openingPlan(account, previousDay, date) {
  const plan = account.plan;
  return plan && month(date) >= plan.earliestMonth && plan.signalDate === previousDay && beforeOpen(plan.placedAt, date) ? plan : null;
}
export function observeSession(account, quote, prior) {
  if (!quote || quote.row[0] <= account.cursor || quote.previousDate !== account.cursor) return prior;
  if (prior && (prior.row[0] !== quote.row[0] || quote.asOf < prior.asOf)) return prior;
  if (prior?.times && quote.times?.some((time, i) => time < prior.times[i])) return prior;
  if (prior) return { ...quote, booked: prior.booked };
  const date = quote.row[0], plan = openingPlan(account, quote.previousDate, date);
  const { fills, benchmarkEntry, rebalanced } = session(structuredClone(account), quote.row, plan, beforeOpen(account.startedAt, date), null, false);
  for (const fill of fills) fill.executedAt = quote.openAt;
  return { ...quote, booked: { fills, benchmarkEntry, rebalanced } };
}
export function markOpenSession(account, live) {
  const intraday = structuredClone(account);
  const { point, fills } = session(intraday, live.row, null, false, live.booked, false);
  return { account: intraday, point, fills };
}
export function advancePaper(account, tape, now, live = null) {
  const days = [], opened = eastern(new Date(account.startedAt)).date;
  for (let i = 1; i < tape.rows.length; i++) {
    const row = tape.rows[i], date = row[0];
    if (date <= account.cursor) continue;
    if (date < opened) { account.cursor = date; continue; }
    const plan = openingPlan(account, tape.rows[i - 1][0], date);
    const booked = live?.row[0] === date ? live.booked : null;
    const { point, fills } = session(account, row, plan, beforeOpen(account.startedAt, date), booked);
    days.push({ point, fills });
  }
  schedule(account, tape, now);
  return days;
}
export function backtest(tape, coreWeight = CORE_WEIGHT) {
  const { rows } = tape;
  const first = rows.findIndex(row => row[0] >= REPLAY_START);
  if (first < 253) throw new Error("The historical replay needs a full signal warm-up.");
  const baseline = rows[first - 1][0], account = openAccount(baseline + "T22:00:00Z", baseline, coreWeight);
  const points = [[baseline, account.startingCapital, account.startingCapital]], fills = [];
  for (let i = first; i < rows.length; i++) {
    const row = rows[i], prev = rows[i - 1][0];
    const decision = month(prev) !== month(row[0]) || i === first ? { symbols: targets(tape, i - 1), signalDate: prev } : null;
    const result = session(account, row, decision, true);
    points.push(result.point);
    fills.push(...result.fills);
  }
  return snapshot(account, rows.at(-1), points, fills);
}
export function snapshot(account, row, points, fills) {
  const holdings = Object.entries(account.positions).map(([symbol, p]) => {
    const price = row[column[symbol]][1], value = price * p.qty;
    return { symbol, qty: p.qty, price, basis: p.basis, value, pnl: value - p.basis };
  }).sort((a, b) => b.value - a.value);
  const value = account.cash + holdings.reduce((sum, p) => sum + p.value, 0);
  let peak = account.startingCapital, drawdown = 0;
  for (const [, nav] of points) { peak = Math.max(peak, nav); drawdown = Math.min(drawdown, nav / peak - 1); }
  return { points, fills, holdings, value, startingCapital: account.startingCapital, cash: account.cash, drawdown, costs: account.turnoverCost, distributions: account.distributions,
    lastRebalance: account.lastRebalance, startedAt: account.startedAt, plan: account.plan };
}
