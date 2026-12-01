import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { buildApp } from "../src/app.ts";
import { startTestDb, testConfig } from "./setup.ts";
import { createSession, signingKey } from "../src/auth/tokens.ts";
import type { Db } from "../src/db.ts";
import { type MatchFacts, settle } from "../src/predictions/predictions.ts";

const PORT = 54349;
const config = testConfig(PORT);

const later = new Date(Date.now() + 3600_000);
const matches = new Map<string, MatchFacts>([
  ["100", { started: false, ended: false, startsAt: later, teamIds: ["1", "2"] }],
  ["200", { started: false, ended: false, startsAt: later, teamIds: ["3", "4"] }],
  ["300", { started: false, ended: false, startsAt: later, teamIds: ["5", "6"] }],
]);
const lookup = async (id: string) => matches.get(id) ?? null;

let stopDb: () => Promise<void>;
let db: Db;
let app: Awaited<ReturnType<typeof buildApp>>;
const tokens: Record<string, string> = {};

before(async () => {
  ({ db, stop: stopDb } = await startTestDb(PORT));
  app = await buildApp({ config, db, logger: false, lookupMatch: lookup });
  for (const [who, phone, name] of [["asha", "+919800000001", "Asha"], ["ravi", "+919800000002", null]] as const) {
    const { rows } = await db.query<{ id: string }>("INSERT INTO users (phone, name) VALUES ($1, $2) RETURNING id", [phone, name]);
    tokens[who] = (await createSession(db, signingKey(config.jwtSecret), rows[0].id, { ip: "127.0.0.1" })).accessToken;
  }
});

after(async () => {
  await app.close();
  await stopDb();
});

const as = (who?: string) => (who ? { authorization: `Bearer ${tokens[who]}` } : {});
const predict = (who: string | undefined, matchId: string, pick: string) =>
  app.inject({ method: "POST", url: "/v1/predictions", headers: as(who), payload: { matchId, pick } });
const get = (url: string, who?: string) => app.inject({ method: "GET", url, headers: as(who) });

test("pick a winner before the start, change it, and see the crowd split", async () => {
  assert.equal((await predict(undefined, "100", "1")).statusCode, 401);
  assert.equal((await predict("asha", "100", "9")).json().error.code, "invalid_pick");
  assert.equal((await predict("asha", "999", "1")).statusCode, 404);

  assert.equal((await predict("asha", "100", "2")).statusCode, 200);
  assert.equal((await predict("asha", "100", "1")).statusCode, 200);
  assert.equal((await predict("ravi", "100", "2")).statusCode, 200);
  assert.equal((await predict("asha", "200", "3")).statusCode, 200);
  assert.equal((await predict("ravi", "200", "3")).statusCode, 200);
  assert.equal((await predict("asha", "300", "5")).statusCode, 200);

  const picks = (await get("/v1/predictions/match/100", "asha")).json();
  assert.deepEqual(picks.crowd, { "1": 1, "2": 1 });
  assert.equal(picks.total, 2);
  assert.deepEqual(picks.mine, { pick: "1", settled: false, correct: null, points: 0 });
  assert.equal((await get("/v1/predictions/match/100")).json().mine, null);
});

test("predictions lock once the match starts", async () => {
  matches.set("100", { ...matches.get("100")!, started: true });
  const res = await predict("asha", "100", "2");
  assert.equal(res.statusCode, 409);
  assert.equal(res.json().error.code, "predictions_closed");
});

test("settling awards points to correct picks, voids no-results, and is safe to repeat", async () => {
  assert.equal((await settle(db, lookup)).length, 0);

  matches.set("100", { ...matches.get("100")!, ended: true, winnerId: "1" });
  matches.set("200", { ...matches.get("200")!, started: true, ended: true, winnerId: "3" });
  matches.set("300", { ...matches.get("300")!, started: true, ended: true });
  assert.equal((await settle(db, lookup)).length, 5);
  assert.equal((await settle(db, lookup)).length, 0);

  const asha = (await get("/v1/predictions/me", "asha")).json();
  assert.equal(asha.points, 20);
  assert.equal(asha.correct, 2);
  assert.equal(asha.settled, 3);
  assert.equal(asha.bestStreak, 2);
  const earned = asha.badges.filter((b: { earned: boolean }) => b.earned).map((b: { id: string }) => b.id);
  assert.deepEqual(earned, ["first_pick", "first_win"]);
  assert.equal(asha.predictions.find((p: { matchId: string }) => p.matchId === "300").correct, null);

  const ravi = (await get("/v1/predictions/me", "ravi")).json();
  assert.equal(ravi.points, 10);
  assert.equal(ravi.streak, 1);
});

test("leaderboards rank by points, show the viewer, and never expose phone numbers", async () => {
  for (const period of ["week", "month", "all"]) {
    const board = (await get(`/v1/leaderboard?period=${period}`, "ravi")).json();
    assert.deepEqual(
      board.top.map((r: { rank: number; name: string; points: number }) => [r.rank, r.name.startsWith("Player ") ? "Player" : r.name, r.points]),
      [[1, "Asha", 20], [2, "Player", 10]],
    );
    assert.equal(board.me.rank, 2);
    assert.ok(!JSON.stringify(board).includes("+91"));
  }
  assert.equal((await get("/v1/leaderboard?period=year")).statusCode, 400);
  assert.equal((await get("/v1/leaderboard")).json().me, null);
});
