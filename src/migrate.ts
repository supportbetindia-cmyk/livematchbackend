import { readdir, readFile } from "node:fs/promises";
import { createDb, tx, type Db } from "./db.ts";

const dir = new URL("../migrations/", import.meta.url);

// Applies migrations/*.sql in name order, each exactly once, each in its own transaction.
// ponytail: no cross-instance lock — fine for one API container; add pg_advisory_lock if you ever run several.
export async function migrate(db: Db, log: (msg: string) => void = console.log) {
  await db.query("CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())");
  const applied = new Set((await db.query<{ name: string }>("SELECT name FROM schema_migrations")).rows.map((r) => r.name));

  for (const name of (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort()) {
    if (applied.has(name)) continue;
    const sql = await readFile(new URL(name, dir), "utf8");
    await tx(db, async (client) => {
      await client.query(sql);
      await client.query("INSERT INTO schema_migrations (name) VALUES ($1)", [name]);
    });
    log(`migration applied: ${name}`);
  }
}

// `npm run migrate`
if (import.meta.main) {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("Missing DATABASE_URL");
  const db = createDb(url, 1);
  await migrate(db);
  await db.end();
}
