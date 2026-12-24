import assert from "node:assert/strict";
import { test } from "node:test";
import { createLimits } from "../src/cricket/limits.ts";

const response = (status: number, headers: Record<string, string> = {}) => ({ status, headers: new Headers(headers) });

const HOUR = 3_600_000;

function setup(options = {}) {
  let t = 500 * HOUR;
  const limits = createLimits({ now: () => t, ...options });
  return { limits, advance: (ms: number) => void (t += ms) };
}

test("a 429 pauses every call for Retry-After (60s when absent)", () => {
  const { limits, advance } = setup();
  limits.after(response(429, { "retry-after": "30" }));
  assert.throws(() => limits.before("fixtures", "worker"), /paused for 30s/);
  advance(30_000);
  limits.before("fixtures", "worker");

  limits.after(response(429));
  advance(59_000);
  assert.throws(() => limits.before("livescores", "worker"), /paused/);
  advance(1_000);
  limits.before("livescores", "worker");
});

test("low allowance refuses page calls but keeps live scores going", () => {
  const { limits, advance } = setup({ reserve: 20 });
  limits.after(response(200, { "x-ratelimit-remaining": "19" }));
  assert.throws(() => limits.before("fixtures", "web"), /kept for live scores/);
  limits.before("livescores", "worker");

  limits.after(response(200, { "x-ratelimit-remaining": "150" }));
  limits.before("fixtures", "web");

  limits.after(response(200, { "x-ratelimit-remaining": "5" }));
  advance(61_000);
  limits.before("fixtures", "web");
});

test("hourly ceiling per endpoint, independent endpoints, reset next hour", () => {
  const { limits, advance } = setup({ hourlyCeiling: 3 });
  for (let i = 0; i < 3; i++) limits.before("fixtures", "web");
  assert.throws(() => limits.before("fixtures", "web"), /hourly ceiling of 3/);
  limits.before("livescores", "web");
  advance(HOUR);
  limits.before("fixtures", "web");
});

test("page traffic using up its hourly budget doesn't block live work", () => {
  const { limits } = setup({ hourlyCeiling: 3 });
  for (let i = 0; i < 3; i++) limits.before("fixtures", "web");
  assert.throws(() => limits.before("fixtures", "web"), /hourly ceiling/);
  for (let i = 0; i < 3; i++) limits.before("fixtures", "worker");
  assert.throws(() => limits.before("fixtures", "worker"), /hourly ceiling/);
});

test("a paused endpoint refuses calls until the pause ends; other endpoints carry on", () => {
  let t = 0;
  const l = createLimits({ now: () => t });
  l.pause("fixtures", 300_000);
  assert.throws(() => l.before("fixtures", "web"), /paused/);
  l.before("livescores", "worker");
  t = 300_001;
  l.before("fixtures", "web");
});
