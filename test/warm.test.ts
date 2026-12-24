import assert from "node:assert/strict";
import { test } from "node:test";
import { getMatchDetail, setLiveMatches } from "../src/cricket/data.ts";

test("a new ball in a watched live match fetches its details before anyone asks", async (t) => {
  process.env.SPORTMONKS_API_TOKEN ??= "test";
  let detailCalls = 0;
  t.mock.method(globalThis, "fetch", async (url: string) => {
    if (String(url).includes("/fixtures/7?")) detailCalls++;
    return new Response(JSON.stringify({ data: [] }), { status: 200 });
  });
  const live = (r: number) => [{ id: "7", name: "A vs B", matchStarted: true, matchEnded: false, score: [{ r, w: 0, o: 1, inning: "A Inning 1" }] } as never];
  const settle = () => new Promise((r) => setTimeout(r, 20));

  setLiveMatches(live(1));
  await getMatchDetail("7").catch(() => {}); // the app opens the match
  const opened = detailCalls;

  setLiveMatches(live(1)); // same score: nothing to do
  await settle();
  assert.equal(detailCalls, opened);

  setLiveMatches(live(5)); // new ball
  await settle();
  assert.equal(detailCalls, opened + 1);
});
