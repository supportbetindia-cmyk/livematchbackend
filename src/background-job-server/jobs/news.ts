import type { Db } from "../../db.ts";
import { fetchCurrents, type NewsLang } from "../../news/currents.ts";
import { pruneNews, saveNews } from "../../news/store.ts";

const LANGS: NewsLang[] = ["en", "hi"];

// Fetches both languages and saves what's new. One language failing doesn't lose the other,
// but the job still ends as failed, so the problem shows up in the logs.
export async function fetchNewsJob(db: Db, apiKey: string, log: (msg: string) => void = console.log, fetchImpl: typeof fetch = fetch) {
  const errors: string[] = [];
  for (const lang of LANGS) {
    try {
      const rows = await fetchCurrents(apiKey, lang, fetchImpl);
      log(`news: ${lang}: ${await saveNews(db, rows)} new of ${rows.length}`);
    } catch (e) {
      errors.push((e as Error).message);
    }
  }
  await pruneNews(db);
  if (errors.length) throw new Error(errors.join("; "));
}
