import assert from "node:assert/strict";
import { test } from "node:test";
import { fetchPointsTable } from "../src/cricket/provider.ts";

test("points table skips a standings row that comes without its team", async (t) => {
  process.env.SPORTMONKS_API_TOKEN ??= "test";
  const team = { id: 40, name: "South Africa", code: "SA", image_path: "sa.png" };
  const rows = [
    { position: 2, played: 1, won: 0, lost: 1, points: 0, team: null },
    { position: 1, played: 1, won: 1, lost: 0, points: 2, netto_run_rate: 1.5, team },
  ];
  t.mock.method(globalThis, "fetch", async () => new Response(JSON.stringify({ data: rows }), { status: 200 }));

  const table = await fetchPointsTable("1715");

  assert.deepEqual(table, [{ teamname: "South Africa", shortname: "SA", img: "sa.png", matches: 1, wins: 1, loss: 0, nr: 0, points: 2, nrr: 1.5 }]);
});
