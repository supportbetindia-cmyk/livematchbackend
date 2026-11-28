import { buildApp } from "./app.ts";
import { loadConfig } from "./config.ts";
import { createLiveHub } from "./cricket/live.ts";
import { fetchLive } from "./cricket/provider.ts";
import { createDb } from "./db.ts";
import { migrate } from "./migrate.ts";

const config = loadConfig();
const db = createDb(config.databaseUrl, config.dbPoolMax);
await migrate(db);

// Live scores: same cadence as the websites' old live-worker (5s while live, 120s otherwise), with
// live-score priority in the Sportmonks limits (see cricket/limits.ts).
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

// Docker stops containers with SIGTERM: finish in-flight requests, end live streams, close the DB pool, exit.
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.once(signal, () => void app.close().then(() => process.exit(0)));
}
