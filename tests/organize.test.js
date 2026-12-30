import test from "node:test";
import assert from "node:assert/strict";
import {
  comparePapers,
  emptyFilter,
  facets,
  filterPapers,
  findAnnotations,
  folderTree,
  removeFolder,
  selectItems,
  setMembership,
} from "../src/organize.js";
const shelves = [
  { id: "a", name: "A", parent: "", ids: ["one"] },
  { id: "b", name: "B", parent: "a", ids: ["one", "two"] },
  { id: "c", name: "C", parent: "b", ids: ["three"] },
];
const papers = [
  {
    id: "one",
    title: "First paper",
    year: 2019,
    starred: true,
    status: "reading",
    tags: ["x", "test"],
  },
  {
    id: "two",
    title: "Second paper",
    year: 2024,
    starred: true,
    status: "done",
    tags: ["x"],
    available: true,
  },
  {
    id: "three",
    title: "Third paper",
    year: 2020,
    status: "reading",
    tags: ["x", "test"],
  },
  { id: "four", title: "Last paper", status: "unread", tags: ["z"] },
];
const ui = {
  marks_one: [{ text: "local quote", page: 2, comment: "Amber lamps" }],
};
const tree = folderTree(shelves);
const { groups, tags } = facets(papers, tree, ui);
test("children are counted once even when papers are in multiple folders", () => {
  assert.deepEqual(
    tree.map((x) => [x.depth, x.included.size]),
    [
      [0, 3],
      [1, 3],
      [2, 1],
    ],
  );
  assert.deepEqual([...groups.loose], ["four"]);
  assert.deepEqual([...groups.marked], ["one"]);
  assert.deepEqual(tags, [
    ["x", 3],
    ["test", 2],
    ["z", 1],
  ]);
});
test("membership changes leave other collections and originals intact", () => {
  const updated = setMembership(shelves, "b", ["three", "two"], true);
  assert.deepEqual(updated[1].ids, ["one", "two", "three"]);
  assert.deepEqual(setMembership(updated, "b", ["one", "two"], false)[1].ids, [
    "three",
  ]);
  assert.deepEqual(shelves[1].ids, ["one", "two"]);
  const lifted = removeFolder(shelves, "b");
  assert.deepEqual(lifted[1], { ...shelves[2], parent: "a" });
  assert.deepEqual(lifted[0].ids, ["one"]);
});
test("progress, favorite status, folder, tags and keywords intersect and re-evaluate", () => {
  const saved = {
    ...emptyFilter,
    shelf: "a",
    mode: "star",
    progress: "reading",
    tags: ["x", "test"],
  };
  const filter = (list) =>
    filterPapers(list, saved, facets(list, tree, ui).groups, tree, "paper").map(
      (p) => p.id,
    );
  assert.deepEqual(filter(papers), ["one"]);
  assert.deepEqual(filter(papers.map((p) => ({ ...p, starred: true }))), [
    "one",
    "three",
  ]);
  assert.deepEqual(
    filterPapers(papers, { ...saved, shelf: "absent" }, groups, tree, ""),
    [],
  );
});
test("finds annotation text and private comments in the selected topic", () => {
  const notes = findAnnotations(papers, ui, "aMBEr");
  assert.equal(notes.get("one").page, 2);
  assert.equal(findAnnotations(papers.slice(1), ui, "local quote").size, 0);
  assert.equal(findAnnotations(papers, ui, "").size, 0);
  assert.deepEqual(
    filterPapers(papers, emptyFilter, groups, tree, "amber", notes),
    [papers[0]],
  );
});
test("range selection uses visible order, sorting leaves undated records last", () => {
  const sorted = [...papers].sort(
    comparePapers({ column: "year", direction: -1 }),
  );
  assert.deepEqual(
    sorted.map((x) => x.id),
    ["two", "three", "one", "four"],
  );
  const checked = selectItems(new Set(["two"]), sorted, "one", "two", true);
  assert.deepEqual([...checked], ["two", "three", "one"]);
  assert.deepEqual(
    [...selectItems(checked, sorted, "three", "one", true)],
    ["two"],
  );
  assert.deepEqual(
    [...selectItems(new Set(), sorted, "three", "missing", true)],
    ["three"],
  );
});
