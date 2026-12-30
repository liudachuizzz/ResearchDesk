import test from "node:test";
import assert from "node:assert/strict";
import {
  graphSlice,
  autoPositions,
  timelineText,
  matches,
  yearFor,
  track,
} from "../src/literature.js";
const nodes = ["a", "b", "c", "d", "e"].map((id, n) => ({
  id,
  name: "Draft " + id.toUpperCase(),
  title: "A fixture for " + id,
  year: 2021 + n,
  source: "https://example.org/" + id,
  tags: n === 1 ? ["Sensors"] : [],
  milestone: {
    early: 2020 + n,
    track: "Lighting",
    change: "Reading " + n,
    metrics: "Value 12.50",
    page: 8,
  },
}));
const edges = [
  ["a", "b", "method"],
  ["b", "c", "method"],
  ["a", "d", "data"],
  ["b", "d", "compare"],
  ["d", "e", "task"],
].map(([source, target, kind], i) => ({
  id: "edge" + i,
  source,
  target,
  kind,
  label: kind,
  why: "Example only",
}));
const find = (id) => nodes.find((n) => n.id === id);
test("years, tags, and study details are searchable without subject-specific rules", () => {
  assert.equal(yearFor(find("b"), true), "2021");
  assert.equal(yearFor(find("b"), false), "2022");
  assert.equal(track(find("b")), "Lighting");
  assert.ok(matches(find("b"), " sensors "));
  assert.ok(matches(find("b"), "Reading 1"));
  assert.equal(matches(find("a"), "sensors"), false);
});
test("focus retains direct neighbours only; an unconnected paper stays visible", () => {
  const g = graphSlice(nodes, edges, "b", true, "", "");
  assert.ok(g.edges.every((e) => e.source === "b" || e.target === "b"));
  assert.ok(g.nodes.some((n) => n.id === "c"));
  const solo = { id: "draft", name: "Draft" };
  assert.deepEqual(
    graphSlice([...nodes, solo], edges, "draft", true, "", "").nodes,
    [solo],
  );
});
test("method filter contains no comparison, data or isolated paper", () => {
  const g = graphSlice(nodes, edges, "d", false, "method", "");
  assert.equal(g.edges.length, 2);
  assert.ok(!g.nodes.some((n) => n.id === "d"));
  const positions = autoPositions(g.nodes, g.edges, "d", false);
  for (const e of g.edges)
    assert.ok(positions[e.source].x < positions[e.target].x);
});
test("overview and all focal arrangements have distinct positions, even with a cycle", () => {
  const links = [...edges, { source: "c", target: "a", kind: "idea" }];
  for (const n of nodes)
    for (const near of [true, false]) {
      const g = graphSlice(nodes, links, n.id, near, "", "");
      const pos = autoPositions(g.nodes, g.edges, n.id, near);
      assert.equal(
        new Set(g.nodes.map((x) => JSON.stringify(pos[x.id]))).size,
        g.nodes.length,
      );
    }
});
test("Markdown keeps table provenance and external references to filtered-out papers", () => {
  const md = timelineText(
    { abbr: "Examples" },
    [find("b")],
    nodes,
    edges,
    true,
  );
  assert.match(md, /Draft A → Draft B/);
  assert.match(md, /12\.50/);
  assert.match(md, /PDF 第 8 页/);
  assert.match(md, /example\.org/);
});
