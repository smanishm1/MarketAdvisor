import { execFile, spawn } from "node:child_process";
import { mkdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createDesk } from "../argus/server.mjs";
import { Argus } from "../argus/service.mjs";
import { openStore } from "../argus/store.mjs";

const here = path.dirname(fileURLToPath(import.meta.url)), assets = path.resolve(here, "../public");
const home = process.env.ARGUS_HOME || path.join(process.env.LOCALAPPDATA || path.resolve(here, "../.paper"), "Argus");
mkdirSync(home, { recursive: true });
const port = Number(process.env.PORT || 43183), keyFile = path.join(home, "claude-key.dat");

// The key is encrypted by Windows for this user account. It is read into memory only.
let cached = { stamp: null, key: null };
function readKey() {
  if (process.platform !== "win32") return Promise.resolve(process.env.ANTHROPIC_API_KEY || null);
  let stamp; try { stamp = statSync(keyFile).mtimeMs; } catch { cached = { stamp: null, key: null }; return Promise.resolve(null); }
  if (stamp === cached.stamp) return Promise.resolve(cached.key);
  const shell = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  return new Promise(resolve => execFile(shell, ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(here, "read-key.ps1"), keyFile], { windowsHide: true, timeout: 20000 }, (error, out) => {
    if (error) { console.error("The saved Claude key could not be read. Run Connect Claude Analyst again."); cached = { stamp, key: null }; }
    else cached = { stamp, key: out.trim() || null };
    resolve(cached.key);
  }));
}
const store = openStore(path.join(home, "argus.sqlite")), argus = new Argus({ store, readKey, print: text => console.log(text) });
const server = createDesk(argus, assets, port);
let busy = false;
async function tick() { if (busy) return; busy = true; try { await argus.tick(); } catch (e) { console.error(e.message); } finally { busy = false; } }
server.on("error", err => { console.error(err.code === "EADDRINUSE" ? `Port ${port} is in use. If Argus is already running, open the address shown in its first window.` : err.message); store.close(); process.exit(1); });
server.listen(port, "127.0.0.1", () => {
  const address = "http://127.0.0.1:" + port;
  console.log("Argus  " + address);
  if (process.platform === "win32" && process.argv.includes("--open-browser")) {
    const opener = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "rundll32.exe");
    const browser = spawn(opener, ["url.dll,FileProtocolHandler", address], { detached: true, stdio: "ignore", windowsHide: true });
    browser.on("error", () => console.log("Open " + address + " in your browser")); browser.unref();
  }
  void tick();
});
const timer = setInterval(tick, 30_000);
for (const event of ["SIGINT", "SIGTERM"]) process.on(event, () => { clearInterval(timer); server.close(); store.close(); process.exit(0); });
