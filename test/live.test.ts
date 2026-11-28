import assert from "node:assert/strict";
import { get } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { buildApp } from "../src/app.ts";
import type { Config } from "../src/config.ts";
import { createLiveHub, type LivePatch } from "../src/cricket/live.ts";
import type { Match } from "../src/cricket/provider.ts";
import type { Db } from "../src/db.ts";

const match = (id: string, overs: number, extra: Partial<Match> = {}): Match => ({
  id, name: "A vs B", matchType: "t20", status: "1st Innings", venue: "", date: "", dateTimeGMT: "", teams: ["A", "B"],
  score: [{ r: overs * 7, w: 1, o: overs, inning: "A Inning 1" }], series_id: "1", matchStarted: true, matchEnded: false, ...extra,
});

test("live hub: snapshot on subscribe, patches only for real changes, removals as null", async () => {
  let list: Match[] | Error = [match("1", 1), match("2", 0, { matchStarted: false })];
  const hub = createLiveHub({ fetchLive: async () => { if (list instanceof Error) throw list; return list; } });
  const events: [string, Record<string, LivePatch | null>][] = [];
  hub.subscribe((event, data) => events.push([event, data]));
  assert.deepEqual(events, [["snapshot", {}]]);

  await hub.tick();
  assert.equal(events.length, 2);
  assert.deepEqual(Object.keys(events[1][1]), ["1"]); // not-started match 2 isn't live data
  assert.equal(events[1][1]["1"]!.score![0].o, 1);
  assert.ok(events[1][1]["1"]!.updatedAt > 0);

  await hub.tick(); // nothing changed
  assert.equal(events.length, 2);

  list = [match("1", 2)];
  await hub.tick();
  assert.equal(events[2][1]["1"]!.score![0].o, 2);

  list = new Error("provider down"); // a failed poll keeps the last state and sends nothing
  await hub.tick();
  assert.equal(events.length, 3);
  const late: [string, Record<string, LivePatch | null>][] = [];
  hub.subscribe((event, data) => late.push([event, data]));
  assert.equal(late[0][1]["1"]!.score![0].o, 2);

  list = [];
  await hub.tick();
  assert.deepEqual(events[3], ["patch", { "1": null }]);
});

test("GET /v1/live/stream sends the snapshot, then patches, with CORS for our sites", async () => {
  let list = [match("9", 3)];
  const hub = createLiveHub({ fetchLive: async () => list });
  await hub.tick();
  const config: Config = {
    port: 0, databaseUrl: "postgres://unused", dbPoolMax: 1, jwtSecret: "j".repeat(32), otpSecret: "o".repeat(32),
    corsOrigins: ["https://livematch.co"], defaultCountry: "IN", otpDelivery: "console",
  };
  const app = await buildApp({ config, db: {} as Db, logger: false, live: hub });
  await app.listen({ port: 0, host: "127.0.0.1" });
  const { port } = app.server.address() as AddressInfo;

  let body = "";
  const res = await new Promise<import("node:http").IncomingMessage>((resolve) =>
    get({ port, path: "/v1/live/stream", headers: { origin: "https://livematch.co" } }, resolve),
  );
  res.setEncoding("utf8");
  const until = (text: string) =>
    new Promise<void>((resolve) => {
      const check = () => body.includes(text) && (res.off("data", onData), resolve());
      const onData = (chunk: string) => ((body += chunk), check());
      res.on("data", onData);
      check();
    });

  assert.equal(res.headers["content-type"], "text/event-stream");
  assert.equal(res.headers["access-control-allow-origin"], "https://livematch.co");
  await until("event: snapshot");
  assert.match(body, /"o":3/);

  list = [match("9", 4)];
  await hub.tick();
  await until("event: patch");
  assert.match(body.slice(body.indexOf("event: patch")), /"o":4/);
  assert.equal(hub.clientCount(), 1);

  await app.close(); // must not hang on the open stream
  assert.equal(hub.clientCount(), 0);
});
