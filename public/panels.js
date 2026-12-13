import { escapeHtml, gain, icon, money, number, percent, pp, showDate, timeET, tone } from "./format.js";
import { sparkline } from "./chart.js";

function metrics(portfolio, data) {
  const capital = portfolio.startingCapital ?? data.capital;
  const nav = portfolio.value, ret = nav / capital - 1, bench = portfolio.points.at(-1)[2] / capital - 1;
  const age = (Date.parse(portfolio.points.at(-1)[0]) - Date.parse(portfolio.points[0][0])) / 86400000;
  const annualized = age >= 365 ? percent((1 + ret) ** (365.25 / age) - 1, 2) + " annualized" : "Since account opening";
  const spread = ret - bench;
  const metric = (label, glyph, value, note, cls = "") => `<article class="metric ${cls}"><div class="metric-label">${label}${icon(glyph, 17)}</div><strong class="metric-value">${value}</strong><div class="metric-note">${note}</div></article>`;
  return `<div class="metrics">${metric("Portfolio value", "WalletCards", money(nav, capital <= 10000 ? 2 : 0), `<span>${gain(nav - capital, capital <= 10000 ? 2 : 0)} P&amp;L</span>${sparkline(portfolio.points)}`, "featured")}
    ${metric("Strategy return", "ChartNoAxesCombined", percent(ret, 2), annualized)}
    ${metric("S&amp;P 500 return", "Landmark", percent(bench, 2), "SPY total return")}
    ${metric("Excess return", "Scale", `<span class="${tone(spread)}">${pp(spread)}</span>`, Math.abs(spread) < 1e-7 ? "Level with benchmark" : spread > 0 ? "Ahead of benchmark" : "Behind benchmark")}</div>`;
}
function allocation(portfolio, data) {
  const positions = portfolio.holdings.map(p => ({ symbol: p.symbol, weight: p.value / portfolio.value, color: data.funds[p.symbol][1] }));
  positions.push({ symbol: "Cash", weight: portfolio.cash / portfolio.value, color: data.cashColor });
  let at = 0;
  const stops = positions.filter(p => p.weight > 0).flatMap(p => {
    const start = at; at += p.weight * 100;
    const gap = Math.min(.47, p.weight * 12);
    return positions.length === 1 ? [`${p.color} 0% 100%`] : [`${p.color} ${start}% ${Math.max(start, at - gap)}%`, `#fff ${Math.max(start, at - gap)}% ${at}%`];
  });
  const invested = 1 - portfolio.cash / portfolio.value;
  return `<section class="card allocation"><header class="panel-head"><div><h2>Allocation</h2><p>Portfolio weights</p></div>${icon("ChartPie", 21)}</header>
    <div class="donut-wrap"><div class="donut" style="background:conic-gradient(${stops.join(",")})" role="img" aria-label="${percent(invested, 1, false)} invested"><div><b>${percent(invested, invested > .995 || invested < .005 ? 0 : 1, false)}</b><small>Invested</small></div></div></div>
    <ul class="allocation-list">${positions.map(p => `<li><span><i style="background:${p.color}"></i>${p.symbol}</span><strong>${percent(p.weight, 1, false)}</strong></li>`).join("")}</ul></section>`;
}
function instrument(symbol, data) {
  const [name, color] = data.funds[symbol];
  const glyph = { QQQ: "ChartNoAxesCombined", XLV: "Activity", XLE: "CircleDot", XLK: "Waypoints", XLF: "Landmark", XLU: "Globe", XLRE: "Layers3" }[symbol] || "Layers3";
  return `<span class="instrument"><i class="fund-tile" style="--tint:${color}">${icon(glyph, 17)}</i><span><b>${symbol}</b><small>${name}</small></span></span>`;
}
function holdingsPanel(portfolio, data, overview) {
  return `<section class="card ledger"><header class="panel-head"><div><div class="title-line"><h2>${overview ? "Holdings" : "Open positions"}</h2><span class="count">${portfolio.holdings.length}</span></div><p>${portfolio.quoteAt ? "Market quotes · " + timeET(portfolio.quoteAt) : overview ? "Positions at the latest close" : "Fractional shares marked to market in USD"}</p></div>${overview ? '<a href="#holdings" class="text-link">View holdings</a>' : ""}</header>
    ${portfolio.holdings.length ? `<div class="table-scroll"><table><thead><tr><th>Instrument</th><th>Shares</th><th>${portfolio.quoteAt ? "Market price" : "Last close"}</th><th>Market value</th><th>Weight</th><th>Open P&amp;L</th></tr></thead><tbody>${portfolio.holdings.map(p => `<tr><td><button class="asset-btn" data-asset="${p.symbol}">${instrument(p.symbol, data)}</button></td><td>${number(p.qty, 3)}</td><td>${money(p.price, 2)}</td><td class="em">${money(p.value, 2)}</td><td>${percent(p.value / portfolio.value, 1, false)}</td><td class="${tone(p.pnl)}">${gain(p.pnl, 2)}</td></tr>`).join("")}</tbody></table></div>` : `<div class="empty-state">${icon("WalletCards", 24)}<h3>The account is holding cash</h3><p>Queued orders will appear here when the feed reports eligible opening prices.</p></div>`}
    ${overview ? "" : `<div class="table-foot"><span>Available cash</span><strong>${money(portfolio.cash, 2)}</strong></div>`}</section>`;
}
function tradeTable(rows, data) {
  return `<div class="table-scroll"><table><thead><tr><th>Trade date</th><th class="align-left">Instrument</th><th class="align-left">Side</th><th>Shares</th><th>Fill price</th><th>Trade value</th></tr></thead><tbody>${rows.map(t => `<tr><td class="date-cell">${t.executedAt ? timeET(t.executedAt) : showDate(t.date)}</td><td class="align-left"><span class="ticker-name">${t.symbol}</span></td><td class="align-left"><span class="side ${t.side.toLowerCase()}">${t.side}</span></td><td>${number(t.qty, 3)}</td><td>${money(t.price, 2)}</td><td class="em">${money(t.value, 2)}</td></tr>`).join("")}</tbody></table></div>`;
}
function activityPanel(portfolio, data, filter, search, page, overview) {
  const fills = [...portfolio.fills].reverse().filter(t => (filter === "All" || t.side === filter) && t.symbol.includes(search.toUpperCase().trim()));
  const size = overview ? 4 : 12, pages = Math.max(1, Math.ceil(fills.length / size));
  page = Math.min(page, pages - 1);
  return `<section class="card ledger"><header class="panel-head"><div><h2>${overview ? "Recent trades" : "Trade ledger"}</h2><p>${overview ? "Latest simulated executions" : "Opening-price fills with modeled trading costs"}</p></div>${overview ? '<a href="#activity" class="text-link">View activity</a>' : `<span class="count">${portfolio.fills.length} fills</span>`}</header>
    ${overview ? "" : `<div class="filters"><div class="side-filters">${["All", "Buy", "Sell"].map(s => `<button data-side="${s}" aria-pressed="${s === filter}">${s}</button>`).join("")}</div><label class="search">${icon("Search", 16)}<input type="search" aria-label="Search trades by ticker" placeholder="Search ticker" id="trade-search" value="${escapeHtml(search)}"></label></div>`}
    ${fills.length ? tradeTable(fills.slice(page * size, (page + 1) * size), data) : `<div class="empty-state">${icon("History", 24)}<h3>${portfolio.fills.length ? "No matching trades" : "No fills yet"}</h3><p>${portfolio.fills.length ? "Change the side or ticker to see other trades." : "Your first execution will appear here with its price, shares, and trade value."}</p></div>`}
    ${!overview && fills.length ? `<div class="pagination"><span>${page * size + 1}–${Math.min((page + 1) * size, fills.length)} of ${fills.length} trades</span><div><button aria-label="Previous trade page" data-page="${page - 1}" ${page === 0 ? "disabled" : ""}>${icon("ChevronLeft", 16)}</button><button aria-label="Next trade page" data-page="${page + 1}" ${page >= pages - 1 ? "disabled" : ""}>${icon("ChevronRight", 16)}</button></div></div>` : ""}</section>`;
}
function pending(portfolio, data) {
  const plan = portfolio.plan;
  if (!plan) return `<div class="pending">${icon("Clock3", 18)}<span><b>Awaiting a fresh market close</b> The engine will stage its next paper order when the complete session is available.</span></div>`;
  const slot = (0.99 - data.coreWeight) / 3;
  const positions = [["QQQ", data.coreWeight], ...plan.symbols.map(s => [s, slot])];
  const symbols = positions.map(([symbol, weight]) => `${symbol} ${money(weight * portfolio.value, 2)}`).join(" · ");
  return `<div class="pending">${icon("Clock3", 18)}<span><b>${portfolio.lastRebalance ? "Next rebalance instruction" : "First order queued"}</b> ${symbols} <small>Target amounts before costs · Signal from ${showDate(plan.signalDate)} · ${portfolio.lastRebalance ? "Eligible " + plan.earliestMonth + " or later" : "Eligible at the next market open"}</small></span></div>`;
}
function riskPanel(portfolio) {
  const fields = [["Market exposure", percent(1 - portfolio.cash / portfolio.value, 2, false)], ["Maximum drawdown", percent(portfolio.drawdown, 2)], ["Trading costs", money(portfolio.costs, 2)], ["Distributions credited", money(portfolio.distributions, 2)]];
  return `<section class="card ledger"><header class="panel-head"><div><h2>Portfolio details</h2><p>Since inception</p></div>${icon("WalletCards", 20)}</header><div class="details-grid">${fields.map(([a,b]) => `<div><span>${a}</span><strong>${b}</strong></div>`).join("")}</div></section>`;
}
function strategyPanel(data) {
  const cards = [
    ["Layers3", "Core allocation", "65% Nasdaq-100", "QQQ holds the core allocation. Its growth exposure can produce sizeable swings relative to the S&P 500."],
    ["ListOrdered", "Sector selection", "Up to 3 sectors", "The model ranks 11 sector ETFs on their 12-to-1-month total return. Each selected fund gets 11⅓% at rebalance."],
    ["ShieldCheck", "Trend filter", "200 sessions", "A sector needs positive momentum and a total-return index above its 200-session average. Unused slots stay in cash."],
  ];
  const selected = new Set(data.rankings.filter(r => r.eligible).slice(0,3).map(r => r.symbol));
  return `<div class="rules">${cards.map(([glyph, label, value, copy]) => `<article class="card rule"><i class="rule-icon">${icon(glyph, 22)}</i><small>${label}</small><h2>${value}</h2><p>${copy}</p></article>`).join("")}</div>
    <section class="card ledger"><header class="panel-head"><div><h2>Model comparison</h2><p>Historical total return and maximum drawdown over matching dates</p></div></header>
      <div class="table-scroll"><table class="research-table"><thead><tr><th>Period</th><th>Core + momentum</th><th>Sector only</th><th>SPY</th></tr></thead><tbody>${data.comparisons.map(r => `<tr><td>${r.label}</td>${["strategy","sector","spy"].map(k => `<td><b>${percent(r[k].ret, 2)}</b><small>${percent(r[k].drawdown, 2)} drawdown</small></td>`).join("")}</tr>`).join("")}</tbody></table></div>
      <p class="research-note">The growth core was chosen after reviewing the sector-only replay. Both models are retrospective. The paper account records the forward test.</p></section>
    <section class="card ledger"><header class="panel-head"><div><h2>Sector rankings</h2><p>Signal at the ${showDate(data.through)} close</p></div></header>
      <div class="table-scroll"><table><thead><tr><th>Sector ETF</th><th>12–1 momentum</th><th>Vs. 200-day average</th><th>Signal</th></tr></thead><tbody>${data.rankings.map(r => `<tr><td>${instrument(r.symbol, data)}</td><td>${percent(r.momentum, 2)}</td><td>${percent(r.trend, 2)}</td><td><span class="signal ${selected.has(r.symbol) ? "chosen" : ""}">${selected.has(r.symbol) ? "Selected" : r.eligible ? "Eligible" : "Filtered"}</span></td></tr>`).join("")}</tbody></table></div></section>
    <section class="card ledger"><header class="panel-head"><div><h2>Execution model</h2></div></header><div class="method">
      <p>New portfolios begin with ${money(data.capital)}. The first eligible open establishes the portfolio. Subsequent rebalances target the first market open of each month using the preceding close. The model keeps a 1% target cash reserve, uses fractional shares, and charges 0.05% per purchase or sale.</p>
      <p>The paper engine queues orders before their eligible open. Once the feed reports the opening prices, it records simulated fills and values holdings using timestamped regular-session quotes. The closing update reconciles the day. A missed instruction waits for a future open. The strategy credits distributions to cash on the ex-date and adjusts shares for splits. SPY starts at the same eligible open, pays the entry cost, and reinvests distributions at the close. Idle cash earns 0%. Results are before tax.</p>
      <p>Daily OHLC prices and corporate actions come from Yahoo Finance. SPY is the investable S&amp;P 500 benchmark. Momentum uses 252 and 21 trading sessions for the lookback and skip. <a href="https://finance.yahoo.com/quote/SPY/history/" target="_blank" rel="noreferrer">Market history</a> · <a href="https://www.ssga.com/us/en/individual/etfs/spdr-sp-500-etf-trust-spy" target="_blank" rel="noreferrer">SPY fund details</a></p></div></section>`;
}

export { metrics, allocation, holdingsPanel, activityPanel, pending, riskPanel, strategyPanel };
