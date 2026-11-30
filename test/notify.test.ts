// Push alerts end to end against a real Postgres (PGlite), with a fake sender that records what would go out.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { buildApp } from "../src/app.ts";
import { createSession, signingKey } from "../src/auth/tokens.ts";
import type { Config } from "../src/config.ts";
import type { Match } from "../src/cricket/provider.ts";
import { createDb, type Db } from "../src/db.ts";
import { migrate } from "../src/migrate.ts";
import { createNotifier } from "../src/notify/notifier.ts";
import type { PushMessage } from "../src/notify/push.ts";

const PORT = 54359;
const config: Config = {
  port: 0,
  databaseUrl: `postgres://postgres@127.0.0.1:${PORT}/postgres`,
  dbPoolMax: 1,
  jwtSecret: "j".repeat(32),
  otpSecret: "o".repeat(32),
  corsOrigins: [],
  defaultCountry: "IN",
  otpDelivery: "console",
};

let pglite: PGlite;
let server: PGLiteSocketServer;
let db: Db;
let app: Awaited<ReturnType<typeof buildApp>>;
let userId: string;
let userToken: string;
const sent: PushMessage[] = [];
const take = () => sent.splice(0);
const TOK = (n: string) => `ExponentPushToken[device-${n}-xxxxxxxx]`;

before(async () => {
  pglite = await PGlite.create();
  server = new PGLiteSocketServer({ db: pglite, port: PORT, host: "127.0.0.1" });
  await server.start();
  db = createDb(config.databaseUrl, 1);
  await migrate(db, () => {});
  app = await buildApp({ config, db, logger: false, lookupMatch: async () => null });
  const { rows } = await db.query<{ id: string }>("INSERT INTO users (phone) VALUES ('+919800000009') RETURNING id");
  userId = rows[0].id;
  userToken = (await createSession(db, signingKey(config.jwtSecret), userId, { ip: "127.0.0.1" })).accessToken;
});

after(async () => {
  await app.close();
  await db.end();
  await server.stop();
  await pglite.close();
});

const register = (body: object, auth?: string) =>
  app.inject({ method: "PUT", url: "/v1/devices", payload: body, headers: auth ? { authorization: `Bearer ${auth}` } : {} });

const match = (over: Partial<Match>): Match =>
  ({
    id: "500",
    name: "Australia vs England, 5th T20I",
    matchType: "t20",
    status: "England need 40 runs",
    venue: "",
    date: "",
    dateTimeGMT: "2026-12-02T08:15:00",
    teams: ["Australia", "England"],
    teamInfo: [
      { id: "36", name: "Australia", shortname: "AUS", img: "" },
      { id: "38", name: "England", shortname: "ENG", img: "" },
    ],
    score: [{ r: 168, w: 6, o: 20, inning: "Australia Inning 1" }],
    matchStarted: true,
    matchEnded: false,
    ...over,
  }) as Match;

test("devices register with follows and prefs; bad tokens are refused", async () => {
  assert.equal((await register({ token: "not-a-token", platform: "ios" })).statusCode, 400);
  assert.equal((await register({ token: TOK("a"), platform: "ios", teams: ["36"] })).statusCode, 200); // all alerts
  assert.equal((await register({ token: TOK("b"), platform: "android", lang: "hi", teams: ["38"], prefs: { wickets: false } })).statusCode, 200);
  assert.equal((await register({ token: TOK("c"), platform: "ios", teams: ["99"] })).statusCode, 200); // follows someone else
  assert.equal((await register({ token: TOK("u"), platform: "ios", teams: [] }, userToken)).statusCode, 200); // signed in, no follows
  const { rows } = await db.query("SELECT user_id FROM push_devices WHERE token = $1", [TOK("u")]);
  assert.equal(rows[0].user_id, userId);
});

test("start, wicket and result alerts go to followers once, honouring their prefs", async () => {
  const notifier = createNotifier(db, async (m) => void sent.push(...m));

  await notifier.onLive([match({ score: [{ r: 20, w: 1, o: 3, inning: "England Inning 1" }] })]);
  let out = take();
  assert.deepEqual(out.map((m) => m.to).sort(), [TOK("a"), TOK("b")]); // started; wicket 1 fell before we watched
  assert.match(out.find((m) => m.to === TOK("a"))!.title, /AUS vs ENG, 5th T20I has started/);
  assert.match(out.find((m) => m.to === TOK("b"))!.title, /शुरू हो गया/);
  assert.equal(out[0].data?.url, "/match/500");

  await notifier.onLive([match({ score: [{ r: 20, w: 1, o: 3, inning: "England Inning 1" }] })]);
  assert.equal(take().length, 0); // nothing changed

  await notifier.onLive([match({ score: [{ r: 31, w: 2, o: 4.2, inning: "England Inning 1" }] })]);
  out = take();
  assert.deepEqual(out.map((m) => m.to), [TOK("a")]); // b turned wickets off
  assert.equal(out[0].title, "WICKET! ENG 31-2 (4.2)");

  await notifier.onLive([match({ matchEnded: true, status: "Australia won by 30 runs", score: [{ r: 138, w: 10, o: 19.1, inning: "England Inning 1" }] })]);
  out = take();
  assert.equal(out.length, 2);
  assert.equal(out.find((m) => m.to === TOK("a"))!.body, "Australia won by 30 runs");

  // A restarted server (fresh notifier) doesn't repeat any of it.
  const again = createNotifier(db, async (m) => void sent.push(...m));
  await again.onLive([match({ matchEnded: true, status: "Australia won by 30 runs" })]);
  assert.equal(take().length, 0);
});

test("prediction outcomes go to the predictor's devices; void matches stay quiet", async () => {
  const notifier = createNotifier(db, async (m) => void sent.push(...m));
  await notifier.onSettled([
    { user_id: userId, match_id: "500", correct: true, points: 10, title: "AUS vs ENG, 5th T20I" },
    { user_id: userId, match_id: "501", correct: null, points: 0 },
  ]);
  const out = take();
  assert.equal(out.length, 1);
  assert.equal(out[0].to, TOK("u"));
  assert.match(out[0].title, /\+10 points/);
  assert.equal(out[0].body, "AUS vs ENG, 5th T20I");
  await notifier.onSettled([{ user_id: userId, match_id: "500", correct: true, points: 10 }]);
  assert.equal(take().length, 0); // once only
});

test("a device can switch notifications off", async () => {
  assert.equal((await app.inject({ method: "DELETE", url: "/v1/devices", payload: { token: TOK("a") } })).statusCode, 200);
  const { rows } = await db.query("SELECT 1 FROM push_devices WHERE token = $1", [TOK("a")]);
  assert.equal(rows.length, 0);
});
