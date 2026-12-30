import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { encodeFile, pairFiles, parseFile } from "../src/exchange.js";
import {
  asHtml,
  canonicalDoi,
  cleanURL,
  doiList,
  peopleOf,
  readingList,
  refFromCsl,
  toCsl,
  toRecords,
} from "../src/references.js";
import { formatCitations } from "../src/citeEngine.js";
import { markPosition, noteBlocks, noteTarget } from "../src/excerpts.js";

const bib = `@article{privatekey,
title = {{Lamp} control for reading},
author = {Rivera, Ana M. and Lee, Sam},
year = {2024},
journal = {Example Journal},
volume = {6},number = {3},pages = {10--17},
keywords = {Reading,Lighting},
doi = {10.0000/lamp.test},
file = {Full Text PDF:files/2/paper.pdf:application/pdf},
note = {private note}
}`;
const p = {
  ...parseFile(bib)[0].entry,
  id: "private-id",
  project: "private-class",
  name: "private-label",
  repo: "https://example.org/private-code",
  pages: 72,
  alsoIn: ["private-other"],
  milestone: { change: "private idea" },
  url: "https://example.org/preprint?code=private",
};
const local = (name) =>
  readFile(new URL("../public/csl/" + name, import.meta.url), "utf8");
test("structured author names and publication pages survive the import", () => {
  assert.equal(p.title, "Lamp control for reading");
  assert.equal(p.venue, "Example Journal");
  assert.equal(p.issue, "3");
  assert.equal(p.authors, "Ana M. Rivera; Sam Lee");
  assert.deepEqual(p.tags, ["Reading", "Lighting"]);
  assert.deepEqual(p.creators, [
    { given: "Ana M.", family: "Rivera" },
    { family: "Lee", given: "Sam" },
  ]);
  assert.equal(toCsl(p).page, "10-17");
  assert.equal(toCsl({ ...p, citationPages: "" }).page, undefined);
  assert.equal(p.file, undefined);
  assert.equal(p.note, undefined);
});
test("RIS handles repeated authors, tags and page ranges without imported paths", () => {
  const raw = `TY  - JOUR
TI  - Test
AU  - Schmidt, Pat
AU  - Light, Dana
SP  - 7
EP  - 12
KW  - A
KW  - B
PY  - 2021/01/15
L1  - file:///private/room%20light.pdf
N1  - PRIVATE
ER  -
`;
  const [record] = parseFile("\ufeff" + raw.replaceAll("\n", "\r\n"));
  assert.equal(record.file, "room light.pdf");
  assert.equal(record.entry.authors, "Pat Schmidt; Dana Light");
  assert.equal(record.entry.citationPages, "7-12");
  assert.deepEqual(record.entry.tags, ["A", "B"]);
  assert.doesNotMatch(JSON.stringify(record.entry), /private/i);
});
test("a group byline survives exchange without initials or splitting at and", () => {
  const authors = "Light and Life Group";
  const group = {
    title: "An example",
    authors,
    creators: [{ literal: authors }],
    year: "2025",
  };
  for (const format of ["bibtex", "ris", "json"]) {
    const [result] = parseFile(encodeFile([group], format));
    assert.equal(result.entry.authors, authors);
    assert.equal(toCsl(result.entry).author.length, 1);
    assert.equal(toCsl(result.entry).author[0].given, undefined);
  }
});
test("CSL JSON only maps whitelisted fields and preserves institutional authors", () => {
  const [r] = parseFile(
    JSON.stringify([
      {
        id: "private-key",
        title: "光照",
        author: [{ literal: "照明小组", private: "me" }],
        type: "paper-conference",
        keyword: "灯光；阅读",
        issued: { "date-parts": [[2023, 4, 1]] },
        URL: "file:///private",
        note: "secret",
        attachment: "/private",
      },
    ]),
  );
  assert.deepEqual(r.entry.tags, ["灯光", "阅读"]);
  assert.equal(r.entry.authors, "照明小组");
  assert.equal(r.entry.year, "2023");
  assert.equal(toCsl(r.entry).type, "paper-conference");
  assert.deepEqual(toCsl(r.entry).author, [{ literal: "照明小组" }]);
  assert.doesNotMatch(JSON.stringify(r), /private|secret/);
  assert.equal(refFromCsl({ title: "X", type: "other" }).entryType, "document");
});
test("reject unrecognized input and limit batch size", () => {
  for (const text of [
    "",
    "https://example.org/paper",
    "not a reference",
    "[]",
    "[{}]",
    '{"title": {}}',
    JSON.stringify(Array(1001).fill({ title: "Test" })),
  ])
    assert.throws(() => parseFile(text));
});
test("attachment hints never resolve paths, ambiguous names remain unmatched", () => {
  const rows = parseFile(bib);
  const file = { name: "Paper.PDF" };
  assert.equal(rows[0].file, "paper.pdf");
  assert.deepEqual(pairFiles(rows, [file]), [file]);
  assert.deepEqual(pairFiles(rows, [file, { ...file }]), [null]);
  assert.deepEqual(pairFiles([...rows, ...rows], [file]), [null, null]);
  assert.deepEqual(pairFiles(rows, [{ name: "other.pdf" }]), [null]);
});
test("identifiers are normalized, deduplicated and bounded before online queries", () => {
  assert.equal(canonicalDoi(" DOI:10.0000/TEST "), "10.0000/test");
  assert.deepEqual(
    doiList("https://doi.org/10.0000/abc\ndoi: 10.0000/ABC\n10.0000/second"),
    ["10.0000/abc", "10.0000/second"],
  );
  assert.throws(() => doiList("10.0000/abc\nan abstract"));
  assert.throws(() =>
    doiList(Array.from({ length: 51 }, (_, i) => "10.0000/" + i).join("\n")),
  );
});
test("legacy creator strings support explicit separators as well as comma-separated full names", () => {
  assert.deepEqual(peopleOf({ authors: "Lee, Sam; Rivera, Ana" }), [
    { given: "Sam", family: "Lee" },
    { family: "Rivera", given: "Ana" },
  ]);
  assert.deepEqual(peopleOf({ authors: "Sam Lee, Ana Rivera" }), [
    { given: "Sam", family: "Lee" },
    { family: "Rivera", given: "Ana" },
  ]);
  assert.deepEqual(peopleOf({ authors: "林山，李六" }), [
    { literal: "林山" },
    { literal: "李六" },
  ]);
  assert.deepEqual(peopleOf({ authors: "Lee, Sam" }), [
    { family: "Lee", given: "Sam" },
  ]);
  assert.deepEqual(
    toRecords([p, p, p]).map((v) => v.id),
    ["Rivera2024", "Rivera2024_2", "Rivera2024_3"],
  );
});
for (const type of ["ris", "bibtex", "json"])
  test(
    type + " round trip keeps citation data, excluding local metadata",
    () => {
      const data = encodeFile([p], type);
      assert.doesNotMatch(
        data,
        /private|Reading,Lighting|private-id|paper\.pdf|note|attachment/i,
      );
      const [record] = parseFile(data);
      for (const key of [
        "title",
        "venue",
        "doi",
        "year",
        "authors",
        "volume",
        "issue",
        "citationPages",
        "entryType",
      ])
        assert.equal(record.entry[key], p[key], key);
    },
  );
test("sharing never includes notes, links or ink implicitly", () => {
  const marked = {
    ...p,
    title: '<img src=x onerror="alert(1)"> & "title"',
    authors: "A",
  };
  const hidden = {
    text: "edited quote",
    comment: "private comment",
    page: 2,
    id: "private-marker",
    rects: [[1, 2, 3, 4]],
  };
  const bare = asHtml(readingList([marked], new Map()));
  assert.match(bare, /&lt;img/);
  assert.doesNotMatch(
    bare,
    /<img|<script|edited quote|private|Lighting|file:|127\.0\.0\.1/,
  );
  assert.match(bare, /10\.0000\/lamp\.test/);
  const m = new Map([[p.id, [hidden]]]);
  const quotes = asHtml(readingList([marked], m));
  assert.match(quotes, /edited quote/);
  assert.doesNotMatch(quotes, /private|rects/);
  assert.match(asHtml(readingList([marked], m, true)), /private comment/);
});
test("no protocol handlers, private addresses or signed query strings in exports", () => {
  for (const bad of [
    "file:///private/paper.pdf",
    "javascript:confirm(1)",
    "http://10.0.0.3/api",
    "https://person:secret@example.com/",
    "http://localhost:8726",
    "http://my.internal/file",
    "//bad.site",
    "http://[::1]/",
  ])
    assert.equal(cleanURL(bad), "");
  assert.equal(
    cleanURL("https://example.org/a?a=1#abc"),
    "https://example.org/a",
  );
});
test("all three CSL styles run offline, with page locators and local numbering", async () => {
  const second = {
    ...p,
    title: "Another approach",
    year: 2021,
    doi: "10.0000/lamp.two",
    creators: [{ family: "Zhou", given: "Lin" }],
  };
  const apa = await formatCitations([second], "apa", "en-US", "7", local);
  assert.equal(apa.inline, "(Zhou, 2021, p. 7)");
  assert.match(apa.entries[0], /10\.0000\/lamp\.two/);
  const ieee = await formatCitations(
    [p, second],
    "ieee",
    "en-US",
    undefined,
    local,
  );
  assert.match(ieee.entries[0], /^\[1\] A\. M\. Rivera/);
  assert.match(ieee.entries[1], /^\[2\] L\. Zhou/);
  const gb = await formatCitations([p], "gb", "zh-CN", 3, local);
  assert.match(gb.entries[0], /RIVERA/);
  assert.match(gb.inline, /3/);
  await assert.rejects(
    formatCitations([p], "../invalid", "en-US", undefined, local),
  );
});
test("note blocks preserve literal text and point to marks without adding duplicates", () => {
  const a = {
    page: 2,
    id: "ann-01",
    text: "<img src='x'>",
    comment: "My text",
    rects: [[80, 191, 800, 21]],
  };
  const b = { page: 1, id: "ann-02", points: [[200, 220]] };
  const nodes = noteBlocks({}, [a, b, a], p);
  assert.equal(nodes.length, 3);
  assert.equal(nodes[1].content[0].content[0].text, a.text);
  assert.equal(nodes[2].content[0].text, a.comment);
  const href = nodes[1].content[0].content.at(-1).marks[0].attrs.href;
  assert.deepEqual(noteTarget(href), { id: p.id, page: 2, mark: a.id });
  assert.equal(noteTarget("https://example.org/" + href), null);
  assert.deepEqual(noteBlocks({ content: nodes }, [a, b], p), []);
  assert.deepEqual(markPosition(a).box, [0.08, 0.191, 0.8, 0.021]);
  assert.deepEqual(markPosition(b).box, [0.2, 0.22, 0.02, 0.02]);
});
