import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";

const types = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".txt": "text/plain" };
async function bodyOf(req) {
  let text = "";
  for await (const chunk of req) { text += chunk; if (text.length > 10_000) throw new Error("Request too large"); }
  return text ? JSON.parse(text) : {};
}
export function createDesk(argus, assets, port) {
  return createServer(async (req, res) => {
    const json = (data, code = 200) => res.writeHead(code, { "Content-Type": "application/json", "Cache-Control": "no-store" }).end(JSON.stringify(data));
    try {
      if (!["127.0.0.1:" + port, "localhost:" + port].includes(req.headers.host)) return res.writeHead(403).end();
      const url = new URL(req.url, "http://" + req.headers.host);
      if (url.pathname.startsWith("/api/")) {
        if (req.method === "GET" && url.pathname === "/api/dashboard") return json(argus.dashboard());
        if (req.method === "GET" && url.pathname === "/api/replay") return json(argus.replay());
        if (req.method !== "POST") return json({ error: "Unknown route" }, 404);
        if (req.headers.origin !== url.origin || !req.headers["content-type"]?.startsWith("application/json")) return json({ error: "Invalid request origin" }, 403);
        const body = await bodyOf(req);
        try {
          if (url.pathname === "/api/policy") { argus.setPolicy(body); return json({ ok: true }); }
          if (url.pathname === "/api/settings") { argus.setSettings(body); return json({ ok: true }); }
          if (url.pathname === "/api/analyst") { const r = argus.runAnalyst(argus.manualKind()); return json(r, r.started ? 200 : 409); }
        } catch (error) { return json({ error: error.message }, 400); }
        return json({ error: "Unknown route" }, 404);
      }
      if (req.method !== "GET") return res.writeHead(405).end();
      const file = path.resolve(assets, url.pathname === "/" ? "terminal.html" : decodeURIComponent(url.pathname.slice(1)));
      if (!file.startsWith(assets + path.sep) || !types[path.extname(file)]) return res.writeHead(404).end();
      const content = await readFile(file);
      res.writeHead(200, { "Content-Type": types[path.extname(file)], "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:" }).end(content);
    } catch (error) { res.writeHead(error.code === "ENOENT" ? 404 : 500).end("Unable to serve request."); }
  });
}
