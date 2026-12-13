import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { localDatabase } from "../trading/local-db.mjs";
import { status, sync, tradingApi } from "../trading/service.mjs";
import { eastern, regularHours } from "../trading/market.mjs";

const project = fileURLToPath(new URL("..", import.meta.url)), assets = path.join(project, "public");
const dbPath = process.env.LEDGERLINE_DB || path.join(project, ".paper", "ledgerline.sqlite");
mkdirSync(path.dirname(dbPath), { recursive: true });
const db = localDatabase(dbPath), port = Number(process.env.PORT || 4173);
const types = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".txt": "text/plain" };
const server = createServer(async (req, res) => {
  try {
    if (!["127.0.0.1:" + port, "localhost:" + port].includes(req.headers.host)) { res.writeHead(403).end(); return; }
    const url = new URL(req.url, "http://" + req.headers.host);
    if (url.pathname.startsWith("/api/")) {
      const answer = await tradingApi(new Request(url, { method: req.method, headers: req.headers }), db);
      res.writeHead(answer.status, Object.fromEntries(answer.headers)).end(Buffer.from(await answer.arrayBuffer()));
      return;
    }
    if (req.method !== "GET" && req.method !== "HEAD") { res.writeHead(405).end(); return; }
    const relative = url.pathname === "/" ? "terminal.html" : decodeURIComponent(url.pathname.slice(1));
    const file = path.resolve(assets, relative);
    if (!file.startsWith(assets + path.sep) || !types[path.extname(file)]) { res.writeHead(404).end(); return; }
    const content = await readFile(file);
    res.writeHead(200, { "Content-Type": types[path.extname(file)], "X-Content-Type-Options": "nosniff" }).end(req.method === "HEAD" ? undefined : content);
  } catch (err) { res.writeHead(err.code === "ENOENT" ? 404 : 500).end("Unable to serve request."); }
});
let busy = false;
async function tick() {
  if (busy) return;
  busy = true;
  try {
    const now = new Date(), previous = await status(db, now), local = eastern(now);
    const weekday = new Date(local.date + "T12:00:00Z").getUTCDay();
    if (previous.lastSuccess && !previous.error && previous.through === local.date) return;
    const intraday = regularHours(now);
    const interval = intraday ? 90_000 : previous.error ? 15 * 60_000 : 60 * 60_000;
    if (previous.checkedAt && now.getTime() - Date.parse(previous.checkedAt) < interval) return;
    if (previous.lastSuccess && !intraday && (local.minute < 17 * 60 || [0, 6].includes(weekday))) return;
    const saved = await sync(db);
    console.log("Market through " + saved.through + " | " + saved.fillsAdded + " paper fills");
  } catch (error) { console.error("Market update deferred:", error.message); }
  finally { busy = false; }
}
server.on("error", err => {
  console.error(err.code === "EADDRINUSE"
    ? `Port ${port} is already in use. If Ledgerline is running, open the address shown in its first window.`
    : err.message);
  db.close();
  process.exit(1);
});
server.listen(port, "127.0.0.1", () => {
  const address = "http://127.0.0.1:" + port;
  console.log("Ledgerline  " + address);
  if (process.platform === "win32" && process.argv.includes("--open-browser")) {
    const opener = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "rundll32.exe");
    const browser = spawn(opener, ["url.dll,FileProtocolHandler", address], { detached: true, stdio: "ignore", windowsHide: true });
    browser.on("error", () => console.log("Open the dashboard in your browser at " + address));
    browser.unref();
  }
  void tick();
});
const timer = setInterval(tick, 2 * 60 * 1000);
for (const event of ["SIGINT", "SIGTERM"]) process.on(event, () => {
  clearInterval(timer);
  server.close(() => { db.close(); process.exit(0); });
});
