import { readdir, readFile } from "node:fs/promises";
import { createDb, tx, type Db } from "./db.ts";

const dir = new URL("../migrations/", import.meta.url);

// The API and the background-job-server both migrate on start. The lock (held until commit) makes one wait for the other.
const LOCK = "SELECT pg_advisory_xact_lock(hashtext('schema_migrations'))";

export async function migrate(db: Db, log: (msg: string) => void = console.log) {
  await tx(db, async (client) => {
    await client.query(LOCK);
    await client.query("CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())");
  });
  const applied = new Set((await db.query<{ name: string }>("SELECT name FROM schema_migrations")).rows.map((r) => r.name));

  for (const name of (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort()) {
    if (applied.has(name)) continue;
    const sql = await readFile(new URL(name, dir), "utf8");
    const ran = await tx(db, async (client) => {
      await client.query(LOCK);
      if ((await client.query("SELECT 1 FROM schema_migrations WHERE name = $1", [name])).rowCount) return false;
      await client.query(sql);
      await client.query("INSERT INTO schema_migrations (name) VALUES ($1)", [name]);
      return true;
    });
    if (ran) log(`migration applied: ${name}`);
  }
}

if (import.meta.main) {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("Missing DATABASE_URL");
  const db = createDb(url, 1);
  await migrate(db);
  await db.end();
}
