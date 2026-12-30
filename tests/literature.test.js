import test from "node:test";
import assert from "node:assert/strict";
import { sampleData } from "../src/sampleData.js";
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

test("demo opens with fresh paper notes, links and node positions", () => {
  const previous = sampleData();
  const clean = sampleData();
  previous.papers[0].milestone.change = "trial edit";
  previous.graph.positions.timer.x = 99;
  previous.graph.edges[0].label = "temporary";
  previous.graph.edges.pop();
  assert.deepEqual(sampleData(), clean);
  assert.notDeepEqual(previous, clean);
});

test("demo has fictional, connected records and no downloads or real identifiers", () => {
  const { papers, graph, project } = sampleData();
  const ids = new Set(papers.map((p) => p.id));
  assert.equal(ids.size, 5);
  assert.equal(graph.edges.length, 5);
  for (const p of papers) {
    assert.equal(p.project, project.id);
    assert.equal(p.venue, "虚构示例");
    assert.ok(!p.source && !p.url && !p.doi && !p.repo && !p.available);
    assert.ok(p.milestone.change && p.milestone.task && p.milestone.limits);
    assert.ok(yearFor(p, true) <= yearFor(p, false));
  }
  assert.deepEqual(
    new Set(graph.edges.flatMap((e) => [e.source, e.target])),
    ids,
  );
  const midpoints = new Set();
  for (const e of graph.edges) {
    const a = graph.positions[e.source],
      b = graph.positions[e.target];
    assert.ok(e.label && e.why && a.x < b.x);
    midpoints.add([a.x + b.x, a.y + b.y].join(","));
  }
  assert.equal(midpoints.size, graph.edges.length);
  assert.match(
    timelineText(project, papers, papers, graph.edges, false),
    /虚构示例/,
  );
});
