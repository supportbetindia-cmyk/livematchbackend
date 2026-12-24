import assert from "node:assert/strict";
import { test } from "node:test";
import { NotFound, SportmonksError, smAll, smOne } from "../src/cricket/sportmonks/client.ts";
import { ballLabel, oversToBalls, partnershipsFromBalls } from "../src/cricket/sportmonks/cricket.ts";
import { dismissal, toMatch, toScorecard } from "../src/cricket/sportmonks/mappers.ts";
import { seasonStats } from "../src/cricket/sportmonks/stats.ts";
import type { SmBall, SmBallScore, SmBatting, SmBowling, SmFixture } from "../src/cricket/sportmonks/types.ts";

process.env.SPORTMONKS_API_TOKEN ??= "test";

const score = (s: Partial<SmBallScore>): SmBallScore => ({ runs: 0, bye: 0, leg_bye: 0, noball: 0, is_wicket: false, ball: true, ...s });
const ball = (id: number, batsman: number, s: Partial<SmBallScore>, crease: [number, number] = [1, 2]): SmBall =>
  ({ id, ball: 0.1, scoreboard: "S1", batsman_id: batsman, batsman_one_on_creeze_id: crease[0], batsman_two_on_creeze_id: crease[1], score: score(s) });
const bat = (id: number, sort: number, extra: Partial<SmBatting> = {}): SmBatting =>
  ({ team_id: 1, scoreboard: "S1", sort, active: false, score: 0, ball: 0, four_x: 0, six_x: 0, rate: 0, batsman: { id, fullname: `P${id}` }, ...extra });
const bowl = (id: number, runs: number, wickets: number, extra: Partial<SmBowling> = {}): SmBowling =>
  ({ team_id: 2, scoreboard: "S1", sort: 1, active: false, overs: 4, medians: 0, runs, wickets, rate: 0, bowler: { id, fullname: `B${id}` }, ...extra });
const fixture = (extra: Partial<SmFixture> = {}): SmFixture => ({
  id: 9, season_id: 5, type: "T20", status: "Finished", starting_at: "2026-12-01T10:00:00.000000Z",
  localteam: { id: 1, name: "India", code: "IND" }, visitorteam: { id: 2, name: "Australia", code: "AUS" }, ...extra,
});
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

test("overs convert to balls the cricket way (4.3 overs = 27 balls)", () => {
  assert.equal(oversToBalls(4.3), 27);
  assert.equal(oversToBalls(20), 120);
  assert.equal(oversToBalls(0.5), 5);
});

test("ball labels for wides, no-balls, byes and wickets", () => {
  assert.equal(ballLabel(score({ runs: 1, ball: false })), "wd");
  assert.equal(ballLabel(score({ runs: 5, ball: false })), "5wd");
  assert.equal(ballLabel(score({ runs: 5, noball: 1 })), "nb+4");
  assert.equal(ballLabel(score({ leg_bye: 2 })), "2lb");
  assert.equal(ballLabel(score({ is_wicket: true })), "W");
});

test("partnerships: no-balls and wides are not legal balls, and extras are not the batter's runs", () => {
  const balls = [
    ball(1, 1, { runs: 4 }),
    ball(2, 1, { runs: 1, ball: false }), // wide: 1 to the team, nothing to the batter, not faced
    ball(3, 1, { runs: 3, noball: 1 }), // no-ball hit for 2: batter gets 2, faced, but not a legal ball
    ball(4, 2, { leg_bye: 1 }), // leg bye: team run, batter faced it
    ball(5, 3, { runs: 6 }, [1, 3]), // new partnership
  ];
  const result = partnershipsFromBalls(balls, [bat(1, 1), bat(2, 2), bat(3, 3)]);
  assert.deepEqual(result, [
    { runs: 9, balls: 2, batsmen: [{ name: "P1", runs: 6, balls: 2 }, { name: "P2", runs: 0, balls: 1 }] },
    { runs: 6, balls: 1, batsmen: [{ name: "P1", runs: 0, balls: 0 }, { name: "P3", runs: 6, balls: 1 }] },
  ]);
});

test("scorecard innings are matched by scoreboard number, not list position", () => {
  // Second innings only has batting rows so far; the first is missing. S2 must still read as Australia's innings.
  const f = fixture({
    runs: [{ team_id: 1, inning: 1, score: 180, wickets: 6, overs: 20 }, { team_id: 2, inning: 2, score: 12, wickets: 0, overs: 1.2 }],
    batting: [bat(7, 1, { team_id: 2, scoreboard: "S2" })],
  });
  assert.equal(toScorecard(f)[0]?.inning, "Australia Inning 1");
  assert.deepEqual((toMatch(f).score ?? []).map((s) => s.inning), ["India Inning 1", "Australia Inning 1"]);
});

test("dismissal text never prints 'undefined' when a name is missing", () => {
  assert.equal(dismissal(bat(1, 1, { result: { name: "Catch Out" } })), "c ? b ?");
  assert.equal(dismissal(bat(1, 1, { result: { name: "Clean Bowled" }, bowler: { fullname: "Starc" } })), "b Starc");
});

test("status classification", () => {
  assert.deepEqual([toMatch(fixture({ status: "NS" })).matchStarted, toMatch(fixture({ status: "NS" })).matchEnded], [false, false]);
  assert.deepEqual([toMatch(fixture({ status: "2nd Innings" })).matchStarted, toMatch(fixture({ status: "2nd Innings" })).matchEnded], [true, false]);
  assert.equal(toMatch(fixture({ status: "Aban." })).matchEnded, true);
});

test("season stats keep same-named players apart and give wicketless bowlers real best figures", () => {
  const f = fixture({
    batting: [bat(1, 1, { score: 50, batsman: { id: 1, fullname: "R Sharma" } }), bat(2, 2, { score: 10, batsman: { id: 2, fullname: "R Sharma" } })],
    bowling: [bowl(3, 40, 0), bowl(4, 30, 2)],
  });
  const second = fixture({ id: 10, bowling: [bowl(3, 25, 0), bowl(4, 20, 2)] });
  const { players } = seasonStats([f, second]);
  assert.equal(players.filter((p) => p.name === "R Sharma").length, 2);
  const b3 = players.find((p) => p.id === "3");
  assert.deepEqual([b3?.bestW, b3?.bestR, b3?.matches], [0, 25, 2]);
  const b4 = players.find((p) => p.id === "4");
  assert.deepEqual([b4?.bestW, b4?.bestR], [2, 20]);
});

test("client: a 5xx is retried, then succeeds", async (t) => {
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => (++calls < 3 ? json({}, 503) : json({ data: { id: 1 } })));
  assert.deepEqual(await smOne("fixtures/1"), { id: 1 });
  assert.equal(calls, 3);
});

test("client: 404 and null data are NotFound; 401 is an auth error and not retried; the token never appears in errors", async (t) => {
  const responses = [json({}, 404), json({ data: null }), json({ message: "bad token" }, 401)];
  const fetch = t.mock.method(globalThis, "fetch", async () => responses.shift() ?? json({}, 500));
  await assert.rejects(smOne("fixtures/1"), NotFound);
  await assert.rejects(smOne("fixtures/2"), NotFound);
  await assert.rejects(smOne("fixtures/3"), (e: unknown) => e instanceof SportmonksError && e.kind === "auth" && !e.message.includes("test"));
  assert.equal(fetch.mock.callCount(), 3);
});

test("client: a response without data is rejected, not passed on", async (t) => {
  t.mock.method(globalThis, "fetch", async () => json({ meta: {} }));
  await assert.rejects(smOne("teams/1"), (e: unknown) => e instanceof SportmonksError && e.kind === "bad_response");
});

test("client: every page is read, duplicates across pages are dropped", async (t) => {
  t.mock.method(globalThis, "fetch", async (url: string) => {
    const page = Number(new URL(url).searchParams.get("page") ?? 1);
    return json({ data: [{ id: page }, { id: 1 }], meta: { last_page: 4 } });
  });
  const items = await smAll<{ id: number }>("fixtures", {});
  assert.deepEqual(items.map((x) => x.id).sort(), [1, 2, 3, 4]);
});

test("client: Sportmonks' HTTP 400 'Too Many Attempts.' is a rate-limit error", async (t) => {
  t.mock.method(globalThis, "fetch", async () => json({ status: "error", message: { message: "Too Many Attempts." } }, 400));
  await assert.rejects(smOne("venues/1"), (e: unknown) => e instanceof SportmonksError && e.kind === "rate_limit");
});

// Last: a 429 pauses the shared request budget for the rest of this process.
test("client: 429 is a rate-limit error and is not retried", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () => json({}, 429));
  await assert.rejects(smOne("fixtures/1"), (e: unknown) => e instanceof SportmonksError && e.kind === "rate_limit");
  assert.equal(fetch.mock.callCount(), 1);
});
