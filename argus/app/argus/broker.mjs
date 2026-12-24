// Simulated broker: resting entries, bracket exits, the R-ladder ratchet and order guards.
import { COST, RATCHET, RISK_OFF, CAPITAL } from "./config.mjs";
import { ticketHash, validateTicket } from "./ticket.mjs";

export const openAccount = (startedAt, capital = CAPITAL) => ({ startedAt, startingCapital: capital, cash: capital, positions: {}, orders: {}, closed: [], costs: 0, income: 0, bench: 0, cursor: null, points: [] });

// Section 9.2: placement needs a registry record for exactly this ticket, claimed once.
export function placeTicket(account, ticket, hash, registry, ctx, session = null) {
  const record = registry[hash], fail = reasons => ({ placed: false, reasons });
  if (ticketHash(ticket) !== hash) return fail(["Ticket changed after approval"]);
  if (record?.status !== "approved") return fail(["No approval on record for this ticket"]);
  const errors = validateTicket(ticket, ctx);
  if (errors.length) { record.status = "execution_failed"; return fail(errors); }
  record.status = "executed";
  account.orders[ticket.symbol] = { ticket, hash, placedAt: Math.floor(ctx.now.getTime() / 1000), session, triggered: false };
  return { placed: true };
}
function close(account, symbol, price, bar, reason, log) {
  const p = account.positions[symbol], net = price * (1 - COST), pnl = p.qty * (net - p.avg);
  account.cash += p.qty * net; account.costs += p.qty * price * COST;
  delete account.positions[symbol];
  const trade = { symbol, qty: p.qty, entry: p.avg, exit: net, opened: p.opened, closed: bar.t, closedOn: bar.date, pnl: pnl + p.dividends, r: (pnl + p.dividends) / (p.qty * p.oneR), reason, grade: p.grade, type: p.type, riskOff: p.riskOff, hash: p.hash };
  account.closed.push(trade);
  log("exit", symbol, `${reason}: sold ${p.qty} at $${net.toFixed(2)} (${trade.r >= 0 ? "+" : ""}${trade.r.toFixed(2)}R)`, trade);
}
function entryPrice(order, bar) {
  const { trigger_price: trigger, limit_price: cap, order_type } = order.ticket;
  if (order_type === "LMT" || order.triggered) return bar.o <= cap ? bar.o : bar.l < cap ? cap : null;
  if (bar.o >= trigger) { order.triggered = true; return bar.o <= cap ? bar.o : bar.l < cap ? cap : null; }
  if (bar.h >= trigger) { order.triggered = true; return cap; } // Conservative: pay the cap, not the trigger.
  return null;
}
function ratchet(account, symbol, p, bar, log) {
  p.best = Math.max(p.best, (bar.c * (1 - COST) - p.avg) / p.oneR);
  const locked = p.best >= 2 ? Math.floor((p.best - 1) / RATCHET.step + 1e-9) * RATCHET.step : p.best >= 1 ? 0 : null;
  if (locked !== null) {
    const bottom = Math.floor((p.avg + locked * p.oneR) * 100) / 100;
    if (bottom > p.bottom && bottom <= bar.c * (1 - RATCHET.cushion - RATCHET.reserve)) {
      log("ratchet", symbol, `Bottom raised from $${p.bottom.toFixed(2)} to $${bottom.toFixed(2)} (${locked ? "+" + locked.toFixed(2) + "R locked" : "breakeven"})`);
      p.bottom = bottom;
    }
  }
  if (bar.c >= p.target * (1 - RATCHET.targetNear) && bar.t - (p.extended || 0) >= RATCHET.targetSeconds) {
    const target = Math.round(p.target * (1 + RATCHET.targetExtend) * 100) / 100;
    log("target", symbol, `Target extended from $${p.target.toFixed(2)} to $${target.toFixed(2)}`);
    p.target = target; p.extended = bar.t;
  }
}
// One completed bar: { t (epoch seconds at the bar's end), date, o, h, l, c }.
// When a bar touches both exits the bottom is assumed to fill first.
export function stepBar(account, symbol, bar, log) {
  const order = account.orders[symbol];
  if (order) {
    if (bar.t <= (order.lastBar || 0)) return;
    order.lastBar = bar.t; order.session ??= bar.date;
    const price = order.session === bar.date ? entryPrice(order, bar) : null;
    if (price !== null) {
      const t = order.ticket, avg = price * (1 + COST), qty = t.quantity;
      account.cash -= avg * qty; account.costs += price * qty * COST;
      delete account.orders[symbol];
      account.positions[symbol] = { qty, avg, last: bar.c, opened: bar.t, openedOn: bar.date, bottom: t.bracket.stop_price, initialBottom: t.bracket.stop_price, target: t.bracket.target_price,
        oneR: avg - t.bracket.stop_price, best: 0, extended: 0, lastBar: bar.t, dividends: 0, grade: t.setup_grade, type: t.entry_gate, riskOff: t.risk_off.warned, hash: order.hash, thesis: t.thesis };
      log("fill", symbol, `Bought ${qty} at $${avg.toFixed(2)}, bottom $${t.bracket.stop_price.toFixed(2)}, target $${t.bracket.target_price.toFixed(2)}`, { symbol, qty, price: avg, at: bar.t });
      // A fill at or below the bottom is stopped immediately and books cost against the planned risk.
      if (price <= t.bracket.stop_price) { account.positions[symbol].oneR = t.limit_price - t.bracket.stop_price; close(account, symbol, price, bar, "Bottom", log); }
      else if (bar.l <= t.bracket.stop_price) close(account, symbol, t.bracket.stop_price, bar, "Bottom", log);
    }
    return;
  }
  const p = account.positions[symbol];
  if (!p || bar.t <= p.lastBar) return;
  p.lastBar = bar.t; p.last = bar.c;
  if (bar.o <= p.bottom || bar.l <= p.bottom) return close(account, symbol, Math.min(bar.o, p.bottom), bar, p.bottom > p.initialBottom ? "Raised bottom" : "Bottom", log);
  if (bar.h >= p.target) return close(account, symbol, Math.max(bar.o, p.target), bar, "Target", log);
  ratchet(account, symbol, p, bar, log);
}
export function applyAction(account, symbol, date, { dividend = 0, split = 1 }, log) {
  if (split !== 1 && account.orders[symbol]) { delete account.orders[symbol]; log("cancel", symbol, "Working buy cancelled because of a share split"); }
  const p = account.positions[symbol];
  if (!p || p.openedOn >= date) return;
  p.actions ??= {};
  if (split !== 1 && !p.actions["s" + date]) {
    p.actions["s" + date] = 1; p.qty *= split;
    for (const k of ["avg", "last", "bottom", "initialBottom", "target", "oneR"]) p[k] /= split;
    const whole = Math.floor(p.qty + 1e-9);
    account.cash += (p.qty - whole) * p.last; p.qty = whole;
    log("action", symbol, `Adjusted for a ${split}-for-1 split`);
    if (!whole) delete account.positions[symbol];
  }
  if (dividend && !p.actions["d" + date]) {
    p.actions["d" + date] = 1; const amount = p.qty * dividend;
    account.cash += amount; account.income += amount; p.dividends += amount;
    log("action", symbol, `Distribution of $${amount.toFixed(2)} credited`);
  }
}
export function expireOrders(account, date, log) {
  for (const [symbol, o] of Object.entries(account.orders)) if (o.session && o.session <= date) {
    delete account.orders[symbol]; log("expire", symbol, "Unfilled day order expired at the close");
  }
}
// Mechanical risk-off tape (4.4). Missing inputs return null, never a guess.
export function regimeOf({ spy = null, qqq = null, futures = null, vix = null }) {
  if (vix === null || (futures === null && (spy === null || qqq === null))) return null;
  return { riskOff: vix >= RISK_OFF.vix || [spy, qqq, futures].some(x => x !== null && x <= RISK_OFF.move), spy, qqq, futures, vix };
}
export function runGuard(account, regime, label, log) {
  if (!regime || regime.futures === null) { log("health", null, `${label}: futures or VIX missing, so no order was changed`); return; }
  if (!regime.riskOff) return;
  for (const [symbol, o] of Object.entries(account.orders)) {
    const card = o.ticket.risk_off;
    if (card.warned && regime.futures > RISK_OFF.keepFutures && regime.vix <= card.vix + RISK_OFF.keepVix) continue;
    delete account.orders[symbol];
    log("cancel", symbol, `${label}: unfilled buy cancelled in a risk-off market (VIX ${regime.vix.toFixed(1)}, futures ${(regime.futures * 100).toFixed(1)}%)`);
  }
}
