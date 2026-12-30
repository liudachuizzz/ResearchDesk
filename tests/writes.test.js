import test from "node:test";
import assert from "node:assert/strict";
import { createWrites } from "../src/writes.js";

test("coalesces image notes and serves the draft on rapid navigation", async () => {
  const sent = [];
  const queue = createWrites(
    async (k, v) => sent.push(v),
    () => {},
    assert.fail,
    800,
  );
  for (let i = 0; i < 80; i++) queue.put("note", i, { delayed: true });
  const saved = queue.put("note", "last", { delayed: true });
  assert.equal(await queue.read("note", assert.fail), "last");
  queue.flush();
  assert.equal(await saved, true);
  assert.deepEqual(sent, ["last"]);
  assert.equal(await queue.read("note", async () => 42), 42);
});

test("retry retains both an in-flight paper patch and a newer page", async () => {
  let reject, latest;
  const sent = [],
    errors = [];
  const queue = createWrites(
    (k, v) => {
      sent.push(v);
      if (sent.length === 1)
        return new Promise((_, r) => {
          reject = r;
        });
    },
    (s) => (latest = s),
    (e) => errors.push(e.message),
  );
  const first = queue.put(
    "paper",
    { title: "新标题", page: 1 },
    { partial: true },
  );
  queue.put("paper", { page: 5 }, { partial: true });
  reject(new Error("offline"));
  assert.equal(await first, false);
  assert.deepEqual(errors, ["offline"]);
  assert.deepEqual(latest, { pending: 0, failed: 1 });
  queue.retry();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(sent, [
    { title: "新标题", page: 1 },
    { title: "新标题", page: 5 },
  ]);
  assert.deepEqual(latest, { pending: 0, failed: 0 });
});

test("desktop close drains delayed writes, detects failures and supports retry", async () => {
  const values = [];
  let offline = true;
  const queue = createWrites(
    async (key, value) => {
      if (offline) throw Error("offline");
      values.push(value);
    },
    () => {},
    () => {},
    1000,
  );
  queue.put("note", "saved before closing", { delayed: true });
  assert.equal(await queue.drain(), false);
  offline = false;
  queue.retry();
  queue.put("page", 42, { delayed: true });
  assert.equal(await queue.drain(), true);
  assert.deepEqual(values, ["saved before closing", 42]);
});

test("a slower first response cannot overwrite new edits", async () => {
  let release;
  const sent = [];
  const queue = createWrites(
    async (k, v) => {
      sent.push(v);
      if (sent.length === 1)
        await new Promise((r) => {
          release = r;
        });
    },
    () => {},
    assert.fail,
  );
  queue.put("a", "A");
  queue.put("a", "B");
  const last = queue.put("a", "C");
  release();
  assert.equal(await last, true);
  assert.deepEqual(sent, ["A", "C"]);
});
