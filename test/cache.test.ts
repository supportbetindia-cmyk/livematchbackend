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
  assert.equal(await c.get(), "v1"); // old value, no waiting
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

test("failures are not cached: the last good value stays until it expires", async () => {
  const c = setup();
  await c.get();
  c.advance(11);
  c.failNext(true);
  assert.equal(await c.get(), "v1"); // background refresh fails quietly
  await c.tick();
  assert.equal(await c.get(), "v1");
  c.advance(60);
  await assert.rejects(c.get(), /provider down/); // expired and still failing: the error surfaces
  c.failNext(false);
  assert.match(await c.get(), /^v\d+$/); // and nothing bad was cached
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
  t += 50_000; // past the default 10s, but inside the value's own 100s
  assert.equal((await get()).n, 1);
});
