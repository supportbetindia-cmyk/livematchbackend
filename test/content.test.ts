import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { buildApp } from "../src/app.ts";
import { createSession, signingKey } from "../src/auth/tokens.ts";
import type { Db } from "../src/db.ts";
import type { PushMessage } from "../src/notify/push.ts";
import { startTestDb, testConfig } from "./setup.ts";

const PORT = 54369;
const config = testConfig(PORT, { cloudinary: { cloudName: "demo", apiKey: "123", apiSecret: "s".repeat(20) } });
let db: Db;
let stopDb: () => Promise<void>;
let app: Awaited<ReturnType<typeof buildApp>>;
const pushed: PushMessage[] = [];
const tokens: Record<string, string> = {};
const ids: Record<string, string> = {};
const IMG = "https://res.cloudinary.com/demo/image/upload/v1/livematch/a.jpg";

before(async () => {
  ({ db, stop: stopDb } = await startTestDb(PORT));
  app = await buildApp({ config, db, logger: false, lookupMatch: async () => null, push: async (m) => void pushed.push(...m) });
  for (const [who, phone] of [["boss", "+919800000011"], ["fan", "+919800000012"], ["helper", "+919800000013"]] as const) {
    const { rows } = await db.query<{ id: string }>("INSERT INTO users (phone) VALUES ($1) RETURNING id", [phone]);
    ids[who] = rows[0].id;
    tokens[who] = (await createSession(db, signingKey(config.jwtSecret), rows[0].id, { ip: "127.0.0.1" })).accessToken;
  }
  await db.query("UPDATE users SET is_admin = true WHERE id = $1", [ids.boss]);
});

after(async () => {
  await app.close();
  await stopDb();
});

const call = (method: "GET" | "POST" | "PUT" | "DELETE", url: string, who?: string, payload?: object) =>
  app.inject({ method, url, payload, headers: who ? { authorization: `Bearer ${tokens[who]}` } : {} });

const article = (over: object = {}) => ({
  slug: "india-win-series",
  title: { en: "India win the series", hi: "भारत ने सीरीज़ जीती" },
  excerpt: { en: "A big win." },
  body: { en: [{ _type: "block", style: "normal", children: [{ _type: "span", text: "Great match." }] }, { _type: "image", url: IMG, alt: "Trophy" }] },
  image: IMG,
  status: "draft",
  ...over,
});

test("only admins get into /v1/admin", async () => {
  assert.equal((await call("GET", "/v1/admin/articles")).statusCode, 401);
  assert.equal((await call("GET", "/v1/admin/articles", "fan")).statusCode, 403);
  assert.equal((await call("GET", "/v1/admin/articles", "boss")).statusCode, 200);
  const me = await call("GET", "/v1/auth/me", "boss");
  assert.equal(me.json().user.isAdmin, true);
});

test("upload signatures come from the server secret", async () => {
  const sig = (await call("POST", "/v1/admin/uploads/sign", "boss")).json();
  assert.equal(sig.cloudName, "demo");
  assert.equal(sig.folder, "livematch");
  assert.equal(sig.colors, true);
  assert.match(sig.signature, /^[0-9a-f]{40}$/);
  assert.ok(!JSON.stringify(sig).includes("s".repeat(20)));
});

test("articles: drafts stay hidden, publishing shows them on /v1/news, Hindi falls back to English", async () => {
  const created = await call("POST", "/v1/admin/articles", "boss", article());
  assert.equal(created.statusCode, 200, created.body);
  const id = created.json().id;
  assert.equal((await call("GET", "/v1/news/india-win-series")).statusCode, 404);

  assert.equal((await call("PUT", `/v1/admin/articles/${id}`, "boss", article({ status: "published" }))).statusCode, 200);
  const page = (await call("GET", "/v1/news/india-win-series?lang=hi")).json();
  assert.equal(page.title, "भारत ने सीरीज़ जीती");
  assert.equal(page.excerpt, "A big win.");
  assert.equal(page.body.length, 2);

  const dup = await call("POST", "/v1/admin/articles", "boss", article());
  assert.equal(dup.json().error.code, "slug_taken");
});

test("articles reject unsafe content", async () => {
  const bad = [
    article({ slug: "x1", image: "https://evil.example/a.jpg" }),
    article({ slug: "x2", body: { en: [{ _type: "html", value: "<script>alert(1)</script>" }] } }),
    article({ slug: "x3", body: { en: [{ _type: "block", children: [{ _type: "span", text: "hi" }], markDefs: [{ _key: "a", _type: "link", href: "javascript:alert(1)" }] }] } }),
    article({ slug: "Bad Slug" }),
  ];
  for (const b of bad) assert.equal((await call("POST", "/v1/admin/articles", "boss", b)).statusCode, 400);
});

test("banners: need two teams or a series, and only show inside their dates", async () => {
  assert.equal((await call("POST", "/v1/admin/banners", "boss", { title: "No target", image: IMG })).json().error.code, "banner_target");
  assert.equal((await call("POST", "/v1/admin/banners", "boss", { title: "NZ vs IND", image: IMG, teams: ["nz", "ind"], color: "#1E3A8A" })).statusCode, 200);
  assert.equal((await call("POST", "/v1/admin/banners", "boss", { title: "Bad colour", image: IMG, teams: ["nz", "ind"], color: "blue" })).statusCode, 400);
  assert.equal((await call("POST", "/v1/admin/banners", "boss", { title: "Old", image: IMG, seriesId: "1836", showUntil: "2020-01-01T00:00:00Z" })).statusCode, 200);
  const live = (await call("GET", "/v1/banners")).json();
  assert.deepEqual(live.map((b: { title: string; teams: string[]; color?: string }) => [b.title, b.teams, b.color]), [["NZ vs IND", ["NZ", "IND"], "#1E3A8A"]]);
});

test("announcements go to every registered phone in its language", async () => {
  await db.query("INSERT INTO push_devices (token, platform, lang) VALUES ('ExponentPushToken[aaaaaaaaaaaa]', 'android', 'en'), ('ExponentPushToken[bbbbbbbbbbbb]', 'android', 'hi')");
  const res = await call("POST", "/v1/admin/announcements", "boss", { title: { en: "Auction live", hi: "नीलामी लाइव" }, body: { en: "Watch now", hi: "अभी देखें" }, url: "/news" });
  assert.equal(res.json().devices, 2);
  assert.deepEqual(pushed.map((m) => m.title).sort(), ["Auction live", "नीलामी लाइव"]);
  assert.equal((await call("GET", "/v1/admin/announcements", "boss")).json()[0].devices, 2);
});

test("admins can add and remove admins, but not themselves", async () => {
  assert.equal((await call("POST", "/v1/admin/admins", "boss", { identifier: "98000 00013" })).statusCode, 200);
  assert.equal((await call("GET", "/v1/admin/articles", "helper")).statusCode, 200);
  assert.equal((await call("POST", "/v1/admin/admins", "boss", { identifier: "9999999999" })).json().error.code, "user_not_found");
  assert.equal((await call("DELETE", `/v1/admin/admins/${ids.boss}`, "boss")).json().error.code, "cannot_remove_self");
  assert.equal((await call("DELETE", `/v1/admin/admins/${ids.helper}`, "boss")).statusCode, 204);
  assert.equal((await call("GET", "/v1/admin/articles", "helper")).statusCode, 403);
});
