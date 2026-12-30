import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { buildApp } from "../src/app.ts";
import { fetchNewsJob } from "../src/background-job-server/jobs/news.ts";
import type { Db } from "../src/db.ts";
import { fetchCurrents } from "../src/news/currents.ts";
import { startTestDb, testConfig } from "./setup.ts";

const PORT = 54381;
let db: Db;
let stopDb: () => Promise<void>;
before(async () => void ({ db, stop: stopDb } = await startTestDb(PORT)));
after(() => stopDb());

const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString().replace("T", " ").replace(/\.\d+Z/, " +0000");
const item = (id: string, over: object = {}) => ({
  id, title: `Story ${id}`, description: "Summary", url: `https://www.example.com/${id}`, author: "A Writer", image: "http://img.example.com/a.jpg", published: ago(0), source: { name: "Feed | Latest" }, ...over,
});
const reply = (en: object[] | number, hi: object[] | number) => {
  const calls: { url: URL; headers: Record<string, string> }[] = [];
  const impl = (async (url: string, init: { headers: Record<string, string> }) => {
    calls.push({ url: new URL(url), headers: init.headers });
    const news = new URL(url).searchParams.get("language") === "hi" ? hi : en;
    return typeof news === "number" ? new Response("{}", { status: news }) : Response.json({ status: "ok", news });
  }) as unknown as typeof fetch;
  return { impl, calls };
};
const count = async () => (await db.query<{ n: number }>("SELECT count(*)::int AS n FROM news_items")).rows[0].n;

test("Currents: the key goes in the header only, bad items are skipped, the publisher is the domain", async () => {
  const { impl, calls } = reply([item("a"), item("b", { url: "javascript:alert(1)" }), item("c", { published: "soon" }), item("d", { image: "None", author: null })], []);
  const rows = await fetchCurrents("secret", "en", impl);
  assert.deepEqual(rows.map((r) => r.id), ["a", "d"]);
  assert.equal(rows[0].source, "example.com");
  assert.equal(rows[0].image, "https://img.example.com/a.jpg");
  assert.equal(rows[1].image, null);
  assert.equal(calls[0].headers.authorization, "Bearer secret");
  assert.ok(!calls[0].url.href.includes("secret"));
});

test("the job saves only new stories, drops old ones, and one language failing doesn't lose the other", async () => {
  const first = reply([item("1"), item("2")], [item("3")]);
  await fetchNewsJob(db, "k", () => {}, first.impl);
  assert.equal(first.calls.length, 2); // one request per language
  assert.equal(await count(), 3);

  await fetchNewsJob(db, "k", () => {}, reply([item("1"), item("2"), item("new-id", { url: "https://www.example.com/2" })], [item("old", { published: ago(40) })]).impl);
  assert.equal(await count(), 3);

  await assert.rejects(fetchNewsJob(db, "k", () => {}, reply(429, [item("4")]).impl), /en.*daily limit/);
  assert.equal(await count(), 4);
});

test("/v1/news mixes in saved stories by language, once each, marked for the credit", async (t) => {
  // The same story from another publisher, and no provider call while answering users.
  await fetchNewsJob(db, "k", () => {}, reply([item("copy", { title: "STORY 1" })], []).impl);
  const outside = t.mock.method(globalThis, "fetch", async () => assert.fail("no outside request expected"));
  const app = await buildApp({ config: testConfig(PORT), db, logger: false, lookupMatch: async () => null });
  t.after(() => app.close());
  const en = (await app.inject("/v1/news?lang=en")).json() as { title: string; via?: string; author?: string; source: string }[];
  const story2 = en.find((n) => n.title === "Story 2")!;
  assert.equal(story2.via, "currents");
  assert.equal(story2.author, undefined);
  assert.equal(en.filter((n) => n.title.toLowerCase() === "story 1").length, 1);
  assert.ok(!en.some((n) => n.title === "Story 3"));
  const hi = (await app.inject("/v1/news?lang=hi")).json() as { title: string }[];
  assert.ok(hi.some((n) => n.title === "Story 3"));
  assert.equal(outside.mock.callCount(), 0);
});
