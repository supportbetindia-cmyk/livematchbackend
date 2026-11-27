// Error handling of the cricket data routes, without touching Sportmonks: there is no token in tests,
// so any route that needs the provider fails the way a real outage would.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { buildApp } from "../src/app.ts";
import type { Config } from "../src/config.ts";
import type { Db } from "../src/db.ts";

delete process.env.SPORTMONKS_API_TOKEN;

const config: Config = {
  port: 0,
  databaseUrl: "postgres://unused",
  dbPoolMax: 1,
  jwtSecret: "j".repeat(32),
  otpSecret: "o".repeat(32),
  corsOrigins: [],
  defaultCountry: "IN",
  otpDelivery: "console",
};
let app: Awaited<ReturnType<typeof buildApp>>;

before(async () => {
  app = await buildApp({ config, db: {} as Db, logger: false }); // these routes never touch the database
});
after(() => app.close());

const get = (url: string) => app.inject({ method: "GET", url });

test("a provider failure becomes 503 data_unavailable with Retry-After", async () => {
  const res = await get("/v1/teams");
  assert.equal(res.statusCode, 503);
  assert.equal(res.json().error.code, "data_unavailable");
  assert.equal(res.headers["retry-after"], "30");
});

test("bad ids are 404 without calling the provider", async () => {
  for (const url of ["/v1/match/abc", "/v1/series/12345678901", "/v1/players/-1", "/v1/news/not%20a%20slug"]) {
    const res = await get(url);
    assert.equal(res.statusCode, 404, url);
    assert.equal(res.json().error.code, "not_found", url);
  }
});
