import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";

export function localDatabase(path) {
  const sqlite = new DatabaseSync(path);
  sqlite.exec("PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000");
  const journal = JSON.parse(readFileSync(new URL("../drizzle/meta/_journal.json", import.meta.url)));
  sqlite.exec("BEGIN IMMEDIATE");
  try {
    const version = sqlite.prepare("PRAGMA user_version").get().user_version;
    for (const migration of journal.entries.slice(version)) {
      sqlite.exec(readFileSync(new URL("../drizzle/" + migration.tag + ".sql", import.meta.url), "utf8"));
      sqlite.exec("PRAGMA user_version = " + (migration.idx + 1));
    }
    sqlite.exec("COMMIT");
  } catch (error) { sqlite.exec("ROLLBACK"); throw error; }
  // The same SQL and transactions run against local SQLite and hosted D1.
  function prepare(sql, args = []) {
    const stmt = sqlite.prepare(sql);
    return {
      bind: (...values) => prepare(sql, values),
      run: () => ({ meta: { changes: Number(stmt.run(...args).changes) }, results: [] }),
      execute: () => stmt.columns().length ? { results: stmt.all(...args), meta: { changes: 0 } } : { results: [], meta: { changes: Number(stmt.run(...args).changes) } },
    };
  }
  return { prepare, close: () => sqlite.close(), batch(statements) {
    sqlite.exec("BEGIN IMMEDIATE");
    try {
      const results = statements.map(stmt => stmt.execute());
      sqlite.exec("COMMIT");
      return results;
    } catch (err) { sqlite.exec("ROLLBACK"); throw err; }
  } };
}
