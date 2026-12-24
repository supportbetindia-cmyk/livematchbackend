import assert from "node:assert/strict";
import { test } from "node:test";
import { createStore } from "../src/cricket/store.ts";
import { startTestDb } from "./setup.ts";

test("the Postgres store saves, overwrites, reads back and prunes cache entries", async () => {
  const { db, stop } = await startTestDb(54390);
  try {
    const store = createStore(db);
    assert.equal(await store.get("match:1"), null);

    const at = Date.parse("2026-12-21T10:00:00Z");
    await store.set("match:1", { id: "1", score: [{ r: 180, w: 6 }], gone: undefined }, at);
    assert.deepEqual(await store.get("match:1"), { value: { id: "1", score: [{ r: 180, w: 6 }] }, at });

    await store.set("match:1", null, at + 1000); // "not found" is cached too
    assert.deepEqual(await store.get("match:1"), { value: null, at: at + 1000 });

    await store.set("old", "x", Date.now() - 61 * 86_400_000);
    await store.set("recent", "y", Date.now());
    assert.equal(await store.prune(), 1, "only the entry unused for over 60 days is deleted");
    assert.equal(await store.get("old"), null);
    assert.equal((await store.get("recent"))?.value, "y");
  } finally {
    await stop();
  }
});
