import { Cite, plugins } from "@citation-js/core";
import "@citation-js/plugin-bibtex";
import "@citation-js/plugin-ris";
import { refFromCsl, toRecords } from "./references.js";

const bib = plugins.config.get("@bibtex");
bib.format.useIdAsLabel = true;
bib.format.asciiOnly = false;
const basename = (s) => s.split(/[\\/]/).at(-1).normalize("NFC").toLowerCase();
function attachmentHint(raw) {
  // Metadata is untrusted. Never open an attachment path or pass it to the server.
  for (const str of [raw].flat()) {
    if (typeof str !== "string") continue;
    const file = str.match(
      /(?:^|[;:])([^;]*?\.pdf)(?::application\/pdf)?(?:;|$)/i,
    )?.[1];
    if (file) {
      try {
        return basename(decodeURIComponent(file));
      } catch {
        return basename(file);
      }
    }
  }
  return "";
}

export function parseFile(text) {
  const source = text.replace(/^\uFEFF/, "").trim();
  if (!source || source.length > 8 * 1024 * 1024)
    throw Error("请选择非空的 UTF-8 题录文件，每批最多 8 MiB。");
  let items,
    files = [];
  try {
    if (/^[\[{]/.test(source)) {
      const obj = JSON.parse(source);
      items = Array.isArray(obj) ? obj : [obj];
    } else if (/^TY  - /m.test(source)) {
      const raw = plugins.input.data(source + "\n", "@ris/file");
      items = raw.map((r) => plugins.input.data(r, "@ris/record"));
      files = raw.map((r) => attachmentHint(r.L1));
    } else if (/@\w+\s*[({]/.test(source)) {
      const raw = plugins.input.data(source, "@biblatex/text");
      items = plugins.input.data(raw, "@biblatex/entries+list");
      files = raw.map((r) => attachmentHint(r.properties.file));
    }
  } catch {
    throw Error(
      "无法解析这份题录，请检查 BibTeX、RIS 或 CSL JSON 文件的格式。",
    );
  }
  if (!items?.length || items.length > 1000)
    throw Error("未识别到题录，或文件超过每批 1000 条上限。");
  return items.map((x, i) => {
    const entry = refFromCsl(x);
    if (!entry.title)
      throw Error("第 " + (i + 1) + " 条题录缺少标题。请检查文件格式。");
    return { entry, file: files[i] || "" };
  });
}

export function pairFiles(rows, pdfs) {
  const picks = new Map(),
    counts = new Map();
  for (const file of pdfs) {
    const k = basename(file.name);
    picks.set(k, picks.has(k) ? null : file);
  }
  for (const r of rows) counts.set(r.file, (counts.get(r.file) || 0) + 1);
  return rows.map((r) =>
    counts.get(r.file) === 1 ? picks.get(r.file) || null : null,
  );
}
export function encodeFile(papers, format) {
  const records = toRecords(papers);
  if (format === "json") return JSON.stringify(records, null, 2);
  if (!["ris", "bibtex"].includes(format)) throw Error("不支持的导出格式");
  return new Cite(records, { forceType: "@csl/list+object" }).format(format);
}
