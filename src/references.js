// Only these bibliographic fields can cross the library boundary.
export const types = {
  "article-journal": "期刊文章",
  "paper-conference": "会议论文",
  article: "预印本",
  book: "图书",
  chapter: "书籍章节",
  thesis: "学位论文",
  report: "报告",
  webpage: "网页",
  software: "软件",
  dataset: "数据集",
  standard: "标准",
  patent: "专利",
  manuscript: "手稿",
  "article-magazine": "杂志文章",
  "article-newspaper": "报纸文章",
  document: "其他文献",
};
export const canonicalDoi = (value) =>
  String(value || "")
    .trim()
    .replace(/^(https?:\/\/(dx\.)?doi\.org\/|doi:\s*)/i, "")
    .replace(/\/$/, "")
    .toLowerCase();
export const doiPattern = /^10\.\d{4,9}\/[^\s<>"?#]+$/i;
export function doiList(text) {
  const values = text
    .trim()
    .split(
      /(?:\r?\n|,\s*(?=(?:https?:\/\/|doi:|10\.))|[ \t]+(?=(?:https?:\/\/|doi:|10\.)))/i,
    )
    .map(canonicalDoi)
    .filter(Boolean);
  const unique = [...new Set(values)];
  if (
    !unique.length ||
    unique.length > 50 ||
    unique.some((v) => !doiPattern.test(v))
  )
    throw Error("请每行填写一个完整 DOI，最多 50 个。");
  return unique;
}

export function cleanField(value) {
  return ["number", "string"].includes(typeof value)
    ? String(value)
        .replace(/[\u0000-\u001f\u007f\s]+/g, " ")
        .trim()
    : "";
}

export function cleanURL(raw) {
  try {
    const u = new URL(raw);
    if (
      !/^https?:$/.test(u.protocol) ||
      u.username ||
      u.password ||
      !u.hostname.includes(".") ||
      /(^|\.)localhost$|\.local$|\.internal$|\.lan$|^\d+\.\d+\.\d+\.\d+$/i.test(
        u.hostname,
      )
    )
      return "";
    u.hash = "";
    u.search = "";
    return u.href;
  } catch {
    return "";
  }
}
export function nameText(n) {
  return (
    n.literal ||
    [
      n.given,
      n["dropping-particle"],
      n["non-dropping-particle"],
      n.family,
      n.suffix,
    ]
      .filter(Boolean)
      .join(" ")
  );
}
function cleanPerson(n) {
  if (typeof n === "string") return { literal: cleanField(n) };
  return Object.fromEntries(
    [
      "family",
      "given",
      "literal",
      "non-dropping-particle",
      "dropping-particle",
      "suffix",
    ]
      .map((k) => [k, cleanField(n?.[k])])
      .filter(([, s]) => s),
  );
}
export function refFromCsl(item) {
  const people = (Array.isArray(item?.author) ? item.author : [])
    .map(cleanPerson)
    .filter((n) => n.literal || n.family || n.given);
  const tags = (
    Array.isArray(item?.keyword) ? item.keyword : [item?.keyword]
  ).flatMap((x) =>
    cleanField(x)
      .split(/[,;，；]/)
      .map((t) => t.trim())
      .filter(Boolean),
  );
  const year =
    item?.issued?.["date-parts"]?.[0]?.[0] ??
    item?.issued?.raw ??
    item?.issued?.literal;
  const doi = canonicalDoi(cleanField(item?.DOI));
  return {
    title: cleanField(item?.title),
    authors: people.map(nameText).join("; "),
    creators: people,
    year: cleanField(year).match(/^[1-9]\d{3}/)?.[0] || "",
    entryType: Object.hasOwn(types, item?.type) ? item.type : "document",
    venue: cleanField(item?.["container-title"] || item?.["event-title"]),
    volume: cleanField(item?.volume),
    issue: cleanField(item?.issue),
    citationPages: cleanField(item?.page || item?.["article-number"]),
    publisher: cleanField(item?.publisher),
    place: cleanField(item?.["publisher-place"]),
    isbn: cleanField(item?.ISBN),
    doi: doiPattern.test(doi) ? doi : "",
    url: cleanURL(cleanField(item?.URL)),
    tags: [...new Set(tags)],
  };
}

// Older local records store one display string. Explicit separators support "Last, First" pairs.
export function peopleOf(p) {
  if (p.creators?.length) return p.creators.map(cleanPerson).filter(nameText);
  const line = (p.authors || "").trim();
  const parts = line.split(/\s*(?:[;；、，\n]|\s+and\s+)\s*/i).filter(Boolean);
  const comma = line.split(/,\s*/).filter(Boolean);
  const names =
    parts.length === 1 &&
    (comma.length > 2 ||
      (comma.length === 2 &&
        ((/\s/.test(comma[0]) && /\s/.test(comma[1])) ||
          comma.every((s) => /\p{Script=Han}/u.test(s)))))
      ? comma
      : parts;
  return names.map((x) => {
    if (/^\{.*\}$/.test(x)) return { literal: x.slice(1, -1) };
    if (x.includes(",")) {
      const [family, ...rest] = x.split(",");
      return { family: family.trim(), given: rest.join(" ").trim() };
    }
    const words = x.trim().split(/\s+/);
    if (words.length < 2 || /\p{Script=Han}/u.test(x))
      return { literal: x.trim() };
    const family = words.pop();
    return { family, given: words.join(" ") };
  });
}

export function shortSource(p, page) {
  const people = peopleOf(p),
    author = people[0]?.literal || people[0]?.family || p.name || p.title;
  return [
    author + (people.length > 1 ? " et al." : ""),
    p.year,
    page && "p. " + page,
  ]
    .filter(Boolean)
    .join(", ");
}

export function toCsl(p, index = 0) {
  const authors = peopleOf(p);
  const doi = canonicalDoi(p.doi);
  const type = Object.hasOwn(types, p.entryType)
    ? p.entryType
    : p.venue
      ? "article-journal"
      : "document";
  const record = { id: "ref" + (index + 1), type, title: cleanField(p.title) };
  if (authors.length) record.author = authors;
  if (/^[1-9]\d{3}$/.test(p.year))
    record.issued = { "date-parts": [[Number(p.year)]] };
  for (const [from, to] of Object.entries({
    venue: "container-title",
    volume: "volume",
    issue: "issue",
    citationPages: "page",
    publisher: "publisher",
    place: "publisher-place",
    isbn: "ISBN",
  })) {
    const v = cleanField(p[from]);
    if (v) record[to] = v;
  }
  if (doiPattern.test(doi)) record.DOI = doi;
  // Do not publish storage addresses, signed query strings or remote service URLs.
  const source = cleanURL(p.source) || cleanURL(p.url);
  if (!record.DOI && source) record.URL = source;
  return record;
}
export const safeLink = (item) =>
  item.DOI ? "https://doi.org/" + item.DOI : item.URL;
export function toRecords(papers) {
  const keys = new Set();
  return papers.map((p, i) => {
    const item = toCsl(p, i);
    const stem =
      ((item.author?.[0]?.family || item.author?.[0]?.literal || "ref")
        .normalize("NFKD")
        .replace(/[^a-z0-9]/gi, "")
        .slice(0, 28) || "ref") + (item.issued?.["date-parts"][0][0] || "");
    let id = stem,
      n = 1;
    while (keys.has(id.toLowerCase())) id = stem + "_" + ++n;
    keys.add(id.toLowerCase());
    return { ...item, id };
  });
}
const escape = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );

// The preview and file are both built from this explicit allowlist. No raw notes or internal links.
export function readingList(papers, marks, comments = false) {
  return papers.map((p, i) => {
    const item = toCsl(p, i);
    const venue = [
      item["container-title"],
      item.volume && item.volume + (item.issue ? "(" + item.issue + ")" : ""),
      item.page,
    ]
      .filter(Boolean)
      .join(", ");
    return {
      title: item.title,
      authors: (item.author || []).map(nameText).join(", "),
      details: [p.year && item.issued ? p.year : "", venue, item.publisher]
        .filter(Boolean)
        .join(" · "),
      url: safeLink(item),
      quotes: (marks.get(p.id) || []).map((m) => ({
        text: m.text,
        page: m.page,
        comment: comments ? m.comment || "" : "",
      })),
    };
  });
}

export function asHtml(list, english = false) {
  const title = english ? "Reading list" : "阅读清单";
  return `<!doctype html><html lang="${english ? "en" : "zh-CN"}"><meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>${title}</title>
<style>body{margin:4rem auto;max-width:48rem;padding:0 6%;font:16px/1.6 system-ui,sans-serif;color:#243936;overflow-wrap:anywhere}small,a{color:#126956}article{border-top:1px solid #cadaD5;padding:1.25em 0;break-inside:avoid}h1,h2{line-height:1.35}h2{margin:.25em 0;font-size:1.25rem}p{margin:.3em 0}blockquote{padding:6px 15px;border-left:3px solid #deba68;margin:1em 0;background:#fff9ed;white-space:pre-wrap}</style>
<main><small>ResearchDesk</small><h1>${title} · ${list.length}</h1>
${list.map((r, i) => `<article><h2>${i + 1}. ${escape(r.title)}</h2><p>${escape(r.authors)}</p><p>${escape(r.details)}</p>${r.url ? `<a rel="noreferrer noopener" href="${escape(r.url)}">${escape(r.url)}</a>` : ""}${r.quotes.map((q) => `<blockquote><small>PDF p. ${escape(q.page)}</small><p>${escape(q.text)}</p>${q.comment ? `<p><b>${english ? "Comment" : "评论"}</b> · ${escape(q.comment)}</p>` : ""}</blockquote>`).join("")}</article>`).join("\n")}
</main></html>`;
}
