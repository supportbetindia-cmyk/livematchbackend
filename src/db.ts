import pg from "pg";

export type Db = pg.Pool;

export function createDb(databaseUrl: string, max: number): Db {
  return new pg.Pool({ connectionString: databaseUrl, max });
}

// Run fn inside one transaction on one connection; rolls back if fn throws.
export async function tx<T>(db: Db, fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}
