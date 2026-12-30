import assert from "node:assert/strict";
import test from "node:test";
import { currentAI, effortKey, effortOptions } from "../src/modelRoute.js";

const profiles = [
  { id: "codex", kind: "codex", name: "local" },
  { id: "work", kind: "compatible", name: "work", model: "alpha" },
];

test("default leaves old requests unchanged and efforts stay with each account and model", () => {
  assert.deepEqual(currentAI({}, profiles).route, {
    account: "codex",
    model: "",
  });
  const ai = {
    account: "codex",
    models: { codex: "alpha" },
    efforts: {
      [effortKey("codex", "alpha")]: "medium",
      [effortKey("codex", "beta")]: "high",
      [effortKey("work", "alpha")]: "low",
    },
  };
  const snapshot = currentAI({ ai }, profiles);
  assert.match(snapshot.provider, /推理中/);
  ai.models.codex = "beta";
  assert.equal(currentAI({ ai }, profiles).route.effort, "high");
  ai.account = "work";
  assert.equal(currentAI({ ai }, profiles).route.effort, "low");
  assert.equal(snapshot.route.effort, "medium");
  ai.models.work = "beta";
  assert.equal(currentAI({ ai }, profiles).route.effort, undefined);
});

test("the picker distinguishes explicit supported levels, missing metadata and locked defaults", () => {
  const data = {
    models: [
      {
        id: "default",
        default: true,
        efforts: ["low", "medium", "high", "xhigh"],
        defaultEffort: "medium",
      },
      { id: "other", efforts: ["high", "future"], defaultEffort: "high" },
      { id: "fixed", efforts: [] },
    ],
  };
  const levels = effortOptions(data, "", "codex");
  assert.deepEqual(levels.levels, ["low", "medium", "high", "xhigh"]);
  assert.equal(levels.defaultLabel, "默认 · 中");
  assert.deepEqual(effortOptions(data, "other", "codex").levels, ["high"]);
  assert.deepEqual(effortOptions(data, "fixed", "codex").levels, []);
  assert.deepEqual(effortOptions(data, "manual", "compatible").levels, [
    "low",
    "medium",
    "high",
  ]);
  assert.equal(effortOptions(undefined, "manual", "compatible").known, false);
});

test("text-only models and local-only preferences suppress figure uploads", () => {
  const ai = {
    account: "codex",
    models: { codex: "light" },
    textOnly: effortKey("codex", "light"),
  };
  const data = { models: [{ id: "light", vision: false }] };
  assert.equal(effortOptions(data, "light", "codex").vision, false);
  assert.equal(currentAI({ ai }, profiles).allowCrops, false);
  ai.models.codex = "other";
  assert.equal(currentAI({ ai }, profiles).allowCrops, true);
  assert.equal(
    currentAI({ ai, figureCrops: false }, profiles).allowCrops,
    false,
  );
});
