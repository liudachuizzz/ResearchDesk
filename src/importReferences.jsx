import React, { useState, useRef, useEffect } from "react";
import { FileInput, FolderPlus, Check, RefreshCw, Globe } from "lucide-react";
import { api, Button, Note, Select, uid, useDesk } from "./base";
import { canonicalDoi, doiList } from "./references";
import { folderTree, setMembership } from "./organize";

export const hasReferences = (files) =>
  Array.from(files || []).some((f) =>
    /\.(?:bib|bibtex|biblatex|ris|json)$/i.test(f.name),
  );

const fields = {
  year: "年份",
  authors: "作者",
  venue: "出版物",
  doi: "DOI",
  volume: "卷",
  issue: "期",
  citationPages: "页码",
  publisher: "出版社",
  place: "出版地",
  isbn: "ISBN",
  entryType: "文献类型",
};
export default function ReferenceImport({
  picked,
  close,
  busy,
  loading,
  collection = "",
  lock,
}) {
  const { pid, ui, t, refresh, save, notify, go, setCurr, drain } = useDesk();
  const [text, setText] = useState(""),
    [error, report] = useState(""),
    [status, update] = useState(""),
    [preview, setPreview] = useState(null),
    [selected, choose] = useState(new Set()),
    [folder, place] = useState(collection),
    [fillMissing, setFill] = useState(false),
    [name, setName] = useState("");
  const initial = useRef(picked),
    live = useRef(true);
  const folderKey = "shelves_" + pid,
    shelves = ui[folderKey] || [];
  const labels = {
    new: t("新增", "New"),
    link: t("关联到本课题", "Link to topic"),
    existing: t("已在课题中", "Already here"),
    duplicate: t("本批重复", "Batch duplicate"),
    archived: t("已归档", "Archived"),
    ambiguous: t("有多个匹配", "Ambiguous"),
  };
  const editable = (step) => ["link", "new", "existing"].includes(step.action);
  const prepare = async (rows, files = [], warnings = []) => {
    const items = rows.map((x) => x.entry);
    if (!items.length || items.length > 1000)
      throw Error(
        t("请每批导入 1 至 1000 条题录", "Import 1–1000 items at a time"),
      );
    const { plan } = await api("bibliography", { items, project: pid });
    const paired = files.length
      ? (await import("./exchange")).pairFiles(rows, files)
      : [];
    const matched = paired.filter(Boolean).length;
    if (files.length > matched)
      warnings.push(
        t(
          "有 " +
            (files.length - matched) +
            " 份 PDF 未唯一匹配，将跳过。可在文献详情中单独关联。",
          files.length -
            matched +
            " unmatched PDFs will be skipped. Attach them from item details.",
        ),
      );
    setFill(false);
    setPreview({ items, plan, paired });
    choose(
      new Set(
        plan.flatMap((step, i) =>
          step.action === "new" ||
          step.action === "link" ||
          (step.action === "existing" && paired[i])
            ? [i]
            : [],
        ),
      ),
    );
    report(warnings.join("\n"));
  };
  async function run(fn) {
    if (busy) return;
    loading(true);
    report("");
    update("");
    try {
      await fn();
    } catch (e) {
      report(e.message);
    } finally {
      lock(false);
      loading(false);
      update("");
    }
  }
  function load(files) {
    if (!files.length) return;
    run(async () => {
      const refs = files.filter((f) => hasReferences([f]));
      if (
        !refs.length ||
        refs.reduce((n, f) => n + f.size, 0) > 8 * 1024 * 1024
      )
        throw Error(
          t(
            "请选择 8 MiB 以内的 .bib、.ris 或 .json 文件",
            "Choose up to 8 MiB of .bib, .ris or .json files",
          ),
        );
      const { parseFile } = await import("./exchange");
      const rows = [];
      for (const f of refs) {
        update(f.name);
        const input = new TextDecoder("utf-8", { fatal: true }).decode(
          await f.arrayBuffer(),
        );
        rows.push(...parseFile(input));
      }
      setName(refs[0].name.replace(/\.[^.]+$/, "").slice(0, 64));
      await prepare(
        rows,
        files.filter((f) => /\.pdf$/i.test(f.name)),
      );
    });
  }
  useEffect(() => {
    live.current = true;
    const files = initial.current;
    initial.current = null;
    if (files?.length) load(files);
    return () => {
      live.current = false;
    };
  }, []);
  function resolve() {
    run(async () => {
      const values = doiList(text),
        warnings = [],
        rows = [];
      for (const [i, doi] of values.entries()) {
        if (!live.current) return;
        update(i + 1 + " / " + values.length + " · " + doi);
        try {
          const data = await api(
            "discover?provider=Crossref&q=" + encodeURIComponent(doi),
          );
          const item = data.find((x) => canonicalDoi(x.doi) === doi);
          if (!item) throw Error(t("未找到准确匹配", "No exact match"));
          rows.push({ entry: item });
        } catch (e) {
          warnings.push(doi + " · " + e.message);
        }
      }
      if (!live.current) return;
      if (!rows.length) throw Error(warnings.join("\n"));
      await prepare(rows, [], warnings);
    });
  }
  const canSave =
    preview &&
    [...selected].some(
      (i) =>
        preview.plan[i].action !== "existing" ||
        folder ||
        preview.paired[i] ||
        (fillMissing && preview.plan[i].missing),
    );
  function commit() {
    run(async () => {
      lock(true);
      const { items, plan, paired } = preview;
      if (!(await drain()))
        throw Error(t("请先重试未保存的修改", "Retry unsaved changes first"));
      if (
        folder === "new" &&
        shelves.some((s) => !s.parent && s.name === name.trim())
      )
        throw Error(
          t("该分类已存在，请直接选择", "Choose the existing collection"),
        );
      const { saved } = await api("bibliography", {
        items,
        project: pid,
        fillMissing,
        choices: plan.map((step, i) => (selected.has(i) ? step : null)),
      });
      const ids = [...new Set(saved.map((x) => x.id))],
        failures = [];
      let count = 0;
      for (const { index, id, available } of saved) {
        const file = paired[index];
        if (!file || available) continue;
        update(file.name);
        const form = new FormData();
        form.append("file", file);
        try {
          await api("upload?attach=" + id, form);
          count++;
        } catch (e) {
          failures.push(file.name + " · " + e.message);
        }
      }
      if (folder) {
        const next =
          folder === "new"
            ? [...shelves, { id: uid(), name: name.trim(), parent: "", ids }]
            : setMembership(shelves, folder, ids, true);
        if (!(await save(folderKey, next)))
          failures.push(t("分类未保存，请重试", "Retry saving the collection"));
      }
      await refresh();
      setCurr(ids[0]);
      const summary = t(
        "已处理 " + ids.length + " 篇文献，关联 " + count + " 份 PDF。",
        ids.length + " references processed, " + count + " PDFs attached.",
      );
      if (failures.length) {
        setPreview(null);
        report([summary, ...failures].join("\n"));
        return;
      }
      close();
      go("library", ids[0]);
      notify(summary);
    });
  }
  const available =
    preview?.plan.flatMap((s, i) => (editable(s) ? [i] : [])) || [];
  return (
    <div className="bib-import">
      {!preview ? (
        <>
          <label
            className="drop ref-drop"
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              load(Array.from(e.dataTransfer.files));
            }}
          >
            <FileInput size={29} />
            <h3>
              {t(
                "选择或拖入 Zotero 导出的题录",
                "Choose or drop a Zotero export",
              )}
            </h3>
            <small>BibTeX / BibLaTeX · RIS · CSL JSON · UTF-8</small>
            <input
              type="file"
              hidden
              multiple
              disabled={busy}
              accept=".bib,.bibtex,.biblatex,.ris,.json,.pdf"
              onChange={(e) => {
                load(Array.from(e.target.files));
                e.target.value = "";
              }}
            />
          </label>
          <small>
            {t(
              "仅在本机解析，可同时选择 PDF。按题录中的附件文件名唯一匹配，不读取路径或联网下载。",
              "Processed locally. Select PDFs alongside the file to match unique attachment names. No paths or URLs are opened.",
            )}
          </small>
          <label className="field">
            <span>{t("或批量粘贴 DOI", "Or paste DOIs")}</span>
            <textarea
              rows="3"
              placeholder={t(
                "每行一个 DOI 或 doi.org 链接，最多 50 条",
                "One DOI or doi.org link per line, up to 50",
              )}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          </label>
          <div className="row wrap">
            <small>
              {t(
                "点击查询后仅将 DOI 发送给 Crossref。",
                "Only DOIs are sent to Crossref on lookup.",
              )}
            </small>
            <span className="spacer" />
            <Button
              className="outline"
              disabled={busy || !text.trim()}
              icon={Globe}
              onClick={resolve}
            >
              {t("查询 DOI", "Look up DOIs")}
            </Button>
          </div>
        </>
      ) : (
        <>
          <div className="row wrap">
            <b>
              {t("导入预览", "Preview")} · {preview.items.length}
            </b>
            <span className="spacer" />
            <Button
              icon={RefreshCw}
              disabled={busy}
              onClick={() => {
                setPreview(null);
                report("");
                place(collection);
              }}
            >
              {t("重新选择", "Start over")}
            </Button>
          </div>
          <small>
            {t(
              "同一 DOI 优先匹配，其次核对标题和年份。可将已有文献加入分类。已有字段、笔记和附件不会被覆盖。",
              "Match by DOI, then title and year. Existing metadata, notes and PDFs stay unchanged.",
            )}
          </small>
          <div className="row wrap">
            <label className="row">
              <input
                type="checkbox"
                disabled={busy || !available.length}
                checked={
                  !!available.length && selected.size === available.length
                }
                onChange={(e) =>
                  choose(new Set(e.target.checked ? available : []))
                }
              />
              {t("全选", "All")}
            </label>
            {Object.keys(labels).map((k) => {
              const n = preview.plan.filter((s) => s.action === k).length;
              return n ? (
                <small key={k}>
                  {labels[k]} {n}
                </small>
              ) : null;
            })}
          </div>
          {preview.plan.some((step) => step.missing) && (
            <label className="row fill-check">
              <input
                type="checkbox"
                disabled={busy}
                checked={fillMissing}
                onChange={(e) => {
                  const enabled = e.target.checked;
                  setFill(enabled);
                  if (enabled)
                    choose(
                      new Set([
                        ...selected,
                        ...preview.plan.flatMap((step, i) =>
                          step.missing ? [i] : [],
                        ),
                      ]),
                    );
                }}
              />
              {t(
                "选中可补全文献，仅填空缺字段",
                "Select incomplete records and fill empty fields only",
              )}
            </label>
          )}
          <div className="ref-list scroll">
            {preview.items.map((p, i) => {
              const step = preview.plan[i];
              return (
                <label className="ref-row" key={i}>
                  <input
                    type="checkbox"
                    disabled={busy || !editable(step)}
                    checked={selected.has(i)}
                    onChange={(e) => {
                      const next = new Set(selected);
                      if (e.target.checked) next.add(i);
                      else next.delete(i);
                      choose(next);
                    }}
                  />
                  <span>
                    <strong>{p.title}</strong>
                    <small>
                      {[p.year, p.authors, p.doi].filter(Boolean).join(" · ")}
                    </small>
                    {step.title && step.title !== p.title && (
                      <small>
                        {t("匹配到", "Matched")} · {step.title}
                      </small>
                    )}
                    {step.missing && (
                      <small>
                        {t("可补全", "Missing")} ·{" "}
                        {step.missing
                          .map((k) => t(fields[k] || k, k))
                          .join("、")}
                      </small>
                    )}
                    {preview.paired[i] && (
                      <small>＋ {preview.paired[i].name}</small>
                    )}
                  </span>
                  <em>{labels[step.action]}</em>
                </label>
              );
            })}
          </div>
          <div className="row wrap">
            <FolderPlus size={16} />
            <Select
              aria-label={t("导入分类", "Collection for import")}
              items={{
                "": t("不指定分类", "No collection"),
                new: t("新建分类…", "New collection…"),
                ...Object.fromEntries(
                  folderTree(shelves).map((s) => [
                    s.id,
                    "— ".repeat(s.depth) + s.name,
                  ]),
                ),
              }}
              value={folder}
              onChange={place}
              disabled={busy}
            />
            {folder === "new" && (
              <input
                aria-label={t("分类名称", "Collection name")}
                maxLength={64}
                value={name}
                placeholder={t("新分类名称", "Collection name")}
                onChange={(e) => setName(e.target.value)}
              />
            )}
            <span className="spacer" />
            <Button
              className="primary"
              icon={Check}
              busy={busy}
              disabled={!canSave || (folder === "new" && !name.trim())}
              onClick={commit}
            >
              {t("确认导入", "Import") + " · " + selected.size}
            </Button>
          </div>
        </>
      )}
      {busy && (
        <small role="status">{status || t("处理中…", "Processing…")}</small>
      )}
      {error && (
        <Note>
          <span className="ref-issue">{error}</span>
        </Note>
      )}
    </div>
  );
}
