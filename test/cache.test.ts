import assert from "node:assert/strict";
import { test } from "node:test";
import { createCache } from "../src/cricket/cache.ts";

const life = { revalidate: 10, expire: 60 };

function setup() {
  let t = 0;
  const cached = createCache(() => t);
  let calls = 0;
  let fail = false;
  const fetch = async () => {
    calls++;
    if (fail) throw new Error("provider down");
    return `v${calls}`;
  };
  return {
    get: () => cached("k", fetch, life),
    advance: (s: number) => void (t += s * 1000),
    calls: () => calls,
    failNext: (f: boolean) => void (fail = f),
    tick: () => new Promise((r) => setImmediate(r)),
  };
}

test("fresh values are served without refetching", async () => {
  const c = setup();
  assert.equal(await c.get(), "v1");
  c.advance(5);
  assert.equal(await c.get(), "v1");
  assert.equal(c.calls(), 1);
});

test("stale values are served at once and refreshed in the background", async () => {
  const c = setup();
  await c.get();
  c.advance(11);
  assert.equal(await c.get(), "v1");
  await c.tick();
  assert.equal(c.calls(), 2);
  assert.equal(await c.get(), "v2");
});

test("expired values are refetched before answering", async () => {
  const c = setup();
  await c.get();
  c.advance(61);
  assert.equal(await c.get(), "v2");
});

test("failures are not cached: the last good value is served, even past its expiry, and the provider is asked again a minute later", async () => {
  const c = setup();
  await c.get();
  c.advance(11);
  c.failNext(true);
  assert.equal(await c.get(), "v1");
  await c.tick();
  const afterFailure = c.calls();
  assert.equal(await c.get(), "v1");
  assert.equal(c.calls(), afterFailure, "no new fetch within the retry minute");
  c.advance(120);
  assert.equal(await c.get(), "v1");
  c.failNext(false);
  c.advance(61);
  assert.match(await c.get(), /^v\d+$/);
  assert.notEqual(await c.get(), "v1");
});

test("a first fetch that fails with nothing saved is still an error", async () => {
  const c = setup();
  c.failNext(true);
  await assert.rejects(c.get(), /provider down/);
});

test("concurrent misses share one fetch", async () => {
  const c = setup();
  const [a, b] = await Promise.all([c.get(), c.get()]);
  assert.equal(a, b);
  assert.equal(c.calls(), 1);
});

test("the lifetime can depend on the value", async () => {
  let t = 0;
  const cached = createCache(() => t);
  let n = 0;
  const get = () => cached("m", async () => ({ ended: true, n: ++n }), (v) => (v.ended ? { revalidate: 100, expire: 200 } : life));
  await get();
  t += 50_000;
  assert.equal((await get()).n, 1);
});

test("a value the caller marks as outdated is fetched again right away", async () => {
  let calls = 0;
  let t = 0;
  const cached = createCache(() => t);
  const fetch = async () => `v${++calls}`;
  const old = () => true;
  assert.equal(await cached("k", fetch, life), "v1");
  assert.equal(await cached("k", fetch, life, () => false), "v1");
  t += 1000;
  assert.equal(await cached("k", fetch, life, old), "v1", "not again within 3 s");
  t += 2000;
  assert.equal(await cached("k", fetch, life, old), "v2");
});

// The database shelf, with an in-memory stand-in for Postgres.
function withStore(saved: Record<string, { value: unknown; at: number }> = {}) {
  let t = 1_000_000;
  const rows = new Map(Object.entries(saved));
  let reads = 0;
  let broken = false;
  const store = {
    get: async (key: string) => {
      reads++;
      if (broken) throw new Error("db down");
      return rows.get(key) ?? null;
    },
    set: async (key: string, value: unknown, at: number) => {
      if (broken) throw new Error("db down");
      rows.set(key, { value, at });
    },
  };
  const cached = createCache(() => t, () => store);
  let calls = 0;
  let fail = false;
  const fetch = async () => {
    calls++;
    if (fail) throw new Error("provider down");
    return `fresh${calls}`;
  };
  return {
    get: () => cached("k", fetch, life),
    rows, now: () => t, advance: (s: number) => void (t += s * 1000),
    calls: () => calls, reads: () => reads,
    failNext: (f: boolean) => void (fail = f), breakDb: () => void (broken = true),
    tick: () => new Promise((r) => setImmediate(r)),
  };
}

test("after a restart, a fresh saved value is served without asking the provider", async () => {
  const c = withStore({ k: { value: "saved", at: 1_000_000 - 5_000 } });
  assert.equal(await c.get(), "saved");
  assert.equal(await c.get(), "saved");
  assert.equal(c.calls(), 0);
  assert.equal(c.reads(), 1, "the database is read once, then memory serves");
});

test("a fetched value is saved to the database", async () => {
  const c = withStore();
  assert.equal(await c.get(), "fresh1");
  await c.tick();
  assert.equal(c.rows.get("k")?.value, "fresh1");
});

test("an old saved value is refreshed; if the provider refuses, the saved value is served", async () => {
  const c = withStore({ k: { value: "saved", at: 1_000_000 - 3_600_000 } });
  c.failNext(true);
  assert.equal(await c.get(), "saved");
  assert.equal(c.calls(), 1);
  c.failNext(false);
  c.advance(61);
  assert.equal(await c.get(), "fresh2");
});

test("a broken database never breaks the cache", async () => {
  const c = withStore();
  c.breakDb();
  assert.equal(await c.get(), "fresh1");
  await c.tick();
  assert.equal(await c.get(), "fresh1");
});
