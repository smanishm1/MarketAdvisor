import { DatabaseSync } from "node:sqlite";

// The journal is append-only: nothing here updates or deletes a journal row.
export function openStore(path) {
  const db = new DatabaseSync(path);
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS engine(id INTEGER PRIMARY KEY, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS journal(id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, type TEXT NOT NULL, symbol TEXT, text TEXT NOT NULL, data TEXT);
    CREATE TABLE IF NOT EXISTS prices(symbol TEXT PRIMARY KEY, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS briefs(id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, kind TEXT NOT NULL, text TEXT NOT NULL, data TEXT NOT NULL);`);
  const parse = r => ({ ...r, data: r.data ? JSON.parse(r.data) : null });
  const transact = work => { db.exec("BEGIN IMMEDIATE"); try { const r = work(); db.exec("COMMIT"); return r; } catch (e) { db.exec("ROLLBACK"); throw e; } };
  return {
    load: () => { const r = db.prepare("SELECT data FROM engine WHERE id=1").get(); return r ? JSON.parse(r.data) : null; },
    commit: (state, entries) => transact(() => {
      db.prepare("INSERT INTO engine(id,data) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data").run(JSON.stringify(state));
      const add = db.prepare("INSERT INTO journal(at,type,symbol,text,data) VALUES(?,?,?,?,?)");
      for (const e of entries) add.run(e.at, e.type, e.symbol, e.text, e.data ? JSON.stringify(e.data) : null);
    }),
    journal: (limit = 400) => db.prepare("SELECT * FROM journal ORDER BY id DESC LIMIT ?").all(limit).map(parse),
    savePrices: (symbol, data) => db.prepare("INSERT INTO prices(symbol,data) VALUES(?,?) ON CONFLICT(symbol) DO UPDATE SET data=excluded.data").run(symbol, JSON.stringify(data)),
    prices: () => Object.fromEntries(db.prepare("SELECT * FROM prices").all().map(r => [r.symbol, JSON.parse(r.data)])),
    saveBrief: (at, kind, text, data) => Number(db.prepare("INSERT INTO briefs(at,kind,text,data) VALUES(?,?,?,?)").run(at, kind, text, JSON.stringify(data)).lastInsertRowid),
    briefs: (limit = 20) => db.prepare("SELECT * FROM briefs ORDER BY id DESC LIMIT ?").all(limit).map(parse),
    close: () => db.close(),
  };
}
