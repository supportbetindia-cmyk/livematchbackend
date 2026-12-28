// The background-job-server: runs jobs from the pg-boss queue (kept in our Postgres), separately from the API.
// To add a job: write it in jobs/, then create its queue, worker and schedule below.
import { PgBoss } from "pg-boss";
import { loadConfig } from "../config.ts";
import { createDb } from "../db.ts";
import { migrate } from "../migrate.ts";
import { fetchNewsJob } from "./jobs/news.ts";

const NEWS = "fetch-news";
const NEWS_EVERY_MINUTES = 15; // 2 languages x 96 runs = 192 requests a day; the free Currents plan allows 250

const config = loadConfig();
const db = createDb(config.databaseUrl, config.dbPoolMax);
await migrate(db);

const boss = new PgBoss({ connectionString: config.databaseUrl, max: 2 });
boss.on("error", (e) => console.error("jobs:", e));
await boss.start();

const { currentsApiKey } = config;
// No retries: the next run is the retry, and extra requests would eat into the daily allowance.
await boss.createQueue(NEWS, { retryLimit: 0 });
if (currentsApiKey) {
  await boss.work(NEWS, async () => {
    try {
      await fetchNewsJob(db, currentsApiKey);
    } catch (e) {
      console.error(`news: ${(e as Error).message}`);
      throw e; // pg-boss marks the job as failed
    }
  });
  await boss.schedule(NEWS, `*/${NEWS_EVERY_MINUTES} * * * *`);
  // First start: don't wait for the next quarter hour. At most once per interval, so restarts can't use up the allowance.
  const { rowCount } = await db.query("SELECT 1 FROM news_items LIMIT 1");
  if (!rowCount) await boss.send(NEWS, {}, { singletonSeconds: NEWS_EVERY_MINUTES * 60 });
} else {
  await boss.unschedule(NEWS);
  console.warn("news: CURRENTS_API_KEY is not set, so news is not fetched");
}
console.log("background-job-server: running");

for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.once(signal, () => void boss.stop({ graceful: true, timeout: 8000 }).then(() => db.end()).then(() => process.exit(0)));
}
