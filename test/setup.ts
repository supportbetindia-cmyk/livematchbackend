import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import type { Config } from "../src/config.ts";
import { createDb } from "../src/db.ts";
import { migrate } from "../src/migrate.ts";

export const testConfig = (port = 0, extra: Partial<Config> = {}): Config => ({
  port: 0,
  databaseUrl: `postgres://postgres@127.0.0.1:${port}/postgres`,
  dbPoolMax: 1,
  jwtSecret: "j".repeat(32),
  otpSecret: "o".repeat(32),
  corsOrigins: [],
  defaultCountry: "IN",
  otpDelivery: "console",
  ...extra,
});

export async function startTestDb(port: number) {
  const pglite = await PGlite.create();
  const server = new PGLiteSocketServer({ db: pglite, port, host: "127.0.0.1" });
  await server.start();
  const db = createDb(testConfig(port).databaseUrl, 1);
  await migrate(db, () => {});
  const stop = async () => {
    await db.end();
    await server.stop();
    await pglite.close();
  };
  return { db, stop };
}
