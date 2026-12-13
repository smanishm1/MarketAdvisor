import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const engine = sqliteTable("engine", {
  id: integer("id").primaryKey(),
  revision: integer("revision").notNull(),
  data: text("data").notNull(),
});
export const sessions = sqliteTable("market_sessions", {
  day: text("day").primaryKey(),
  data: text("data").notNull(),
});
export const marks = sqliteTable("paper_marks", {
  day: text("day").primaryKey(),
  data: text("data").notNull(),
});
