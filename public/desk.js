import { icon, escapeHtml, money, number, percent, gain, showDate, timeET } from "./format.js";
import { mountChart, performancePanel } from "./chart.js";
import { activityPanel, allocation, holdingsPanel, metrics, pending, riskPanel, strategyPanel } from "./panels.js";

import { eastern, regularHours } from "./session-time.js";

const routes = {
  overview: ["Overview", "PanelsTopLeft", "Portfolio overview"],
  holdings: ["Holdings", "Layers3", "Holdings"],
  activity: ["Trade activity", "ArrowLeftRight", "Trade activity"],
  strategy: ["Strategy lab", "SlidersHorizontal", "Strategy lab"],
};
const app = document.getElementById("desk");
const state = { data: null, mode: "", range: "All", side: "All", term: "", page: 0, busy: false, notice: "", menu: false };
let dispose = () => {};
const route = () => Object.hasOwn(routes, location.hash.slice(1)) ? location.hash.slice(1) : "overview";
function stored(key, value) {
  try {
    if (value === undefined) return localStorage.getItem("ledgerline." + key);
    localStorage.setItem("ledgerline." + key, value);
  } catch { return null; }
}
function logo() {
  return `<span class="brand-mark" aria-hidden="true"><i></i><i></i><i></i></span><span>Ledgerline</span>`;
}
function rail(active) {
  return `<aside class="rail ${state.menu ? "open" : ""}" id="navigation"><a class="brand" href="#overview" aria-label="Ledgerline overview">${logo()}</a>
    <div class="rail-body"><div class="nav-label">Workspace</div><nav aria-label="Main navigation">${Object.entries(routes).map(([id, [name, glyph]]) => `<a href="#${id}" aria-label="${name}" title="${name}" ${id === active ? 'aria-current="page"' : ""}>${icon(glyph, 19)}<span>${name}</span></a>`).join("")}</nav></div>
    <div class="rail-bottom"><a class="model-card" href="#strategy"><span class="model-icon">${icon("Waypoints", 22)}</span><span><small>Active strategy</small><b>Core + momentum</b></span></a>
      <div class="rail-account"><span class="avatar">${icon("BriefcaseBusiness", 18)}</span><span><b>Paper portfolio</b><small>USD account</small></span></div></div></aside>`;
}
function top(active) {
  const data = state.data;
  let label = data.lastSuccess ? "Prices synced" : "Saved prices";
  if (state.mode === "paper") {
    if (!data.regularHours) label = "Market closed";
    else if (!data.paper.quoteAt) label = "Awaiting quotes";
    else label = Date.now() - Date.parse(data.paper.quoteAt) > 3 * 60000 ? "Quotes delayed" : "Intraday prices";
  }
  if (data.error || data.delayed) label = "Feed delayed";
  return `<header class="topbar"><div class="crumb"><button class="menu-button" aria-label="Toggle navigation" aria-controls="navigation" aria-expanded="${state.menu}" data-menu>${icon(state.menu ? "X" : "Menu", 21)}</button><a href="#overview" class="mobile-brand" aria-label="Ledgerline overview">Ledgerline</a><span class="crumb-parent">Trading desk</span>${icon("ChevronRight", 14)}<strong>${routes[active][0]}</strong></div>
    <div class="top-actions"><span class="feed-state ${data.error || data.delayed ? "delayed" : ""}" title="${escapeHtml(data.checkedAt ? "Last check " + timeET(data.checkedAt) : "Showing the bundled historical snapshot")}"><i></i>${label}</span>
    <button class="sync ${state.busy ? "working" : ""}" data-sync ${state.busy ? "disabled" : ""}>${icon("RefreshCw", 15)}<span>${state.busy ? "Syncing" : "Sync prices"}</span></button></div></header>`;
}
function modeTabs() {
  return `<div class="mode-tabs" role="group" aria-label="Account view"><button data-mode="replay" aria-pressed="${state.mode === "replay"}">${icon("History", 15)}Backtest</button><button data-mode="paper" aria-pressed="${state.mode === "paper"}">${icon("WalletCards", 15)}Paper account</button></div>`;
}
function heading(active, p) {
  const replay = state.mode === "replay";
  const subtitle = active === "strategy" ? "Core + momentum · Monthly rebalance" : replay ? `Historical simulation <span class="sep">·</span> Jan 2020 – ${showDate(state.data.through)}` :
    `Forward paper account <span class="sep">·</span> Opened ${showDate(p.points[0][0])}`;
  return `<div class="heading"><div><h1>${routes[active][2]}</h1><p>${subtitle}</p></div>${active === "strategy" ? "" : modeTabs()}</div>`;
}
function draw() {
  dispose(); dispose = () => {};
  const data = state.data;
  if (!data) return;
  const active = route(), p = state.mode === "paper" ? data.paper : data.replay;
  let body = "";
  if (active === "overview") body =
    (state.mode === "paper" && !p.lastRebalance ? pending(p, data) : "") +
    metrics(p, data) + `<div class="visual-grid">${performancePanel(state.range)}${allocation(p, data)}</div>` +
    holdingsPanel(p, data, true) + activityPanel(p, data, "All", "", 0, true);
  if (active === "holdings") body = (state.mode === "paper" ? pending(p, data) : "") + `<div class="holdings-summary">${allocation(p, data)}${riskPanel(p)}</div>` + holdingsPanel(p, data, false);
  if (active === "activity") body = (state.mode === "paper" && !p.lastRebalance ? pending(p, data) : "") + activityPanel(p, data, state.side, state.term, state.page, false);
  if (active === "strategy") body = strategyPanel(data);
  const error = data.error || (data.delayed ? "The last complete market session is more than four calendar days old." : "");
  app.innerHTML = `<a class="skip" href="#main-content">Skip to content</a><div class="workspace">${rail(active)}
    ${state.menu ? '<button class="scrim" aria-label="Close navigation" data-menu></button>' : ""}
    <div class="main-column">${top(active)}<main class="content" id="main-content" tabindex="-1">${heading(active,p)}
    ${error ? `<div class="alert" role="status">${icon("CircleAlert",17)}<span>Showing prices through ${showDate(data.through)}. ${escapeHtml(error)}</span></div>` : ""}
    ${state.notice ? `<div class="notice" role="status">${escapeHtml(state.notice)}<button aria-label="Dismiss update" data-dismiss>${icon("X",14)}</button></div>` : ""}
    ${body}<footer class="page-foot"><span><i></i>Paper trading only</span><span>${p.quoteAt && active !== "strategy" ? "Quotes as of " + timeET(p.quoteAt) : "Market close · " + showDate(data.through)}</span></footer></main></div></div><dialog id="asset-dialog"></dialog>`;
  if (active === "overview") dispose = mountChart(document.getElementById("plot"), p.points, state.range);
}
function asset(symbol) {
  const data = state.data, p = data[state.mode], holding = p.holdings.find(x => x.symbol === symbol);
  if (!holding) return;
  const dialog = document.getElementById("asset-dialog");
  const fields = [["Shares", number(holding.qty, 6)], [p.quoteAt ? "Market price" : "Last close", money(holding.price, 2)], ["Average cost", money(holding.basis / holding.qty, 2)], ["Portfolio weight", percent(holding.value / p.value, 2, false)], ["Cost basis", money(holding.basis, 2)], ["Open P&L", gain(holding.pnl, 2)]];
  dialog.setAttribute("aria-labelledby", "asset-title");
  dialog.innerHTML = `<div class="dialog-head"><span class="dialog-ticker">${symbol}</span><button aria-label="Close position details" data-close>${icon("X")}</button></div><h2 id="asset-title">${data.funds[symbol][0]}</h2><p>Position value · ${state.mode === "replay" ? "Historical simulation" : "Paper account"}</p><strong class="position-value">${money(holding.value, 2)}</strong><div class="details-grid">${fields.map(([l,v]) => `<div><span>${l}</span><strong>${v}</strong></div>`).join("")}</div><small>Priced ${p.quoteAt ? timeET(p.quoteAt) : showDate(data.through)}</small>`;
  dialog.showModal();
  dialog.onclick = event => { if (event.target === dialog) dialog.close(); };
}
async function getData() {
  const res = await fetch("/api/dashboard", { cache: "no-store" });
  if (!res.ok) throw new Error("The account could not be loaded (HTTP " + res.status + ").");
  const data = await res.json();
  if (!data.paper || !data.replay) throw new Error("The account response was incomplete.");
  state.data = data;
  if (!state.mode) {
    const saved = stored("mode"); state.mode = ["paper","replay"].includes(saved) ? saved : "paper";
  }
}
async function synchronize(announce = true) {
  if (state.busy) return;
  state.busy = true;
  if (announce) { state.notice = ""; draw(); }
  try {
    const res = await fetch("/api/sync", { method: "POST" });
    const result = await res.json();
    if (!res.ok) throw new Error(result.error || "The market feed is unavailable.");
    if (announce) state.notice = `Prices checked through ${result.quoteAt ? timeET(result.quoteAt) : showDate(result.through)}. ${result.fillsAdded ? result.fillsAdded + " new paper fills." : "No new paper fills."}`;
  } catch (error) { if (announce) state.notice = error.message; }
  try { await getData(); } catch (error) { state.notice = error.message; }
  state.busy = false;
  if (announce || !document.querySelector("dialog[open], input:focus")) draw();
}
async function boot() {
  try {
    await getData(); draw();
    const checked = state.data.checkedAt && Date.parse(state.data.checkedAt);
    if (!checked || Date.now() - checked > (regularHours(new Date()) ? 90_000 : 20 * 3600000)) void synchronize(false);
  } catch (error) {
    app.innerHTML = `<div class="boot"><h1>Trading desk unavailable</h1><p>${escapeHtml(error.message)}</p><button class="sync" data-retry>Try again</button></div>`;
  }
}
app.addEventListener("click", event => {
  const el = event.target.closest("button,a"); if (!el) return;
  if (el.dataset.mode) {
    state.mode = el.dataset.mode; stored("mode", state.mode); state.page = 0; state.term = ""; state.side = "All"; draw();
    app.querySelector(`[data-mode="${state.mode}"]`)?.focus({ preventScroll: true }); return;
  }
  if (el.dataset.range) { state.range = el.dataset.range; draw(); app.querySelector(`[data-range="${state.range}"]`)?.focus({ preventScroll: true }); return; }
  if (el.dataset.side) { state.side = el.dataset.side; state.page = 0; draw(); app.querySelector(`[data-side="${state.side}"]`)?.focus({ preventScroll: true }); return; }
  if ("page" in el.dataset) { state.page = Math.max(0, Number(el.dataset.page)); draw(); return; }
  if (el.dataset.asset) { asset(el.dataset.asset); return; }
  if ("menu" in el.dataset) { state.menu = !state.menu; draw(); return; }
  if ("sync" in el.dataset) { void synchronize(); return; }
  if ("dismiss" in el.dataset) { state.notice = ""; draw(); return; }
  if ("close" in el.dataset) { document.getElementById("asset-dialog")?.close(); return; }
  if ("retry" in el.dataset) { void boot(); return; }
  if (el.classList.contains("skip")) { event.preventDefault(); document.getElementById("main-content").focus(); return; }
  if (el.tagName === "A" && state.menu) { state.menu = false; draw(); }
});
app.addEventListener("input", e => {
  if (e.target.id !== "trade-search") return;
  state.term = e.target.value; state.page = 0; draw();
  const input = document.getElementById("trade-search"); input.focus();
});
window.addEventListener("hashchange", () => { state.menu = false; state.page = 0; state.notice = ""; draw(); window.scrollTo(0,0); });
window.addEventListener("keydown", e => { if (e.key === "Escape" && state.menu) { state.menu = false; draw(); } });
async function refreshStored() {
  if (document.hidden || !state.data || state.busy || document.querySelector("dialog[open]")) return;
  const previous = state.data;
  try { await getData(); if (previous.checkedAt !== state.data.checkedAt || previous.through !== state.data.through || previous.regularHours !== state.data.regularHours) draw(); } catch {}
}
document.addEventListener("visibilitychange", refreshStored);
setInterval(() => {
  if (document.hidden || !state.data || route() === "strategy" || state.mode !== "paper" || document.querySelector("dialog[open], input:focus")) return;
  const now = new Date();
  if (regularHours(now)) {
    if (!state.data.checkedAt || now.getTime() - Date.parse(state.data.checkedAt) >= 90_000) void synchronize(false);
  } else if (state.data.regularHours || (state.data.paper.quoteAt && eastern(now).minute >= 1020)) {
    void refreshStored();
  }
}, 120_000);
void boot();
