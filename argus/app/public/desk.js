import { escapeHtml as esc, gain, icon, money, number, percent, pp, showDate, timeET, tone } from "./format.js";
import { mountChart, performancePanel, sparkline } from "./chart.js";

const routes = {
  overview: ["Overview", "PanelsTopLeft", "Portfolio overview"], positions: ["Positions", "Layers3", "Positions and orders"],
  analyst: ["Analyst", "BookOpen", "Claude analyst"], universe: ["Universe", "ListOrdered", "Tradeable universe"],
  log: ["Decision log", "History", "Decision log"], rules: ["Rules and replay", "SlidersHorizontal", "Rules and replay"],
};
const app = document.getElementById("desk");
const state = { data: null, replay: undefined, range: "All", tier: 1, filter: "All", brief: null, notice: "", menu: false };
let dispose = () => {};
const route = () => Object.hasOwn(routes, location.hash.slice(1)) ? location.hash.slice(1) : "overview";
const colors = ["#3d6ea5", "#c08a45", "#5d8e6b", "#8a6a9e", "#a4574e"];
const source = o => ({ ANALYST: "Analyst", RULES: "Rules" })[o] || "";
const r2 = n => `<span class="${tone(n)}">${n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(n).toFixed(2)}R</span>`;
const empty = (glyph, title, text) => `<div class="empty-state">${icon(glyph, 24)}<h3>${title}</h3><p>${text}</p></div>`;
const card = (title, sub, body, extra = "") => `<section class="card ledger"><header class="panel-head"><div><h2>${title}</h2>${sub ? `<p>${sub}</p>` : ""}</div>${extra}</header>${body}</section>`;
const table = (heads, rows) => `<div class="table-scroll"><table><thead><tr>${heads.map(h => h[0] === "<" ? `<th class="align-left">${h.slice(1)}</th>` : `<th>${h}</th>`).join("")}</tr></thead><tbody>${rows.map(r => `<tr>${r.map((c, i) => `<td class="${heads[i][0] === "<" ? "align-left" : ""}">${c}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
const sym = s => `<span class="ticker-name">${esc(s)}</span>`;

function metrics(d) {
  const s = d.stats, spread = s.ret - s.spy;
  const m = (label, glyph, value, note, cls = "") => `<article class="metric ${cls}"><div class="metric-label">${label}${icon(glyph, 17)}</div><strong class="metric-value">${value}</strong><div class="metric-note">${note}</div></article>`;
  return `<div class="metrics">${m("Portfolio value", "WalletCards", money(d.equity, 2), `<span>${gain(d.equity - d.startingCapital, 2)} P&amp;L</span>${sparkline(d.points)}`, "featured")}
    ${m("Argus return", "ChartNoAxesCombined", percent(s.ret, 2), "Since account opening")}
    ${m("S&amp;P 500 return", "Landmark", percent(s.spy, 2), `SPY total return · <span class="${tone(spread)}">${pp(spread)}</span>`)}
    ${m("Average trade", "Scale", s.averageR === null ? "–" : r2(s.averageR), s.trades ? `${s.trades} closed · ${percent(s.winRate, 0, false)} profitable` : "No closed trades yet")}</div>`;
}
function allocation(d) {
  const parts = d.positions.map((p, i) => ({ name: p.symbol, w: p.value / d.equity, c: colors[i % 5] })).concat({ name: "Cash", w: d.cash / d.equity, c: "#c3c9d2" });
  let at = 0; const stops = parts.map(p => { const a = at; at += p.w * 100; return `${p.c} ${a}% ${at}%`; }), invested = 1 - d.cash / d.equity;
  return `<section class="card allocation"><header class="panel-head"><div><h2>Allocation</h2><p>Portfolio weights</p></div>${icon("ChartPie", 21)}</header>
    <div class="donut-wrap"><div class="donut" style="background:conic-gradient(${stops.join(",")})" role="img" aria-label="${percent(invested, 1, false)} invested"><div><b>${percent(invested, 0, false)}</b><small>Invested</small></div></div></div>
    <ul class="allocation-list">${parts.map(p => `<li><span><i style="background:${p.c}"></i>${esc(p.name)}</span><strong>${percent(p.w, 1, false)}</strong></li>`).join("")}</ul></section>`;
}
function positions(d) {
  return card("Open positions", d.regularHours ? "Marked to the latest one-minute price" : "Marked to the last session", d.positions.length ? table(["<Symbol", "Shares", "Cost", "Last", "Bottom", "Target", "Value", "P&amp;L", "R", "<Source"],
    d.positions.map(p => [sym(p.symbol), p.qty, money(p.avg, 2), money(p.last, 2), money(p.bottom, 2) + (p.bottom > p.initialBottom ? " ↑" : ""), money(p.target, 2), money(p.value, 2), `<span class="${tone(p.pnl)}">${gain(p.pnl, 2)}</span>`, r2(p.r), source(p.origin)]))
    : empty("WalletCards", "No open positions", "Argus holds cash until a setup passes every rule."), `<span class="count">${d.positions.length} of 5</span>`);
}
function orders(d) {
  return card("Working buy orders", "Day orders. Each carries its bottom and target.", d.orders.length ? table(["<Symbol", "<Entry", "Shares", "Trigger", "Limit", "Bottom", "Target", "Reward:risk", "Max loss", "<Grade", "<Source"],
    d.orders.map(o => [sym(o.symbol), o.entry_gate.split("_")[0].replace("passive", "pullback").replace(/^./, c => c.toUpperCase()), o.quantity, money(o.trigger_price, 2), money(o.limit_price, 2), money(o.bracket.stop_price, 2), money(o.bracket.target_price, 2), number(o.risk.reward_risk, 1), money(o.risk.max_loss_usd, 2), o.setup_grade + (o.risk_off.warned ? " · risk-off" : ""), source(o.origin)]))
    : empty("Clock3", "No working orders", "Orders appear here once a proposal passes the checks."));
}
const labels = { order: "Order", refused: "No trade", fill: "Bought", exit: "Sold", ratchet: "Bottom raised", target: "Target raised", expire: "Expired", cancel: "Cancelled", event: "Event", health: "Health", system: "System", policy: "Policy", action: "Corporate action" };
const groups = { All: null, Trades: ["order", "fill", "exit", "ratchet", "target", "expire", "cancel", "action"], "No trade": ["refused"], System: ["health", "system", "policy", "event"] };
function log(d, limit) {
  const rows = d.journal.filter(e => limit ? !["refused", "event"].includes(e.type) : !groups[state.filter] || groups[state.filter].includes(e.type)).slice(0, limit || 250);
  const filter = limit ? '<a href="#log" class="text-link">View log</a>' : `<div class="side-filters">${Object.keys(groups).map(g => `<button data-filter="${g}" aria-pressed="${g === state.filter}">${g}</button>`).join("")}</div>`;
  return card(limit ? "Recent activity" : "Every decision", limit ? "" : "Includes each refused trade and its reason", rows.length ? table(["<Time", "<Type", "<Symbol", "<Detail"], rows.map(e => [timeET(e.at), `<span class="signal ${["fill", "order"].includes(e.type) ? "chosen" : ""}">${labels[e.type] || esc(e.type)}</span>`, e.symbol ? sym(e.symbol) : "", `<span class="wrap">${esc(e.text)}</span>`])) : empty("History", "Nothing recorded yet", "Decisions appear here as they are made."), filter);
}
function closed(d) {
  const by = name => { const t = d.closed.filter(x => source(x.origin) === name); return t.length ? `${name}: ${t.length} trades, average ${(t.reduce((s, x) => s + x.r, 0) / t.length).toFixed(2)}R` : ""; };
  const off = d.closed.filter(t => t.riskOff), note = [by("Analyst"), by("Rules"), off.length && `Entered in risk-off markets: ${off.length}, average ${(off.reduce((s, x) => s + x.r, 0) / off.length).toFixed(2)}R`].filter(Boolean).join(" · ");
  return card("Closed trades", note, d.closed.length ? table(["<Closed", "<Symbol", "Shares", "Entry", "Exit", "P&amp;L", "R", "<Exit reason", "<Source"], d.closed.map(t => [showDate(t.closedOn), sym(t.symbol), t.qty, money(t.entry, 2), money(t.exit, 2), `<span class="${tone(t.pnl)}">${gain(t.pnl, 2)}</span>`, r2(t.r), t.reason, source(t.origin)])) : empty("ArrowLeftRight", "No closed trades", "Results are measured in R, the amount risked at entry."));
}
// Reports come from a model that reads the web, so all text is escaped before light formatting.
function markdown(text) {
  const inline = t => esc(t).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>").replace(/\[([^\]]+)\]\((https:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noreferrer">$1</a>');
  const out = []; let rows = [], code = null;
  const flush = () => { if (rows.length) { const body = rows.filter(r => !/^\|[\s:|-]+\|$/.test(r)).map(r => r.split("|").slice(1, -1).map(c => inline(c.trim()))); out.push(`<div class="table-scroll"><table><thead><tr>${body[0].map(c => `<th class="align-left">${c}</th>`).join("")}</tr></thead><tbody>${body.slice(1).map(r => `<tr>${r.map(c => `<td class="align-left"><span class="wrap">${c}</span></td>`).join("")}</tr>`).join("")}</tbody></table></div>`); rows = []; } };
  for (const line of text.split("\n")) {
    if (line.startsWith("```")) { flush(); if (code === null) code = []; else { out.push(`<pre>${esc(code.join("\n"))}</pre>`); code = null; } continue; }
    if (code) { code.push(line); continue; }
    if (/^\s*\|.*\|\s*$/.test(line)) { rows.push(line.trim()); continue; }
    flush(); const h = /^#{1,4}\s+(.*)/.exec(line), li = /^\s*(?:[-*]|\d+\.)\s+(.*)/.exec(line);
    if (h) out.push(`<h3>${inline(h[1])}</h3>`); else if (li) out.push(`<p class="li">${inline(li[1])}</p>`); else if (line.trim()) out.push(`<p>${inline(line)}</p>`);
  }
  flush(); return out.join("");
}
function analyst(d) {
  const a = d.analyst, brief = a.briefs.find(b => b.id === state.brief) || a.briefs[0];
  const status = !a.connected ? "Not connected. Fixed rules are proposing trades." : !a.analystOn ? "Turned off. Fixed rules are proposing trades." : a.busy ? a.busy + " in progress" : "Connected. Claude is proposing trades.";
  return `${a.connected ? "" : `<div class="pending">${icon("Info", 18)}<span><b>Connect Claude to turn on the analyst.</b> Double-click <b>Connect Claude Analyst</b> in the Argus folder and paste your Claude API key there.</span></div>`}
    ${card("Analyst settings", status, `<form class="settings" id="settings"><label><span>Analyst</span><select name="analystOn"><option value="1" ${a.analystOn ? "selected" : ""}>On</option><option value="" ${a.analystOn ? "" : "selected"}>Off</option></select></label>
      <label><span>Model for scheduled reports</span><select name="model"><option value="opus" ${a.model === "opus" ? "selected" : ""}>Claude Opus 5.6</option><option value="sonnet" ${a.model === "sonnet" ? "selected" : ""}>Claude Sonnet 5.6 (half the price)</option></select></label>
      <label><span>Daily spending limit (USD)</span><input name="dailyCap" type="number" min="1" max="50" step="0.5" value="${a.dailyCap}"></label><button class="sync">Save settings</button></form>
      <div class="table-foot foot"><span>Estimated spend: <strong>${money(a.spentToday, 2)}</strong> today, <strong>${money(a.spent30, 2)}</strong> in 30 days</span><span>Runs at 1:00 AM, 8:45 AM, 1:30 PM and 5:05 PM ET, plus up to 6 intraday events</span></div>`,
      `<button class="sync" data-run ${a.connected && a.analystOn && !a.busy ? "" : "disabled"}>${icon("RefreshCw", 15)}<span>${a.busy ? "Working" : "Run now"}</span></button>`)}
    ${a.error ? `<div class="alert">${icon("CircleAlert", 17)}<span>${esc(a.error)}</span></div>` : ""}
    ${brief ? `<section class="card ledger"><header class="panel-head"><div><h2>${esc(brief.data.title)}${brief.data.symbol ? " · " + esc(brief.data.symbol) : ""}</h2><p>${timeET(brief.at)} · ${esc(brief.data.model)} · ${money(brief.data.cost, 2)}</p></div>
      <label class="search"><select id="brief" aria-label="Choose a report">${a.briefs.map(b => `<option value="${b.id}" ${b === brief ? "selected" : ""}>${esc(b.data.title)}${b.data.symbol ? " " + esc(b.data.symbol) : ""}, ${timeET(b.at)}</option>`).join("")}</select></label></header>
      <div class="report">${markdown(brief.text)}${brief.data.sources.length ? `<h3>Sources</h3>${brief.data.sources.map(s => `<p class="li"><a href="${esc(s.url)}" target="_blank" rel="noreferrer">${esc(s.title)}</a></p>`).join("")}` : ""}</div></section>` : card("Reports", "", empty("BookOpen", "No reports yet", "Each report appears here with its sources and cost."))}`;
}
function universe(d) {
  const rows = d.screen.filter(x => x.tier === state.tier).sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
  const action = x => state.tier === 2 ? (x.promotion?.pass ? `<button class="text-link" data-policy="promote" data-symbol="${x.symbol}">Move to Tier 1</button>` : `<span class="wrap muted">${esc(x.promotion?.reasons.slice(0, 2).join("; ") || "")}</span>`)
    : [x.promoted && `<button class="text-link" data-policy="demote" data-symbol="${x.symbol}">Return to Tier 2</button>`, x.aRisk ? `<button class="text-link" data-policy="revoke-risk" data-symbol="${x.symbol}">Remove full risk</button>` : x.aRiskOk && `<button class="text-link" data-policy="allow-risk" data-symbol="${x.symbol}">Allow full risk</button>`].filter(Boolean).join(" ");
  return card(state.tier === 1 ? "Tier 1: tradeable" : "Tier 2: watch only", `Scores use the ${showDate(d.through)} close. ${state.tier === 1 ? "Full risk lets grade B and high-volatility setups use 1% instead of 0.5%." : "A symbol can move up once it passes every measurable gate. Check catalysts and earnings yourself first."}`,
    table(["<Symbol", "Last", "Change", "Trend", "Momentum", "Volume", "Liquidity", "Score", "ATR", "<Fits account", "<Rule check", "<Action"], rows.map(x => x.missing ? [sym(x.symbol), ...Array(9).fill("–"), "No price data", ""] :
      [sym(x.symbol) + `<small class="muted">${esc(x.cluster)}</small>`, money(x.last, 2), `<span class="${tone(x.change)}">${percent(x.change, 1)}</span>`, x.trend, x.momentum, x.volume, x.liquidity, `<b>${x.score.toFixed(0)}</b>`, percent(x.atrPct, 1, false), x.fits ? "Yes" : "No", `<span class="wrap">${esc(x.note)}</span>`, action(x)])),
    `<div class="side-filters">${[1, 2].map(t => `<button data-tier="${t}" aria-pressed="${t === state.tier}">Tier ${t}</button>`).join("")}</div>`);
}
function rules() {
  const cards = [["ShieldCheck", "Risk per trade", "1% of equity", "Grade A+ risks 2%. Grade B or high volatility halves the amount. Whole shares only, and no position above 60% of equity."],
    ["Target", "Trade shape", "3:1 or better", "The bottom sits at least half an ATR below entry. Breakouts more than 0.5% past the trigger are not chased."],
    ["Layers3", "Portfolio limits", "5 positions", "No more than 3 in AI and semiconductors, and one in any other cluster. No margin, shorts, options or leveraged funds."]];
  const x = state.replay;
  return `<div class="rules">${cards.map(([g, l, v, c]) => `<article class="card rule"><i class="rule-icon">${icon(g, 22)}</i><small>${l}</small><h2>${v}</h2><p>${c}</p></article>`).join("")}</div>
    ${card("Fixed-rules replay", "Daily prices, pullback and reclaim setups only", x === undefined ? empty("Clock3", "Calculating", "This takes a few seconds.") : !x ? empty("ChartSpline", "Not available yet", "The replay needs a loaded price history.") :
      table(["<", "Total return", "Maximum drawdown", "Closed trades", "Profitable", "Average trade"], [["<b>Argus fixed rules</b>", percent(x.ret, 1), percent(x.drawdown, 1), x.trades, x.winRate === null ? "–" : percent(x.winRate, 0, false), x.averageR === null ? "–" : r2(x.averageR)], ["<b>SPY</b>", percent(x.spy, 1), percent(x.spyDrawdown, 1), "–", "–", "–"]])
      + `<p class="research-note">${showDate(x.points[0][0])} to ${showDate(x.points.at(-1)[0])}. Read this with caution: today's Tier 1 list was chosen knowing which companies did well, which flatters any replay. It leaves out intraday breakouts, order guards and the Claude analyst, which cannot be tested fairly on dates it may already know about.</p>`)}
    ${card("How a trade happens", "", `<div class="method"><p>Claude, or the fixed rules when Claude is not connected, proposes an entry, bottom and target. Code then checks the universe, structure, reward to risk, size, cash and portfolio limits. A proposal that fails any check is refused and logged with the reason. One that passes is approved automatically and placed as a simulated day order.</p>
      <p>Fills use one-minute prices with 0.05% cost per side. If a bar touches both the bottom and the target, Argus assumes the bottom came first. At +1R the bottom moves to breakeven, at +2R it locks in +1R, and above that it trails 1R behind in quarter-R steps. It never moves down.</p>
      <p>Unfilled buys are cancelled before the open in a risk-off market: S&amp;P futures down 1.5% or more, or VIX at 25 or higher. The exception is a buy placed with a risk-off warning, kept while futures stay above −1.0% and VIX is no more than 3 points higher.</p></div>`)}`;
}
function draw() {
  dispose(); dispose = () => {}; const d = state.data, active = route();
  if (!d) return;
  if (!d.ready) { app.innerHTML = `<div class="boot"><h1>Loading prices</h1><p>${d.error ? esc(d.error) + " Argus will try again shortly." : "Argus is collecting five years of daily prices. This can take a minute or two the first time."}</p></div>`; return; }
  const gauge = d.regime ? `${d.regime.riskOff ? "Risk-off" : "Normal"} · VIX ${d.regime.vix.toFixed(1)}` : "Market gauge pending", late = d.error || Date.now() - Date.parse(d.checkedAt) > 5 * 60_000;
  let body = "";
  if (active === "overview") body = metrics(d) + `<div class="visual-grid">${performancePanel(state.range)}${allocation(d)}</div>` + positions(d) + log(d, 6);
  if (active === "positions") body = positions(d) + orders(d) + closed(d);
  if (active === "analyst") body = analyst(d);
  if (active === "universe") body = universe(d);
  if (active === "log") body = log(d);
  if (active === "rules") body = rules();
  app.innerHTML = `<a class="skip" href="#main-content">Skip to content</a><div class="workspace"><aside class="rail ${state.menu ? "open" : ""}" id="navigation"><a class="brand" href="#overview" aria-label="Argus overview"><span class="brand-mark" aria-hidden="true"><i></i><i></i><i></i></span><span>Argus</span></a>
      <div class="rail-body"><div class="nav-label">Workspace</div><nav aria-label="Main navigation">${Object.entries(routes).map(([id, [name, glyph]]) => `<a href="#${id}" aria-label="${name}" title="${name}" ${id === active ? 'aria-current="page"' : ""}>${icon(glyph, 19)}<span>${name}</span></a>`).join("")}</nav></div>
      <div class="rail-bottom"><div class="rail-account"><span class="avatar">${icon("BriefcaseBusiness", 18)}</span><span><b>Paper portfolio</b><small>Simulated USD</small></span></div></div></aside>
    ${state.menu ? '<button class="scrim" aria-label="Close navigation" data-menu></button>' : ""}
    <div class="main-column"><header class="topbar"><div class="crumb"><button class="menu-button" aria-label="Toggle navigation" aria-controls="navigation" aria-expanded="${state.menu}" data-menu>${icon(state.menu ? "X" : "Menu", 21)}</button><a href="#overview" class="mobile-brand">Argus</a><strong>${routes[active][0]}</strong></div>
      <div class="top-actions"><span class="feed-state ${d.regime?.riskOff || late ? "delayed" : ""}"><i></i>${late ? "Prices delayed" : gauge}</span></div></header>
      <main class="content" id="main-content" tabindex="-1"><div class="heading"><div><h1>${routes[active][2]}</h1><p>${d.regularHours ? "Market hours" : "Market closed"} <span class="sep">·</span> Last check ${timeET(d.checkedAt)}</p></div></div>
      ${d.error ? `<div class="alert" role="status">${icon("CircleAlert", 17)}<span>${esc(d.error)}</span></div>` : ""}${state.notice ? `<div class="notice" role="status">${esc(state.notice)}<button aria-label="Dismiss" data-dismiss>${icon("X", 14)}</button></div>` : ""}
      ${body}<footer class="page-foot"><span><i></i>Simulated trading only. Not investment advice.</span><span>Daily prices through ${showDate(d.through)}</span></footer></main></div></div>`;
  if (active === "overview") dispose = mountChart(document.getElementById("plot"), d.points, state.range);
  if (active === "rules" && state.replay === undefined && !state.loading) { state.loading = true; fetch("/api/replay").then(r => r.json()).then(x => { state.replay = x; }).catch(() => { state.replay = null; }).finally(() => { state.loading = false; if (route() === "rules") draw(); }); }
}
async function load(redraw = true) {
  try { const r = await fetch("/api/dashboard", { cache: "no-store" }); if (!r.ok) throw new Error("HTTP " + r.status); state.data = await r.json(); if (redraw) draw(); }
  catch { if (!state.data) app.innerHTML = `<div class="boot"><h1>Argus is not running</h1><p>Open Start Argus and reload this page.</p></div>`; }
}
async function post(path, body) {
  const r = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }), x = await r.json();
  state.notice = r.ok ? ({ "/api/analyst": "The analyst has started. A report usually takes a few minutes.", "/api/settings": "Settings saved.", "/api/policy": "Universe updated." })[path] : x.error || x.reason; state.replay = undefined; await load();
}
app.addEventListener("click", e => {
  const el = e.target.closest("button,a"); if (!el) return; const x = el.dataset;
  if (x.range) { state.range = x.range; draw(); } else if (x.filter) { state.filter = x.filter; draw(); } else if (x.tier) { state.tier = Number(x.tier); draw(); }
  else if ("run" in x) void post("/api/analyst", {}); else if (x.policy) void post("/api/policy", { action: x.policy, symbol: x.symbol });
  else if ("menu" in x) { state.menu = !state.menu; draw(); } else if ("dismiss" in x) { state.notice = ""; draw(); }
  else if (el.classList.contains("skip")) { e.preventDefault(); document.getElementById("main-content").focus(); }
});
app.addEventListener("change", e => { if (e.target.id === "brief") { state.brief = Number(e.target.value); draw(); } });
app.addEventListener("submit", e => { e.preventDefault(); const f = new FormData(e.target); void post("/api/settings", { analystOn: Boolean(f.get("analystOn")), model: f.get("model"), dailyCap: Number(f.get("dailyCap")) }); });
window.addEventListener("hashchange", () => { state.menu = false; state.notice = ""; draw(); window.scrollTo(0, 0); });
setInterval(() => { if (!document.hidden) void load(!document.querySelector("input:focus,select:focus") && !["log", "rules"].includes(route())); }, 20_000);
document.addEventListener("visibilitychange", () => { if (!document.hidden) void load(); });
void load();
