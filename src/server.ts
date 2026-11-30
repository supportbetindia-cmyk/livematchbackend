import { buildApp } from "./app.ts";
import { loadConfig } from "./config.ts";
import { createLiveHub } from "./cricket/live.ts";
import { fetchLive } from "./cricket/provider.ts";
import { createDb } from "./db.ts";
import { migrate } from "./migrate.ts";
import { matchLookup } from "./predictions/lookup.ts";
import { settle } from "./predictions/predictions.ts";

const config = loadConfig();
const db = createDb(config.databaseUrl, config.dbPoolMax);
await migrate(db);


const live = createLiveHub({
  fetchLive: () => fetchLive("worker"),
  liveSeconds: Math.max(5, Number(process.env.LIVE_POLL_SECONDS) || 5),
  idleSeconds: Math.max(60, Number(process.env.IDLE_POLL_SECONDS) || 120),
  log: (msg) => app.log.info(msg),
});

const app = await buildApp({ config, db, live });
app.addHook("onClose", async () => {
  live.stop();
  await db.end();
});
await app.listen({ port: config.port, host: "0.0.0.0" });
live.start();

// Award prediction points once matches finish. Every 5 minutes; finished matches come from the cache.
const settleNow = () =>
  settle(db, matchLookup)
    .then((n) => n && app.log.info(`predictions: settled ${n}`))
    .catch((e) => app.log.error(e, "predictions: settle failed"));
settleNow();
setInterval(settleNow, 5 * 60_000).unref(); // never keeps the process alive on shutdown

// Docker stops containers with SIGTERM: finish in-flight requests, end live streams, close the DB pool, exit.
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.once(signal, () => void app.close().then(() => process.exit(0)));
}
