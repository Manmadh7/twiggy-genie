// Local, self-hosted equivalent of the small D1 interface used by the Worker.
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { mkdirSync } from "node:fs";
import type { Database, Statement } from "./store";
export function openSqlite(path = ":memory:") {
  if (path !== ":memory:")
    mkdirSync(dirname(resolve(path)), { recursive: true });
  const sql = new DatabaseSync(path);
  sql.exec(
    "PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=3000;",
  );
  sql.exec("CREATE TABLE IF NOT EXISTS migrations (file TEXT PRIMARY KEY)");
  for (const file of readdirSync("drizzle")
    .filter((s) => s.endsWith(".sql"))
    .sort()) {
    if (sql.prepare("SELECT file FROM migrations WHERE file=?").get(file))
      continue;
    sql.exec("BEGIN IMMEDIATE");
    try {
      sql.exec(readFileSync("drizzle/" + file, "utf8"));
      sql.prepare("INSERT INTO migrations(file) VALUES(?)").run(file);
      sql.exec("COMMIT");
    } catch (e) {
      sql.exec("ROLLBACK");
      throw e;
    }
  }
  class Query implements Statement {
    constructor(
      private text: string,
      private args: (string | number | null)[] = [],
    ) {}
    bind(...args: (string | number | null)[]) {
      return new Query(this.text, args);
    }
    async first<T>() {
      return (sql.prepare(this.text).get(...this.args) ?? null) as T | null;
    }
    async all<T>() {
      return { results: sql.prepare(this.text).all(...this.args) as T[] };
    }
    exec() {
      return {
        meta: {
          changes: Number(sql.prepare(this.text).run(...this.args).changes),
        },
      };
    }
    async run() {
      return this.exec();
    }
  }
  const db: Database = {
    prepare: (s) => new Query(s),
    async batch(stmts) {
      sql.exec("BEGIN IMMEDIATE");
      try {
        const results = stmts.map((s) => (s as Query).exec());
        sql.exec("COMMIT");
        return results;
      } catch (e) {
        sql.exec("ROLLBACK");
        throw e;
      }
    },
  };
  return { db, sql };
}
