import { mkdir, rename, writeFile } from "node:fs/promises";
import { fetchRows } from "../trading/market.mjs";
import { SYMBOLS } from "../trading/config.mjs";

const rows = await fetchRows("2018-09-04");
if (rows.length < 300) throw new Error("Insufficient market history.");
const dir = new URL("../trading/data/", import.meta.url);
await mkdir(dir, { recursive: true });
const data = { source: "Yahoo Finance", fetchedAt: new Date().toISOString(), symbols: SYMBOLS, rows };
await writeFile(new URL("seed.tmp", dir), JSON.stringify(data));
await rename(new URL("seed.tmp", dir), new URL("seed.json", dir));
console.log(rows.length + " complete sessions, " + rows[0][0] + " through " + rows.at(-1)[0] + ", " + SYMBOLS.length + " ETFs.");
