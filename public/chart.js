import { icon, percent, pp, showDate, tone } from "./format.js";

const ranges = ["1M", "3M", "YTD", "1Y", "All"];
function windowPoints(points, range) {
  if (range === "All") return points;
  const d = new Date(points.at(-1)[0] + "T12:00:00Z");
  if (range === "YTD") d.setUTCMonth(0, 1);
  else d.setUTCMonth(d.getUTCMonth() - ({ "1M": 1, "3M": 3, "1Y": 12 })[range]);
  const index = points.findIndex(p => p[0] >= d.toISOString().slice(0, 10));
  return points.slice(Math.max(0, index - 1));
}
function sparkline(points) {
  if (points.length < 2) return "";
  const values = points.filter((_, i) => i % Math.max(1, Math.floor(points.length / 55)) === 0 || i === points.length - 1).map(p => p[1]);
  const lo = Math.min(...values), span = Math.max(1, Math.max(...values) - lo);
  const coords = values.map((v, i) => `${(i / (values.length - 1) * 112).toFixed(1)},${(37 - (v - lo) / span * 34).toFixed(1)}`);
  return `<svg viewBox="0 0 115 41" class="spark" aria-hidden="true"><path d="M${coords.join(" L")}" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/></svg>`;
}
function performancePanel(range) {
  return `<section class="card performance"><header class="panel-head"><div><h2>Performance</h2><p>Cumulative return</p></div>
    <div class="ranges" aria-label="Chart period">${ranges.map(r => `<button data-range="${r}" aria-pressed="${r === range}">${r}</button>`).join("")}</div></header>
    <div class="chart-legend"><span><i class="series-line"></i>Strategy</span><span><i class="series-line benchmark"></i>S&amp;P 500 <small>(SPY)</small></span></div>
    <div class="plot" id="plot" tabindex="0" role="group" aria-label="Cumulative return chart. Use left and right arrow keys to explore daily values."><svg aria-hidden="true"></svg><div class="plot-tip" hidden></div></div>
    <div class="chart-foot" id="chart-foot"></div></section>`;
}
function mountChart(container, all, range) {
  if (!container) return () => {};
  const data = windowPoints(all, range), first = data[0], last = data.at(-1);
  const scaled = data.map(p => [p[0], p[1] / first[1] - 1, p[2] / first[2] - 1]);
  const footer = document.getElementById("chart-foot");
  footer.innerHTML = data.length < 2 ? `${icon("Clock3", 15)} The equity curve begins with the first completed paper session.` :
    `<span>${icon("CalendarDays", 15)}${showDate(first[0])} – ${showDate(last[0])}</span><span>Period spread <strong class="${tone(scaled.at(-1)[1] - scaled.at(-1)[2])}">${pp(scaled.at(-1)[1] - scaled.at(-1)[2])}</strong></span>`;
  const svg = container.querySelector("svg"), tip = container.querySelector(".plot-tip");
  let selected = -1, geometry;
  function draw() {
    const width = Math.max(180, container.clientWidth), height = container.clientHeight || 205;
    const left = width < 380 ? 36 : 44, right = width - 12, top = 15, bottom = height - 32;
    let low = 0, high = 0;
    for (const p of scaled) { low = Math.min(low, p[1], p[2]); high = Math.max(high, p[1], p[2]); }
    const span = high - low, rough = Math.max(span / 5, 0.001), magnitude = 10 ** Math.floor(Math.log10(rough));
    const step = [1, 2, 2.5, 5, 10].find(x => x * magnitude >= rough) * magnitude;
    if (low < 0) low -= span * .045;
    if (high > 0) high += span * .045;
    if (low === high) { low = -0.01; high = 0.01; }
    const x = i => data.length === 1 ? left : left + i * (right - left) / (data.length - 1);
    const y = v => bottom - (v - low) / (high - low) * (bottom - top);
    const line = col => scaled.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p[col]).toFixed(1)}`).join("");
    const ticks = [];
    const tickStep = data.length === 1 ? 0.01 : step;
    for (let v = Math.ceil(low / tickStep) * tickStep; v <= high + tickStep * 1e-8; v += tickStep) {
      const label = Number((Math.abs(v) < 1e-9 ? 0 : v * 100).toFixed(tickStep < 0.01 ? 1 : 0));
      ticks.push(`<line class="gridline" x1="${left}" x2="${right}" y1="${y(v)}" y2="${y(v)}"/><text x="${left - 8}" y="${y(v) + 4}" text-anchor="end">${label}%</text>`);
    }
    const count = Math.min(data.length, width < 390 ? 3 : width < 570 ? 4 : 6);
    for (let k = 0; k < count; k++) {
      const i = count === 1 ? 0 : Math.round(k / (count - 1) * (data.length - 1));
      const date = new Date(data[i][0] + "T12:00:00Z");
      const opts = data.length > 320 ? { month: "short", year: "2-digit" } : data.length > 80 ? { month: "short" } : { month: "short", day: "numeric" };
      ticks.push(`<text x="${x(i)}" y="${height - 6}" text-anchor="${k === 0 ? "start" : k === count - 1 ? "end" : "middle"}">${date.toLocaleDateString("en-US", { ...opts, timeZone: "UTC" })}</text>`);
    }
    const strategy = line(1), bench = line(2), endX = x(scaled.length - 1);
    svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
    svg.innerHTML = `<defs><linearGradient id="return-fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#3f906b" stop-opacity=".16"/><stop offset="100%" stop-color="#3f906b" stop-opacity=".01"/></linearGradient></defs>
      ${ticks.join("")}<path d="${strategy} L${endX} ${bottom} L${left} ${bottom} Z" fill="url(#return-fill)"/>
      <path d="${bench}" class="bench-path"/><path d="${strategy}" class="strategy-path"/><circle cx="${endX}" cy="${y(scaled.at(-1)[1])}" r="3.7" fill="#267957" stroke="white" stroke-width="1.5"/><g id="cursor"></g>`;
    geometry = { width, height, left, right, top, bottom, x, y };
    hover(selected);
  }
  function hover(index, keyboard = false) {
    selected = index;
    const cursor = svg.querySelector("#cursor"); if (!cursor) return;
    if (index < 0) { cursor.innerHTML = ""; tip.hidden = true; return; }
    const p = scaled[index], { x, y, top, bottom, width } = geometry, col = x(index);
    cursor.innerHTML = `<line x1="${col}" x2="${col}" y1="${top}" y2="${bottom}" stroke="#809187" stroke-dasharray="2 4"/>` +
      [1, 2].map(k => `<circle cx="${col}" cy="${y(p[k])}" r="4" stroke="white" stroke-width="2" fill="${k === 1 ? "#267957" : "#ad8051"}"/>`).join("");
    tip.innerHTML = `<b>${showDate(p[0])}</b><span>Strategy <strong>${percent(p[1], 2)}</strong></span><span>SPY <strong>${percent(p[2], 2)}</strong></span>`;
    tip.hidden = false; tip.style.left = `${Math.max(4, Math.min(width - tip.offsetWidth - 3, col + (col > width * .57 ? -tip.offsetWidth - 10 : 10)))}px`;
    tip.style.top = "6px";
    if (keyboard) container.setAttribute("aria-label", `${showDate(p[0])}. Strategy ${percent(p[1], 2)}, SPY ${percent(p[2], 2)}.`);
  }
  container.onpointermove = e => {
    if (!geometry) return;
    const i = Math.round((e.clientX - container.getBoundingClientRect().left - geometry.left) / (geometry.right - geometry.left) * (data.length - 1));
    hover(Math.min(data.length - 1, Math.max(i, 0)));
  };
  container.onpointerleave = container.onblur = () => hover(-1);
  container.onkeydown = e => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End", "Escape"].includes(e.key)) return;
    e.preventDefault();
    if (e.key === "Escape") return hover(-1);
    const start = selected < 0 ? data.length - 1 : selected;
    hover(e.key === "Home" ? 0 : e.key === "End" ? data.length - 1 : Math.max(0, Math.min(data.length - 1, start + (e.key === "ArrowLeft" ? -1 : 1))), true);
  };
  const observer = new ResizeObserver(draw); observer.observe(container); draw();
  return () => observer.disconnect();
}

export { performancePanel, mountChart, sparkline };
