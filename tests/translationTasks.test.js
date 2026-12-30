import test from "node:test";
import assert from "node:assert/strict";
import {
  createTranslationTasks,
  remainingPages,
} from "../src/translationTasks.js";

test("prioritize current page and diagrams without replacing whole-page edits", () => {
  const doc = {
    texts: [1, 2, 3, 4, 5, 6].map((page) => ({ page })),
    translations: {
      2: { parts: [], layoutVersion: 2, complete: true },
      3: { parts: [{ id: "b1", target: "old" }] },
      4: { text: "handwritten" },
      5: { parts: [], layoutVersion: 2, complete: false },
    },
  };
  assert.deepEqual(remainingPages(doc, 5), [5, 1, 3, 6]);
});

test("translation follows the selected model and reaches a reopened reader", async () => {
  const tasks = createTranslationTasks();
  const saved = [],
    calls = [],
    status = [];
  const route = { model: "chosen", effort: "low" };
  const unwatch = tasks.watch("draft", () =>
    assert.fail("reader already closed"),
  );
  const unsubscribe = tasks.subscribe(() =>
    status.push(tasks.get("draft")?.page),
  );
  const { promise, resolve } = Promise.withResolvers();
  const run = tasks.run(
    "draft",
    [{ page: 2 }, { page: 1, old: { text: "first" } }],
    { provider: route },
    async (request) => {
      calls.push(request);
      await promise;
      return { complete: true, text: "translated" };
    },
  );
  route.model = "different";
  unwatch();
  tasks.watch("other", () => assert.fail("wrong paper"));
  tasks.watch("draft", (page, value) => saved.push([page, value.text]));
  await assert.rejects(
    tasks.run("draft", [{ page: 1 }], {}, () => {}),
    /正在翻译/,
  );
  resolve();
  assert.deepEqual(await run, { incomplete: [], stopped: false });
  assert.equal(calls[1].provider.model, "chosen");
  assert.deepEqual(calls[1].previous, { text: "first" });
  assert.deepEqual(saved, [
    [2, "translated"],
    [1, "translated"],
  ]);
  assert.deepEqual(status, [2, 1, undefined]);
  unsubscribe();
  assert.deepEqual(tasks.snapshot(), []);
});

test("stop keeps the in-flight page but does not start another request", async () => {
  const jobs = createTranslationTasks(),
    seen = [],
    targets = [{ page: 3 }, { page: 1 }];
  jobs.watch("p", (page) => seen.push(page));
  const result = await jobs.run("p", targets, {}, async () => {
    jobs.stop("p");
    return { complete: true };
  });
  assert.deepEqual(seen, [3]);
  assert.equal(result.stopped, true);
  assert.deepEqual(jobs.snapshot(), []);
});

test("skip an unreadable page but stop on a conflicting correction or a failed account", async () => {
  const jobs = createTranslationTasks(),
    pages = [1, 2, 3].map((page) => ({ page }));
  const fail = (status) => Object.assign(Error("failed"), { status });
  const result = await jobs.run("p", pages, {}, async ({ page }) => {
    if (page === 1) throw fail(422);
    return { complete: page === 3 };
  });
  assert.deepEqual(result.incomplete, [1, 2]);
  for (const code of [409, 401, 429, 500]) {
    let requests = 0;
    await assert.rejects(
      jobs.run("p", pages, {}, async () => {
        requests++;
        throw fail(code);
      }),
      { status: code },
    );
    assert.equal(requests, 1);
    assert.equal(jobs.snapshot().length, 0);
  }
});

test("only old machine output may be upgraded in a batch", () => {
  const doc = {
    texts: [1, 2, 3].map((page) => ({ page })),
    translations: {
      1: { text: "previous", source: "sample", missing: [] },
      2: { text: "manual", source: "edited", missing: [] },
      3: { text: "unknown" },
    },
  };
  assert.deepEqual(remainingPages(doc, 2), [1]);
});
