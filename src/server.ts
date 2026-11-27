import { buildApp } from "./app.ts";
import { loadConfig } from "./config.ts";
import { createDb } from "./db.ts";
import { migrate } from "./migrate.ts";

const config = loadConfig();
const db = createDb(config.databaseUrl, config.dbPoolMax);
await migrate(db);

const app = await buildApp({ config, db });
app.addHook("onClose", () => db.end());
await app.listen({ port: config.port, host: "0.0.0.0" });

// Docker stops containers with SIGTERM: finish in-flight requests, close the DB pool, exit.
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.once(signal, () => void app.close().then(() => process.exit(0)));
}
