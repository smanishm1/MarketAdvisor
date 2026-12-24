import { ANALYST, APPROVAL, CAPITAL, CONTEXT, COST, MONITOR, RISK, SYMBOLS, UNIVERSE } from "./config.mjs";
import { completedThrough, eastern, isHoliday, isWeekend, regularHours, shiftDate, weekday } from "./clock.mjs";
import { fetchDaily, fetchLive, fetchMinutes, fetchQuote, inBatches } from "./feed.mjs";
import { aRiskReview, analyze, makeSeries, promotionReview } from "./structure.mjs";
import { breakoutSetup, dailySetup, rankSetups } from "./setups.mjs";
import { buildTicket, canonical, equityOf, ticketHash } from "./ticket.mjs";
import { applyAction, expireOrders, openAccount, placeTicket, regimeOf, runGuard, stepBar } from "./broker.mjs";
import { askAnalyst, buildPacket, parseReport, toSetup } from "./analyst.mjs";
import { replay, summarize } from "./replay.mjs";
import { createHash } from "node:crypto";

const sha = text => createHash("sha256").update(text).digest("hex");
const GUARDS = [[5, 480, "Overnight guard"], [530, 555, "Pre-market guard"], [560, 569, "Pre-open guard"]];

export class Argus {
  constructor({ store, clock = () => new Date(), fetcher = fetch, readKey = async () => null, post, print = () => {} }) {
    Object.assign(this, { store, clock, fetcher, readKey, post, print, entries: [], cache: new Map(), live: {}, book: {}, actions: {}, chain: Promise.resolve(), analystBusy: null, replayCache: null });
    for (const [symbol, d] of Object.entries(store.prices())) { this.book[symbol] = makeSeries(d.bars); this.actions[symbol] = d.actions; }
    this.state = store.load() || { account: null, registry: {}, policy: { promoted: [], aRisk: [] }, settings: { analystOn: true, dailyCap: ANALYST.dailyCap, model: "opus" },
      jobs: { guards: {}, runs: {} }, watch: {}, events: { date: null, list: [] }, spend: {}, regime: null, checkedAt: null, error: null, pulseFailures: 0 };
  }
  log = (type, symbol, text, data = null) => { this.entries.push({ at: this.clock().toISOString(), type, symbol, text, data }); };
  save() { this.store.commit(this.state, this.entries); this.entries = []; }
  // One writer at a time (10.5): every change to orders or positions waits its turn.
  locked(work) { const run = this.chain.then(work); this.chain = run.catch(() => {}); return run; }
  get tier1() { return new Set([...SYMBOLS.filter(s => UNIVERSE[s].tier === 1), ...this.state.policy.promoted]); }
  get through() { return this.book.SPY?.dates.at(-1) || null; }
  get connected() { return Boolean(this.key) && this.state.settings.analystOn; }
  batch(symbols, work) { return inBatches(symbols, 4, work); }

  async tick() {
    const now = this.clock(), { date, minute } = eastern(now), s = this.state;
    try {
      this.key = await this.readKey();
      await this.refreshDaily(now);
      if (!this.through) return;
      if (!s.account) await this.locked(() => {
        s.account = openAccount(now.toISOString()); s.account.cursor = this.through; s.account.points = [[this.through, CAPITAL, CAPITAL]];
        this.log("system", null, `Paper account opened with $${CAPITAL.toLocaleString("en-US")}`); this.save();
      });
      await this.guards(now, date, minute);
      await this.advance(now);
      await this.dailyScan(now, date, minute);
      await this.pulse(now, date, minute);
      this.scheduleAnalyst(date, minute);
      s.error = null;
    } catch (error) {
      if (s.error !== error.message) this.log("health", null, error.message);
      s.error = error.message; this.print("Update deferred: " + error.message);
    }
    s.checkedAt = now.toISOString(); await this.locked(() => this.save());
  }

  async refreshDaily(now) {
    const cutoff = completedThrough(now), job = this.state.jobs;
    if (job.daily === cutoff && this.through) return;
    if (job.dailyTried && now - Date.parse(job.dailyTried) < 10 * 60_000) return;
    job.dailyTried = now.toISOString();
    this.print("Loading daily prices...");
    const failed = await this.batch(SYMBOLS, async symbol => {
      const data = await fetchDaily(symbol, cutoff, now, this.fetcher);
      this.store.savePrices(symbol, data); this.book[symbol] = makeSeries(data.bars); this.actions[symbol] = data.actions;
    });
    if (failed.some(([s]) => s === "SPY" || s === "QQQ") || failed.length > 15) throw new Error(`Market feed incomplete: ${failed.length} symbols missing (${failed[0][1]})`);
    job.daily = cutoff; job.missing = failed.map(([s]) => s); this.replayCache = null;
    if (failed.length) this.log("health", null, `No daily prices for ${job.missing.join(", ")}. They are not tradeable today.`);
  }
  async readRegime(now) {
    const out = {}, day = 86400;
    await this.batch([...CONTEXT, "SPY", "QQQ"], async symbol => {
      const q = await fetchQuote(symbol, now, symbol === "^VIX" ? 4 * day : symbol === "ES=F" ? 1800 : MONITOR.staleSeconds, this.fetcher);
      if (q) out[symbol] = q;
    });
    const inHours = regularHours(now);
    return this.state.regime = regimeOf({ vix: out["^VIX"]?.last ?? null, futures: out["ES=F"]?.change ?? null, spy: inHours ? out.SPY?.change ?? null : null, qqq: inHours ? out.QQQ?.change ?? null : null });
  }
  async guards(now, date, minute) {
    const account = this.state.account, done = this.state.jobs.guards;
    if (isWeekend(date)) return;
    for (const [from, until, label] of GUARDS) {
      if (minute < from || minute >= until || done[label] === date || (from === 5 && weekday(date) === 1)) continue;
      done[label] = date;
      if (!Object.keys(account.orders).length) continue;
      const regime = await this.readRegime(now);
      await this.locked(() => runGuard(account, regime, label, this.log));
    }
  }

  // Brings fills, exits, the ratchet and daily marks up to date, one session at a time.
  async advance(now) {
    const { account } = this.state, { date: today, minute } = eastern(now), spy = this.book.SPY;
    const dates = spy.dates.filter(d => d > account.cursor), open = !isWeekend(today) && minute >= 570 && today > this.through;
    if (open) dates.push(today);
    if (!dates.length) return;
    const last = this.lastAdvance || 0, active = new Set([...Object.keys(account.positions), ...Object.keys(account.orders)]);
    if (dates.length === 1 && open && (now - last < 80_000 || minute >= 962 && this.settledToday === today)) return;
    const minutes = {}, range = dates.length > 1 || dates[0] !== today ? "5d" : "1d";
    const failed = await this.batch([...new Set([...active, "SPY"])], async s => { minutes[s] = await fetchMinutes(s, range, now, this.fetcher); });
    if (failed.length) throw new Error("Price update incomplete: " + failed[0][1]);
    await this.locked(() => {
      for (const date of dates) {
        const complete = date <= this.through;
        for (const symbol of new Set([...Object.keys(account.positions), ...Object.keys(account.orders)])) {
          if (!minutes[symbol]) continue; // Placed after this fetch began; next pass picks it up.
          const action = this.actions[symbol]?.[date] || minutes[symbol].actions[date];
          if (action) applyAction(account, symbol, date, action, this.log);
          const placed = account.orders[symbol]?.placedAt ?? 0;
          for (const bar of this.barsFor(symbol, date, minutes[symbol].days[date], complete)) if (bar.start >= placed) stepBar(account, symbol, bar, this.log);
        }
        const spyBars = minutes.SPY.days[date] || [], opened = Date.parse(account.startedAt) / 1000;
        if (!account.bench) { const b = this.barsFor("SPY", date, spyBars, complete).find(x => x.start >= opened); if (b) { account.bench = CAPITAL / (b.o * (1 + COST)); account.benchDate = date; } }
        if (complete) {
          const at = spy.at.get(date);
          for (const [symbol, p] of Object.entries(account.positions)) { const s = this.book[symbol], k = s?.at.get(date); if (k !== undefined) p.last = s.c[k]; }
          if (account.bench && account.benchDate < date) {
            const act = this.actions.SPY?.[date]; if (act) account.bench = account.bench * act.split * (1 + act.dividend / spy.c[at]);
          }
          expireOrders(account, date, this.log);
          account.points.push([date, equityOf(account), account.bench ? account.bench * spy.c[at] : CAPITAL]); account.cursor = date;
        } else {
          if (spyBars.length) this.spyLast = spyBars.at(-1).c;
          if (minute >= 962) { expireOrders(account, date, this.log); this.settledToday = date; }
        }
      }
      this.lastAdvance = now.getTime(); this.save();
    });
  }
  barsFor(symbol, date, bars, complete) {
    if (bars?.length || !complete) return bars || [];
    const s = this.book[symbol], k = s?.at.get(date); // Minute data is gone after a few days; use the daily bar.
    if (k === undefined) return [];
    const start = Date.parse(date + "T14:30:00Z") / 1000;
    return [{ start, t: start + 23400, date, o: s.o[k], h: s.h[k], l: s.l[k], c: s.c[k] }];
  }

  async liveFor(symbols, now) {
    const out = {};
    if (regularHours(now)) await this.batch(symbols, async s => { const q = await fetchLive(s, now, this.cache, MONITOR.staleSeconds, this.fetcher); if (q) out[s] = q; });
    return out;
  }
  // The bridge: setup -> gates -> ticket -> recorded approval -> placement. Every outcome is logged.
  async propose(items, origin, sourceSha) {
    if (!items.length) return 0;
    const now = this.clock(), { date, minute } = eastern(now), inHours = regularHours(now);
    const live = await this.liveFor([...new Set(items.map(x => x.setup.symbol).filter(s => this.book[s]))], now);
    const regime = await this.readRegime(now);
    return this.locked(() => {
      const { account, registry, policy } = this.state; let placed = 0;
      const refuse = (setup, reason) => this.log("refused", setup.symbol, reason, { setup, origin });
      for (const setup of rankSetups(items.map(x => x.setup))) {
        const session = Object.values(live).some(Boolean);
        if (inHours && session && minute >= 950) { refuse(setup, "Too close to the end of the session"); continue; }
        if (inHours && !live[setup.symbol]) { refuse(setup, "No fresh quote"); continue; }
        if (!regime) { refuse(setup, "VIX or index data missing"); continue; }
        const a = analyze(this.book, setup.symbol, this.through), last = live[setup.symbol]?.last ?? a?.close;
        const ctx = { account, tier1: this.tier1, aRisk: new Set(policy.aRisk), analysis: a, last, now, regime, source: { origin, sha256: sourceSha } };
        const { ticket, reason } = buildTicket(setup, ctx);
        if (!ticket) { refuse(setup, reason); continue; }
        const hash = ticketHash(ticket);
        registry[hash] = { status: "approved", by: APPROVAL, at: now.toISOString(), symbol: setup.symbol };
        const result = placeTicket(account, ticket, hash, registry, ctx, inHours ? date : null);
        if (!result.placed) { refuse(setup, result.reasons.join("; ")); continue; }
        placed++;
        this.log("order", setup.symbol, `Buy ${ticket.quantity} at up to $${ticket.limit_price.toFixed(2)}, bottom $${setup.bottom.toFixed(2)}, target $${setup.target.toFixed(2)}, risk $${ticket.risk.max_loss_usd.toFixed(2)}${regime.riskOff ? ". RISK-OFF TAPE" : ""}`, { ticket, hash, origin });
      }
      this.save(); return placed;
    });
  }
  ruleSetups() {
    const items = [];
    for (const symbol of this.tier1) { const a = this.book[symbol] && analyze(this.book, symbol, this.through), { setup } = dailySetup(a); if (setup) items.push({ setup }); }
    return items;
  }
  async dailyScan(now, date, minute) {
    const { jobs } = this.state;
    if (jobs.scan === this.through || this.through < shiftDate(date, -5)) return;
    if (!isWeekend(date) && minute >= 945 && minute < 1020) return;
    if (regularHours(now) && !(await this.liveFor(["SPY"], now)).SPY) return; // Holiday: keep the scan for the next session.
    jobs.scan = this.through;
    if (this.connected) return; // The analyst proposes; the rules only screen.
    const items = this.ruleSetups(), placed = await this.propose(items, "RULES", sha(canonical(items)));
    this.log("system", null, `Fixed rules checked ${this.tier1.size} symbols: ${items.length} setups, ${placed} orders`);
  }

  async pulse(now, date, minute) {
    const s = this.state, slot = date + "-" + Math.floor(minute / 15);
    if (!regularHours(now) || minute < 600 || minute >= 946 || s.jobs.pulse === slot) return;
    s.jobs.pulse = slot;
    const symbols = [...this.tier1].filter(x => this.book[x]), live = await this.liveFor(symbols, now);
    if (!Object.keys(live).length) {
      const holiday = !(this.cache.get("SPY")?.date === date);
      if (++s.pulseFailures === 2) this.log("health", null, holiday ? "Two intraday checks in a row returned nothing" : "No current quotes. The market may be closed today.");
      return;
    }
    s.pulseFailures = 0; this.live = live; this.liveAt = now.toISOString();
    if (s.events.date !== date) s.events = { date, list: [] };
    const events = s.events.list, once = (key, e) => { if (!events.some(x => x.key === key)) { const x = { key, at: now.toISOString(), attempts: 0, done: false, ...e }; events.push(x); this.log("event", e.symbol, e.text); } };
    const regime = await this.readRegime(now), direct = [];
    for (const symbol of symbols) {
      const q = live[symbol], a = q && analyze(this.book, symbol, this.through);
      if (!a) continue;
      const change = q.last / a.close - 1;
      if (UNIVERSE[symbol].kind === "STK" && change >= MONITOR.moverPct && q.rvol >= MONITOR.moverRvol && minute <= 930 && events.filter(e => e.type === "mover").length < MONITOR.moverMax)
        once("mover-" + symbol, { type: "mover", symbol, text: `Up ${(change * 100).toFixed(1)}% on ${q.rvol.toFixed(1)}x volume` });
      const watch = s.watch[symbol];
      if (watch?.some(w => Math.abs(q.last / w.level - 1) <= 0.0025)) once("watch-" + symbol, { type: "watch", symbol, text: `Reached a watched level near $${q.last.toFixed(2)}` });
      const { setup } = breakoutSetup(a, q);
      if (setup) { once("breakout-" + symbol, { type: "breakout", symbol, text: `Testing the 20-day high at $${a.high20.toFixed(2)} on ${q.rvol.toFixed(1)}x volume` }); direct.push({ setup }); }
    }
    if (regime && (regime.vix >= 25 || Math.abs(regime.spy ?? 0) >= 0.015 || Math.abs(regime.qqq ?? 0) >= 0.015))
      once("market-" + ((regime.spy ?? 0) < 0 || regime.vix >= 25 ? "down" : "up"), { type: "market", symbol: "SPY", text: `Market move: SPY ${((regime.spy ?? 0) * 100).toFixed(1)}%, VIX ${regime.vix.toFixed(1)}` });
    if (!this.connected) await this.propose(direct, "RULES", sha(canonical(direct)));
    this.save();
  }

  scheduleAnalyst(date, minute) {
    const { jobs, events } = this.state;
    if (!this.connected || this.analystBusy || isHoliday(date)) return; // No paid reports when the market is closed.
    for (const [kind, r] of Object.entries(ANALYST.runs)) {
      if (r.at === undefined || minute < r.at || minute >= r.until || jobs.runs[kind] === date) continue;
      if (isWeekend(date) || (kind === "midday" && !Object.keys(this.live).length) || (kind === "close" && this.through !== date)) continue;
      jobs.runs[kind] = date; this.runAnalyst(kind); return;
    }
    if (events.date !== date || !regularHours(this.clock()) || minute < 600 || minute >= 940) return;
    if (events.list.filter(e => e.attempts).length >= ANALYST.eventsPerDay) return;
    const fresh = this.clock().getTime() - ANALYST.cooldownMinutes * 60_000;
    const event = events.list.filter(e => !e.done && e.attempts < ANALYST.attempts && Date.parse(e.at) > fresh).sort((a, b) => (a.type === "market") - (b.type === "market") || a.attempts - b.attempts)[0];
    if (event) { event.attempts++; this.runAnalyst("event", event); }
  }
  // "Run now" uses the report that suits the time of day.
  manualKind() { const { date, minute } = eastern(this.clock()); return isWeekend(date) || minute >= 960 ? "close" : minute < 570 ? "morning" : "midday"; }
  spentToday() { return this.state.spend[eastern(this.clock()).date] || 0; }
  // Runs beside the price updates so a slow report never delays a bottom.
  runAnalyst(kind, event = null) {
    const { settings } = this.state, title = ANALYST.runs[kind].title;
    if (this.analystBusy) return { started: false, reason: "The analyst is already working" };
    if (!this.key) return { started: false, reason: "Claude is not connected" };
    if (!this.through || !this.state.account) return { started: false, reason: "Prices are still loading" };
    if (this.spentToday() + ANALYST.reserve > settings.dailyCap) {
      const reason = `${title} skipped: today's analyst spending limit of $${settings.dailyCap.toFixed(2)} is nearly used`;
      if (this.capNotice !== reason + eastern(this.clock()).date) { this.capNotice = reason + eastern(this.clock()).date; this.log("health", null, reason); }
      return { started: false, reason };
    }
    this.analystBusy = title;
    this.analystRun = this.analyse(kind, event).catch(error => { this.analystError = error.message; this.log("health", null, `${title} failed: ${error.message}. No trades were proposed.`); })
      .finally(() => { this.analystBusy = null; return this.locked(() => this.save()); });
    return { started: true };
  }
  async analyse(kind, event) {
    const now = this.clock(), run = ANALYST.runs[kind], { settings, account } = this.state;
    const symbols = event ? [event.symbol, "SPY", "QQQ"] : [...this.tier1].filter(s => this.book[s]);
    const live = await this.liveFor([...new Set(symbols)], now), regime = await this.readRegime(now);
    const screen = SYMBOLS.map(s => ({ a: this.book[s] && analyze(this.book, s, this.through), live: live[s], tier: this.tier1.has(s) ? 1 : 2 })).filter(x => x.a);
    const history = this.store.journal(200).filter(e => ["order", "refused", "exit", "fill"].includes(e.type)).slice(0, 30).map(e => `${e.at.slice(0, 16)}Z ${e.symbol} ${e.type}: ${e.text}`);
    const packet = buildPacket(kind, { screen, account, equity: equityOf(account), regime, event, history, candidates: kind === "event" ? [] : this.ruleSetups().map(x => x.setup),
      lastBrief: this.store.briefs(5).find(b => b.kind !== "event"), through: this.through, nowText: now.toLocaleString("en-US", { timeZone: "America/New_York", dateStyle: "full", timeStyle: "short" }) + " ET" });
    const model = kind === "event" ? "sonnet" : settings.model;
    const { text, sources, cost } = await askAnalyst({ key: this.key, kind, packet, model, post: this.post, limit: settings.dailyCap - this.spentToday(), onCost: usd => { const d = eastern(this.clock()).date; this.state.spend[d] = (this.state.spend[d] || 0) + usd; } });
    this.analystError = null;
    const parsed = parseReport(text), items = [], watch = {};
    if (parsed.error) this.log("health", null, `${run.title}: ${parsed.error.toLowerCase()}, so no trades were proposed`);
    const after = this.clock(), check = await this.liveFor([...new Set(parsed.rows.map(r => r.s).filter(s => this.book[s]))], after);
    for (const row of parsed.rows) {
      const a = row.s && this.book[row.s] ? analyze(this.book, row.s, this.through) : null, { setup, watch: w, reason } = toSetup(row, a, check[row.s]);
      if (w) (watch[row.s] ??= []).push({ level: row.e, type: row.g });
      else if (reason) this.log("refused", row.s || null, reason, { origin: "ANALYST" });
      else if (!run.tickets) (watch[row.s] ??= []).push({ level: row.e, type: row.g });
      else if (event && row.s !== event.symbol) this.log("refused", row.s, "Not the symbol under review", { origin: "ANALYST" });
      else items.push({ setup });
    }
    await this.locked(() => {
      if (event) event.done = true; else this.state.watch = watch;
      this.store.saveBrief(after.toISOString(), kind, text, { title: run.title, sources, cost, model: ANALYST.models[model].id, symbol: event?.symbol, sha256: sha(text) });
      if (kind === "morning") for (const c of parsed.cancels) if (account.orders[c.symbol]?.hash === c.id) { delete account.orders[c.symbol]; this.log("cancel", c.symbol, "Analyst: " + c.reason.slice(0, 200)); }
      this.save();
    });
    const placed = await this.propose(items, "ANALYST", sha(text));
    this.log("system", null, `${run.title}${event ? " on " + event.symbol : ""}: ${items.length} trade${items.length === 1 ? "" : "s"} proposed, ${placed} accepted. Cost $${cost.toFixed(2)}`);
  }

  setPolicy({ action, symbol }) {
    const { policy, account } = this.state, u = UNIVERSE[symbol];
    if (!u) throw new Error("Unknown symbol");
    if (action === "promote") { if (u.tier !== 2 || !promotionReview(this.book, symbol, this.through).pass) throw new Error("Promotion gates are not met"); if (!policy.promoted.includes(symbol)) policy.promoted.push(symbol); }
    else if (action === "demote") { if (account.positions[symbol] || account.orders[symbol]) throw new Error("Close the position first"); policy.promoted = policy.promoted.filter(s => s !== symbol); policy.aRisk = policy.aRisk.filter(s => s !== symbol); }
    else if (action === "allow-risk") { if (!this.tier1.has(symbol) || !aRiskReview(this.book, symbol, this.through).pass) throw new Error("Full-risk gates are not met"); if (!policy.aRisk.includes(symbol)) policy.aRisk.push(symbol); }
    else if (action === "revoke-risk") policy.aRisk = policy.aRisk.filter(s => s !== symbol);
    else throw new Error("Unknown action");
    this.log("policy", symbol, { promote: "Moved to Tier 1", demote: "Returned to Tier 2", "allow-risk": "Approved for full 1% risk on B and high-volatility setups", "revoke-risk": "Full-risk approval removed" }[action]);
    this.replayCache = null; this.save();
  }
  setSettings({ analystOn, dailyCap, model }) {
    const { settings } = this.state;
    if (analystOn !== undefined) settings.analystOn = Boolean(analystOn);
    if (dailyCap !== undefined) { if (!(Number(dailyCap) >= 1 && Number(dailyCap) <= 50)) throw new Error("Enter a daily limit from $1 to $50"); settings.dailyCap = Number(dailyCap); }
    if (model !== undefined) { if (!ANALYST.models[model]) throw new Error("Unknown model"); settings.model = model; }
    this.log("policy", null, `Analyst settings: ${settings.analystOn ? "on" : "off"}, ${settings.model}, $${settings.dailyCap.toFixed(2)} a day`); this.save();
  }
  replay() {
    if (!this.through) return null;
    return this.replayCache ??= replay(this.book, this.actions, CAPITAL);
  }
  dashboard() {
    const s = this.state, now = this.clock(), { account } = s, through = this.through;
    const base = { ready: Boolean(account && through), checkedAt: s.checkedAt, error: s.error, regime: s.regime, regularHours: regularHours(now), capital: CAPITAL };
    if (!base.ready) return base;
    const equity = equityOf(account), points = account.points.slice(), today = eastern(now).date;
    if (account.bench && this.spyLast && today > through) points.push([today, equity, account.bench * this.spyLast]);
    const screen = SYMBOLS.map(symbol => {
      const u = UNIVERSE[symbol], a = this.book[symbol] && analyze(this.book, symbol, through), tier = this.tier1.has(symbol) ? 1 : 2, q = this.live[symbol];
      if (!a) return { symbol, tier, cluster: u.cluster, missing: true };
      const found = dailySetup(a), minimum = 0.5 * a.atr + Math.max(0.05, 0.025 * a.atr);
      return { symbol, tier, cluster: u.cluster, kind: u.kind, last: q?.last ?? a.close, change: q ? q.last / a.close - 1 : a.day, trend: a.trend, momentum: a.momentum, volume: a.volume, liquidity: a.liquidity, score: a.score, atrPct: a.atr / a.close,
        fits: a.close <= equity * RISK.notional && minimum <= equity * RISK.standard, note: found.setup ? `Grade ${found.setup.grade} ${ { L: "pullback", R: "reclaim" }[found.setup.type] }` : found.reason,
        promoted: s.policy.promoted.includes(symbol), aRisk: s.policy.aRisk.includes(symbol),
        promotion: tier === 2 ? (({ pass, reasons }) => ({ pass, reasons }))(promotionReview(this.book, symbol, through)) : null, aRiskOk: tier === 1 && u.kind === "STK" ? aRiskReview(this.book, symbol, through).pass : false };
    });
    const journal = this.store.journal(), origin = Object.fromEntries(journal.filter(e => e.type === "order").map(e => [e.data.hash, e.data.origin]));
    return { ...base, through, equity, cash: account.cash, costs: account.costs, income: account.income, startingCapital: account.startingCapital, points, stats: summarize(points, account.closed),
      positions: Object.entries(account.positions).map(([symbol, p]) => ({ symbol, ...p, value: p.qty * p.last, pnl: p.qty * (p.last - p.avg) + p.dividends, r: (p.last - p.avg) / p.oneR, origin: origin[p.hash] })),
      orders: Object.entries(account.orders).map(([symbol, o]) => ({ symbol, hash: o.hash, ...o.ticket, origin: origin[o.hash] })), closed: account.closed.slice(-200).reverse().map(t => ({ ...t, origin: origin[t.hash] })),
      journal, screen, events: s.events.date === today ? s.events.list : [], missing: s.jobs.missing || [],
      analyst: { connected: Boolean(this.key), ...s.settings, busy: this.analystBusy, error: this.analystError || null, spentToday: this.spentToday(), spent30: Object.entries(s.spend).filter(([d]) => d > shiftDate(today, -30)).reduce((x, [, v]) => x + v, 0), briefs: this.store.briefs(15) } };
  }
}
