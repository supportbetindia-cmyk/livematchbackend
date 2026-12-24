import { buildApp } from "./app.ts";
import { loadConfig } from "./config.ts";
import { useStore } from "./cricket/cache.ts";
import { createLiveHub } from "./cricket/live.ts";
import { createStore } from "./cricket/store.ts";
import { setLiveMatches } from "./cricket/data.ts";
import { fetchLive } from "./cricket/provider.ts";
import { createDb } from "./db.ts";
import { migrate } from "./migrate.ts";
import { createNotifier } from "./notify/notifier.ts";
import { createExpoPush } from "./notify/push.ts";
import { matchLookup } from "./predictions/lookup.ts";
import { settle } from "./predictions/predictions.ts";

const config = loadConfig();
const db = createDb(config.databaseUrl, config.dbPoolMax);
await migrate(db);

// The cricket cache keeps its last good data in Postgres: restarts and provider outages don't empty the API.
const store = createStore(db);
useStore(store);
const pruneCache = () => store.prune().then((n) => n && console.log(`cricket cache: pruned ${n} old entries`)).catch((e) => console.error("cricket cache: prune failed", e));
pruneCache();
setInterval(pruneCache, 24 * 3_600_000).unref();


const push = createExpoPush(db, (m) => console.log(m), process.env.EXPO_ACCESS_TOKEN);
const notifier = createNotifier(db, push, (m) => console.log(m));

const live = createLiveHub({
  fetchLive: () => fetchLive("worker"),
  onMatches: (matches) => {
    setLiveMatches(matches);
    return notifier.onLive(matches);
  },
  liveSeconds: Math.max(5, Number(process.env.LIVE_POLL_SECONDS) || 5),
  idleSeconds: Math.max(60, Number(process.env.IDLE_POLL_SECONDS) || 120),
  log: (msg) => app.log.info(msg),
});

const app = await buildApp({ config, db, live, push });
app.addHook("onClose", async () => {
  live.stop();
  await db.end();
});
await app.listen({ port: config.port, host: "0.0.0.0" });
live.start();

const settleNow = () =>
  settle(db, matchLookup)
    .then(async (done) => {
      if (!done.length) return;
      app.log.info(`predictions: settled ${done.length}`);
      await notifier.onSettled(done);
    })
    .catch((e) => app.log.error(e, "predictions: settle failed"));
settleNow();
setInterval(settleNow, 5 * 60_000).unref(); 


for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.once(signal, () => void app.close().then(() => process.exit(0)));
}
