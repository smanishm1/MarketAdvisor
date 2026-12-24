// Sizing (8.1), portfolio gates (8.2), ticket and hash (7, 9.2), validation (7.4).
import { createHash } from "node:crypto";
import { COST, ENTRY, RISK, UNIVERSE, correlated } from "./config.mjs";
import { cents, highVolatility, reserve, rewardRisk } from "./setups.mjs";

export const canonical = v => Array.isArray(v) ? "[" + v.map(canonical).join(",") + "]"
  : v && typeof v === "object" ? "{" + Object.keys(v).filter(k => v[k] !== undefined).sort().map(k => JSON.stringify(k) + ":" + canonical(v[k])).join(",") + "}"
  : JSON.stringify(v);
export const ticketHash = ticket => createHash("sha256").update(canonical(ticket)).digest("hex").slice(0, 12);

export const equityOf = account => account.cash + Object.values(account.positions).reduce((s, p) => s + p.qty * p.last, 0);
const pendingNotional = account => Object.values(account.orders).reduce((s, o) => s + o.ticket.quantity * o.ticket.limit_price * (1 + COST), 0);
export const usableCash = account => account.cash - pendingNotional(account) - equityOf(account) * RISK.cashBuffer;

export function riskFraction(grade, volatile, aRisk) {
  if (grade === "A+") return RISK.exceptional;
  if (grade !== "A" && grade !== "B") return 0;
  return RISK.standard * (grade === "B" && !aRisk ? RISK.half : 1) * (volatile && !aRisk ? RISK.half : 1);
}
function portfolioGate(symbol, account) {
  const taken = [...Object.keys(account.positions), ...Object.keys(account.orders)];
  if (taken.includes(symbol)) return "Already held or has a working buy";
  if (taken.length >= RISK.maxPositions) return "Position limit reached (5)";
  if (correlated(symbol)) {
    if (taken.filter(correlated).length >= RISK.maxCorrelated) return "AI and semiconductor cap reached (3)";
  } else if (taken.some(s => !correlated(s) && UNIVERSE[s].cluster === UNIVERSE[symbol].cluster)) return `Already in the ${UNIVERSE[symbol].cluster} cluster`;
  return null;
}
function readiness(type, trigger, cap, bottom, last) {
  if (!(last > 0)) return "No usable price";
  if (last <= bottom) return "Price is already at or below the bottom";
  if (type === "L" ? last > cap * (1 + ENTRY.passiveMax) : last > trigger * (1 + ENTRY.noChase)) return type === "L" ? "Price is more than 2% above the limit" : "No chase: more than 0.5% above the trigger";
  return null;
}
// ctx: { account, tier1:Set, aRisk:Set, analysis, last, now, regime, source }
export function buildTicket(setup, ctx) {
  const { account, analysis: a } = ctx, { symbol, type, trigger, cap, bottom, target, grade } = setup;
  const no = reason => ({ reason });
  if (!ctx.tier1.has(symbol)) return no("Not in Tier 1");
  if (!a) return no("Not enough price history");
  if (!["A+", "A", "B"].includes(grade)) return no(grade ? "Grade C is no trade" : "No grade declared");
  const notReady = readiness(type, trigger, cap, bottom, ctx.last), gate = portfolioGate(symbol, account);
  if (notReady || gate) return no(notReady || gate);
  if (!(bottom < trigger && target > cap)) return no("Bottom must be below entry and target above it");
  if (bottom > trigger - RISK.stopFloorATR * a.atr + 1e-6) return no("Bottom is inside the 0.5 x ATR stop floor");
  if (type === "B" && target > trigger + RISK.breakoutCeilingATR * a.atr + 1e-6) return no("Target is above the 2.0 x ATR breakout ceiling");
  const rr = rewardRisk(cap, bottom, target);
  if (rr < RISK.minRR) return no(`Reward to risk is ${rr.toFixed(2)}, below 3.0`);

  const equity = equityOf(account), volatile = highVolatility(a, cap), aRisk = ctx.aRisk.has(symbol);
  const fraction = riskFraction(grade, volatile, aRisk), budget = equity * fraction, perShare = cap - bottom + reserve(cap, bottom);
  if (perShare > budget) return no(`One share risks $${perShare.toFixed(2)}, above the $${budget.toFixed(2)} limit`);
  if (cap > equity * RISK.notional) return no(`One share costs $${cap.toFixed(2)}, above the 60% cap of $${(equity * RISK.notional).toFixed(2)}`);
  const cash = usableCash(account), quantity = Math.min(Math.floor(budget / perShare), Math.floor(equity * RISK.notional / cap), Math.floor(cash / (cap * (1 + COST))), RISK.maxShares);
  if (quantity < 1) return no(`One share costs $${cap.toFixed(2)}, above usable cash of $${Math.max(0, cash).toFixed(2)}`);
  return { ticket: {
    symbol, asset_class: UNIVERSE[symbol].kind, currency: "USD", side: "BUY", position_intent: "ENTRY_LONG",
    order_type: type === "L" ? "LMT" : "STP LMT", entry_gate: { L: "passive_pullback", B: "breakout_stop_limit", R: "reclaim_stop_limit" }[type],
    trigger_price: trigger, limit_price: cap, quantity, time_in_force: "DAY",
    bracket: { stop_price: bottom, stop_type: "STP", target_price: target, exit_tif: "GTC", outside_rth: false },
    risk: { reward_risk: cents(rr), max_loss_usd: cents(perShare * quantity), stop_execution_slippage_buffer_usd: cents(reserve(cap, bottom)), est_notional_usd: cents(cap * quantity) },
    setup_grade: grade, high_volatility: volatile, a_risk: aRisk, atr14: a.atr,
    equity_risk: { percentage: fraction, equity_usd: cents(equity), ceiling_usd: cents(budget) },
    risk_off: ctx.regime?.riskOff ? { warned: true, vix: ctx.regime.vix } : { warned: false },
    provenance_origin: ctx.source.origin, source_sha256: ctx.source.sha256, thesis: setup.thesis, created_at: ctx.now.toISOString(),
  } };
}
// Independent recheck immediately before placement. Returns every failure.
export function validateTicket(t, ctx) {
  const type = { passive_pullback: "L", breakout_stop_limit: "B", reclaim_stop_limit: "R" }[t.entry_gate], { account } = ctx;
  const bottom = t.bracket?.stop_price, target = t.bracket?.target_price, cap = t.limit_price, trigger = t.trigger_price, equity = equityOf(account);
  const perShare = cap - bottom + reserve(cap, bottom), rr = rewardRisk(cap, bottom, target);
  const fraction = riskFraction(t.setup_grade, highVolatility({ atr: t.atr14 }, cap), ctx.aRisk.has(t.symbol));
  return [
    !ctx.tier1.has(t.symbol) && "Symbol is not Tier 1",
    t.side !== "BUY" && "Entries must be buys",
    !(type === "L" ? t.order_type === "LMT" && cap === trigger : type && t.order_type === "STP LMT" && cap > trigger) && "Order type is not allowed",
    !(bottom > 0 && bottom < trigger && target > cap && t.bracket.exit_tif === "GTC") && "Bracket is missing or invalid",
    !(rr >= RISK.minRR && Math.abs(cents(rr) - t.risk.reward_risk) < 0.011) && "Reward to risk does not verify",
    !(bottom <= trigger - RISK.stopFloorATR * t.atr14 + 1e-6) && "Stop floor breached",
    type === "B" && !(target <= trigger + RISK.breakoutCeilingATR * t.atr14 + 1e-6) && "Target ceiling breached",
    !(Number.isInteger(t.quantity) && t.quantity >= 1 && t.quantity <= RISK.maxShares) && "Quantity is invalid",
    !(perShare * t.quantity <= equity * fraction + 1e-6) && "Risk exceeds the equity limit",
    !(cap * t.quantity <= equity * RISK.notional + 1e-6) && "Notional exceeds 60% of equity",
    !(cap * t.quantity * (1 + COST) <= usableCash(account) + 1e-6) && "Notional exceeds usable cash",
    portfolioGate(t.symbol, account),
    readiness(type, trigger, cap, bottom, ctx.last),
    !t.source_sha256 && "Source is not recorded",
  ].filter(Boolean);
}
