import type { Db } from "../db.ts";

// The cache's second shelf: the last good value of every entry, kept in Postgres.
export type Saved = { value: unknown; at: number };
export type Store = { get(key: string): Promise<Saved | null>; set(key: string, value: unknown, at: number): Promise<void> };

// Entries nobody has needed for this long are deleted (an entry that is read gets refetched, which renews it).
const KEEP_DAYS = 60;

export function createStore(db: Db): Store & { prune(): Promise<number> } {
  return {
    async get(key) {
      const { rows } = await db.query<{ value: unknown; fetched_at: Date }>("SELECT value, fetched_at FROM cricket_cache WHERE key = $1", [key]);
      return rows[0] ? { value: rows[0].value, at: rows[0].fetched_at.getTime() } : null;
    },
    async set(key, value, at) {
      await db.query(
        "INSERT INTO cricket_cache (key, value, fetched_at) VALUES ($1, $2, $3) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, fetched_at = EXCLUDED.fetched_at",
        [key, JSON.stringify(value), new Date(at)],
      );
    },
    async prune() {
      const { rowCount } = await db.query(`DELETE FROM cricket_cache WHERE fetched_at < now() - interval '${KEEP_DAYS} days'`);
      return rowCount ?? 0;
    },
  };
}
