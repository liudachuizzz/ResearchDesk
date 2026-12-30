import { tr as localize } from "./labels";
import { canonicalDoi, doiPattern, types } from "./references";
import ReferenceImport, { hasReferences } from "./importReferences";
import CollectionBrowser from "./collections";
import { folderTree, setMembership } from "./organize";
import React, { useEffect, useRef, useState } from "react";
import {
  Plus,
  FilePlus2,
  Search,
  CloudDownload,
  FileText,
  Archive,
  X,
  LibraryBig,
  CloudUpload,
  Play,
  Rss,
} from "lucide-react";
import {
  Button,
  Action,
  Modal,
  Note,
  Field,
  Select,
  api,
  useDesk,
  useConfirm,
  inTopic,
  split,
  openDoi,
} from "./base";
export function PaperIcon({ paper: p }) {
  return (
    <span className={"fileicon " + (!p.available ? "reference" : "")}>
      <FileText size={21} />
      <b>{p.available ? "PDF" : "DOI"}</b>
    </span>
  );
}
function Welcome() {
  const { t, show } = useDesk();
  const picker = useRef(null);
  const [over, hover] = useState(false);
  const select = (files) => {
    if (files?.length) show({ pdfFiles: Array.from(files) });
  };
  return (
    <div className="column fill">
      <div className="row sectionhead welcome-heading">
        <div className="row">
          <h1>{t("文献库", "Library")}</h1>
          <span className="count">0</span>
        </div>
        <div className="row wrap">
          <Button
            icon={LibraryBig}
            className="outline"
            onClick={() => show("references")}
          >
            {t("导入题录", "Import references")}
          </Button>
          <Button
            icon={Search}
            className="outline"
            onClick={() => show("import-search")}
          >
            {t("发现论文", "Discover")}
          </Button>
          <Button
            icon={Plus}
            className="primary"
            onClick={() => show("import")}
          >
            {t("导入文献", "Import")}
          </Button>
        </div>
      </div>
      <div className="library-start grow scroll">
        <div className="welcome-actions">
          <button
            type="button"
            className={"welcome-drop" + (over ? " over" : "")}
            onDragOver={(e) => {
              e.preventDefault();
              hover(true);
            }}
            onDragLeave={() => hover(false)}
            onDrop={(e) => {
              e.preventDefault();
              hover(false);
              select(e.dataTransfer.files);
            }}
            onClick={() => picker.current.click()}
          >
            <span className="drop-picture" aria-hidden="true">
              <span>
                <CloudUpload size={32} strokeWidth={1.65} />
              </span>
            </span>
            <strong>
              {t("拖入你的第一篇论文", "Drop your first paper here")}
            </strong>
            <small>
              {t(
                "支持 PDF（每篇最多 96 MiB）、BibTeX、RIS 和 CSL JSON，保存在本机。",
                "Import local PDFs up to 96 MiB each, BibTeX, RIS or CSL JSON.",
              )}
            </small>
            <span className="btn primary">
              <FilePlus2 size={16} />
              {t("选择文件", "Choose files")}
            </span>
          </button>
          <input
            ref={picker}
            hidden
            multiple
            type="file"
            accept=".pdf,application/pdf,.bib,.biblatex,.ris,.json"
            onChange={(e) => {
              select(e.target.files);
              e.target.value = "";
            }}
          />
          <button
            type="button"
            className="demo-teaser"
            onClick={() => show("demo")}
          >
            <svg
              aria-hidden="true"
              width="78"
              height="56"
              viewBox="0 0 78 56"
              fill="none"
            >
              <path
                d="M12 28C29 28 21 12 35 12H46C60 12 52 28 68 28"
                stroke="currentColor"
                strokeWidth="1.6"
              />
              <path
                d="M12 28C29 28 21 44 35 44H46C60 44 52 28 68 28"
                stroke="#6997ba"
                strokeDasharray="3 2"
                strokeWidth="1.6"
              />
              <rect
                x="3"
                y="21"
                width="17"
                height="14"
                rx="4"
                fill="var(--paper)"
                stroke="currentColor"
                strokeWidth="1.5"
              />
              <rect
                x="29"
                y="5"
                width="20"
                height="14"
                rx="4"
                fill="currentColor"
              />
              <rect
                x="29"
                y="37"
                width="20"
                height="14"
                rx="4"
                fill="var(--paper)"
                stroke="#6997ba"
                strokeWidth="1.5"
              />
              <rect
                x="59"
                y="21"
                width="16"
                height="14"
                rx="4"
                fill="var(--paper)"
                stroke="currentColor"
                strokeWidth="1.5"
              />
            </svg>
            <span>
              <b>
                {t(
                  "体验文献库、时间线与图谱",
                  "Explore the library, timeline and graph",
                )}
              </b>
              <small>
                {t(
                  "5 篇虚构文献，退出示例后自动清空。",
                  "Five fictional papers. Changes reset when you leave.",
                )}
              </small>
            </span>
            <span className="btn outline">
              <Play size={14} />
              {t("打开示例", "Try demo")}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}

export default function Library() {
  const { papers, pid, query } = useDesk();
  if (!papers.length && !query.trim()) return <Welcome />;
  return <CollectionBrowser key={pid} Attach={Attach} />;
}
export function Attach({ p }) {
  const { addPaper, notify } = useDesk();
  return (
    <div className="row wrap">
      {p.url && !p.recordOnly && (
        <Action
          className="primary"
          icon={CloudDownload}
          onClick={async () => addPaper(await api("fetch", { id: p.id }))}
        >
          {localize("获取 PDF")}
        </Action>
      )}
      <label className="btn outline">
        <FilePlus2 size={16} />
        {localize("关联 PDF")}
        <input
          hidden
          type="file"
          accept=".pdf"
          onChange={async (e) => {
            let file = e.target.files[0];
            if (!file) return;
            const data = new FormData();
            data.append("file", file);
            try {
              addPaper(await api("upload?attach=" + p.id, data));
            } catch (e) {
              notify(e.message);
            }
          }}
        />
      </label>
    </div>
  );
}
function ExistingPapers() {
  const { all, pid, ui, t, edit, notify } = useDesk();
  const [term, type] = useState("");
  const candidates = all.filter(
    (p) =>
      !inTopic(p, pid) &&
      [p.name, p.title, p.zh, p.authors, p.doi, ...p.tags]
        .join(" ")
        .toLowerCase()
        .includes(term.trim().toLowerCase()),
  );
  return (
    <>
      <p>
        {t(
          "将其他课题的论文加入当前课题，共享 PDF、译文、批注和阅读进度。各课题的关系图和想法独立保存。",
          "Link papers from other topics. The PDF, translations, annotations and reading progress are shared. Each topic keeps its own graph and ideas.",
        )}
      </p>
      <input
        aria-label={t("搜索其他课题", "Search other topics")}
        placeholder={t("搜索题名、作者或标签", "Title, author or tag")}
        value={term}
        onChange={(e) => type(e.target.value)}
      />
      {!candidates.length && (
        <small>{t("暂无其他匹配的文献", "No other matching papers")}</small>
      )}
      {candidates.map((p) => (
        <div key={p.id} className="result">
          <strong>{p.title}</strong>
          <div className="row wrap">
            <small>
              {ui.topics.find((x) => x.id === p.project)?.name} · {p.year}
            </small>
            <div className="spacer" />
            <Action
              className="outline"
              icon={Plus}
              onClick={async () => {
                const ok = await edit(p.id, {
                  alsoIn: [...(p.alsoIn || []), pid],
                });
                if (ok)
                  notify(
                    p.name + t(" 已加入当前课题", " linked to this topic"),
                  );
              }}
            >
              {t("加入当前课题", "Link to topic")}
            </Action>
          </div>
        </div>
      ))}
    </>
  );
}
export function Import({
  close,
  discover = false,
  related,
  picked,
  references,
  collection = "",
}) {
  const { addPaper, pid, notify, ui, save, t, all, go } = useDesk(),
    [tab, set] = useState(
      references || hasReferences(picked)
        ? "refs"
        : discover
          ? "search"
          : "local",
    ),
    [batchFiles, setBatch] = useState(hasReferences(picked) ? picked : null),
    [provider, prov] = useState("Crossref"),
    [q, query] = useState(""),
    [list, results] = useState(null),
    [error, info] = useState(""),
    [busy, loading] = useState(false),
    [progress, count] = useState(""),
    [locked, lock] = useState(false),
    [folder, place] = useState(collection),
    shelfKey = "shelves_" + pid,
    folders = ui[shelfKey] || [];
  const existing = (p) =>
    all.find(
      (w) =>
        inTopic(w, pid) &&
        (p.doi && w.doi
          ? canonicalDoi(w.doi) === canonicalDoi(p.doi)
          : (p.url && w.url === p.url) || p.title === w.title),
    );
  const key = "follows_" + pid,
    following = ui[key] || [];
  const files = async (items) => {
    if (busy || !items.length) return;
    if (hasReferences(items)) {
      setBatch(Array.from(items));
      set("refs");
      return;
    }
    loading(true);
    info("");
    lock(true);
    const failures = [],
      ids = new Set();
    try {
      for (const [i, file] of Array.from(items).entries()) {
        count(i + 1 + " / " + items.length + " · " + file.name);
        let data = new FormData();
        data.append("file", file);
        try {
          const paper = await api("upload?project=" + pid, data);
          addPaper(paper);
          ids.add(paper.id);
        } catch (e) {
          failures.push(file.name + " · " + e.message);
        }
      }
      if (
        folder &&
        ids.size &&
        !(await save(shelfKey, setMembership(folders, folder, [...ids], true)))
      )
        failures.push(t("分类保存失败，请重试", "Retry saving the collection"));
      if (!failures.length) {
        notify(
          t("已处理 " + ids.size + " 篇文献", ids.size + " papers processed"),
        );
        go("library", [...ids].at(-1));
      } else info(failures.join("\n"));
    } catch (error) {
      info(error.message);
    } finally {
      loading(false);
      lock(false);
      count("");
    }
  };
  const initialFiles = useRef(hasReferences(picked) ? null : picked);
  useEffect(() => {
    const batch = initialFiles.current;
    initialFiles.current = null;
    if (batch?.length) files(batch);
  }, []);
  const find = async (term = q, service = provider) => {
    loading(true);
    query(term);
    prov(service);
    results(null);
    info("");
    try {
      results(
        await api(
          "discover?provider=" + service + "&q=" + encodeURIComponent(term),
        ),
      );
    } catch (e) {
      info(e.message);
    } finally {
      loading(false);
    }
  };
  return (
    <Modal
      title={t("导入文献", "Import papers")}
      close={close}
      wide
      locked={locked}
    >
      <div className="segments wrap">
        <Button
          disabled={busy}
          className={tab === "local" ? "active" : ""}
          onClick={() => set("local")}
        >
          {localize("本地 PDF")}
        </Button>
        <Button
          disabled={busy}
          className={tab === "refs" ? "active" : ""}
          onClick={() => set("refs")}
        >
          {t("题录 / DOI", "References / DOI")}
        </Button>
        <Button
          disabled={busy}
          className={tab === "search" ? "active" : ""}
          onClick={() => set("search")}
        >
          {localize("在线检索")}
        </Button>
        <Button
          disabled={busy}
          className={tab === "known" ? "active" : ""}
          onClick={() => set("known")}
        >
          {t("已有文献", "Existing papers")}
        </Button>
      </div>
      {tab === "refs" ? (
        <ReferenceImport
          close={close}
          busy={busy}
          loading={loading}
          picked={batchFiles}
          collection={folder}
          lock={lock}
        />
      ) : tab === "known" ? (
        <ExistingPapers />
      ) : tab === "local" ? (
        <>
          {folders.length > 0 && (
            <Field name={t("导入分类", "Collection for import")}>
              <Select
                items={{
                  "": t("不指定分类", "No collection"),
                  ...Object.fromEntries(
                    folderTree(folders).map((s) => [
                      s.id,
                      "— ".repeat(s.depth) + s.name,
                    ]),
                  ),
                }}
                value={folder}
                onChange={place}
                disabled={busy}
              />
            </Field>
          )}
          <label
            className="drop"
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              files(e.dataTransfer.files);
            }}
          >
            <FilePlus2 size={36} />
            <h3>{progress || "拖入论文，或点击选择文件"}</h3>
            <small>支持批量导入，每篇不超过 96 MiB · 仅保存在本机</small>
            <input
              hidden
              disabled={busy}
              type="file"
              multiple
              accept="application/pdf"
              onChange={(e) => files(e.target.files)}
            />
          </label>
        </>
      ) : (
        <>
          {related && (
            <div className="panel pad">
              <h3>
                {related.name}
                {localize("· 引文网络")}
              </h3>
              <p>点击后向 OpenAlex 发送当前 DOI。每次最多显示 24 条。</p>
              <div className="row wrap">
                {Object.entries({
                  refs: "参考文献",
                  cites: "后续引用",
                  similar: "相似研究",
                }).map(([k, title]) => (
                  <Action
                    className="outline"
                    key={k}
                    disabled={busy}
                    onClick={async () => {
                      loading(true);
                      results(null);
                      info("");
                      try {
                        results(
                          await api("related/" + related.id + "?kind=" + k),
                        );
                      } catch (e) {
                        info(e.message + " · 可用下方 Crossref 检索");
                      } finally {
                        loading(false);
                      }
                    }}
                  >
                    {localize(title)}
                  </Action>
                ))}
              </div>
            </div>
          )}
          <form
            className="row"
            onSubmit={(e) => {
              e.preventDefault();
              find();
            }}
          >
            <Select
              items={{
                Crossref: "Crossref",
                arXiv: "arXiv",
                OpenAlex: "OpenAlex",
              }}
              value={provider}
              onChange={prov}
            />
            <input
              autoFocus
              placeholder={localize("题名、关键词、DOI 或公开 PDF 网址")}
              value={q}
              onChange={(e) => query(e.target.value)}
            />
            <Button
              type="submit"
              icon={Search}
              busy={busy}
              className="primary"
              disabled={!q.trim()}
            >
              {localize("搜索")}
            </Button>
          </form>
          <small>仅向选定文献服务提交检索词。关注的检索可随时刷新。</small>
          <div className="row wrap">
            {following.map((f, i) => (
              <span key={i} className="row">
                <Button icon={Rss} onClick={() => find(f.q, f.provider)}>
                  {f.q}
                </Button>
                <Button
                  icon={X}
                  onClick={() =>
                    save(
                      key,
                      following.filter((a) => a !== f),
                    )
                  }
                  title={localize("取消关注")}
                />
              </span>
            ))}
            {q && (
              <Button
                icon={Plus}
                onClick={() => save(key, [...following, { q, provider }])}
              >
                {localize("关注主题")}
              </Button>
            )}
          </div>
          {list?.length === 0 && (
            <small>没有结果，可尝试更换来源或关键词。</small>
          )}
          {list?.map((p, i) => (
            <div className="result" key={i}>
              <strong>{p.title}</strong>
              <p>
                {p.authors} · {p.year}
              </p>
              <div className="row">
                {openDoi(p) && (
                  <a href={openDoi(p)} target="_blank" rel="noreferrer">
                    {localize("原文 ↗")}
                  </a>
                )}
                <div className="spacer" />
                {existing(p) ? (
                  <>
                    <small>{localize("已加入")}</small>
                    {p.url && !existing(p).available && (
                      <Action
                        icon={CloudDownload}
                        onClick={async () => {
                          try {
                            addPaper(
                              await api("fetch", { ...p, project: pid }),
                            );
                            info("");
                          } catch (e) {
                            info(e.message);
                          }
                        }}
                      >
                        补充 PDF
                      </Action>
                    )}
                  </>
                ) : (
                  <>
                    {p.url && !p.recordOnly && (
                      <Action
                        icon={CloudDownload}
                        onClick={async () => {
                          try {
                            addPaper(
                              await api("fetch", { ...p, project: pid }),
                            );
                          } catch (e) {
                            info(e.message);
                          }
                        }}
                      >
                        {localize("导入 PDF")}
                      </Action>
                    )}
                    <Action
                      className="outline"
                      icon={Plus}
                      onClick={async () => {
                        addPaper(
                          await api("fetch", {
                            ...p,
                            project: pid,
                            metadataOnly: true,
                          }),
                        );
                      }}
                    >
                      {localize("仅保存题录")}
                    </Action>
                  </>
                )}
              </div>
            </div>
          ))}
        </>
      )}
      {error && <p className="error">{error}</p>}
    </Modal>
  );
}
export function EditPaper({ paper, close }) {
  const { edit, ui, go, demo, t } = useDesk(),
    confirm = useConfirm(),
    [d, set] = useState({ ...paper, tags: paper.tags.join(", ") }),
    [hint, suggest] = useState(paper.doiHint || ""),
    [candidate, offer] = useState(null),
    [error, report] = useState("");
  useEffect(() => {
    if (demo || !paper.available || paper.doi || paper.doiHint) return;
    let live = true;
    api("paper/" + paper.id + "/identifier")
      .then((r) => {
        if (live) suggest(r.doi);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [paper.id]);
  const lookup = async () => {
    const doi = canonicalDoi(d.doi || hint);
    report("");
    try {
      if (!doiPattern.test(doi))
        throw Error(t("请填写有效的 DOI", "Enter a valid DOI"));
      const results = await api(
        "discover?provider=Crossref&q=" + encodeURIComponent(doi),
      );
      const item = results.find((x) => canonicalDoi(x.doi) === doi);
      if (!item) throw Error(t("未匹配到该 DOI", "No exact DOI match"));
      offer(item);
    } catch (e) {
      report(e.message);
    }
  };
  const cap = d.pages || 600;
  const authorText = (d.authors || "").trim();
  const authorsChanged = d.authors !== paper.authors || d.byline !== undefined;
  const people =
    d.byline === d.authors ? d.creators : authorsChanged ? [] : paper.creators;
  const singleName =
    authorText && authorText.length <= 240 && !/[;；\n]/.test(authorText);
  const preserveName = Boolean(
    singleName && (d.fullName ?? (people?.length === 1 && people[0].literal)),
  );

  return (
    <Modal title={localize("编辑文献")} close={close}>
      {!demo && (
        <section className="metadata-lookup">
          <Field name={t("DOI", "DOI")}>
            <input
              placeholder={hint || "10.…"}
              value={d.doi || ""}
              onChange={(e) => {
                set({ ...d, doi: e.target.value });
                offer(null);
              }}
            />
          </Field>
          <div className="row wrap">
            <small>
              {!d.doi && hint
                ? t("首页识别到 ", "Detected on first page ") + hint + " · "
                : ""}
              {t("查询时仅发送 DOI", "Lookup sends only the DOI")}
            </small>
            <span className="spacer" />
            <Action
              icon={Search}
              className="outline"
              disabled={!d.doi && !hint}
              onClick={lookup}
            >
              {t("查询 Crossref", "Look up on Crossref")}
            </Action>
          </div>
          {error && <small role="alert">{error}</small>}
          {candidate && (
            <div className="meta-suggestion">
              <strong>{candidate.title}</strong>
              <small>
                {[
                  candidate.authors,
                  candidate.venue,
                  candidate.year,
                  candidate.doi,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </small>
              <Action
                className="outline"
                onClick={() => {
                  const fields = [
                    "authors",
                    "title",
                    "venue",
                    "year",
                    "issue",
                    "volume",
                    "citationPages",
                    "publisher",
                    "entryType",
                  ];
                  const fill = Object.fromEntries(
                    fields
                      .filter((k) => !d[k] && candidate[k])
                      .map((k) => [k, candidate[k]]),
                  );
                  set({
                    ...d,
                    ...fill,
                    doi: candidate.doi,
                    ...(fill.authors
                      ? {
                          creators: candidate.creators,
                          byline: fill.authors,
                          fullName: undefined,
                        }
                      : {}),
                  });
                  offer(null);
                }}
              >
                {t("只填空项", "Fill missing fields")}
              </Action>
              <Button
                icon={Plus}
                onClick={() => {
                  const { url, ...metadata } = candidate;
                  set({
                    ...d,
                    ...metadata,
                    fullName: undefined,
                    byline: metadata.authors,
                  });
                  offer(null);
                }}
              >
                {t("使用这份题录", "Use these details")}
              </Button>
              <small>
                {t(
                  "点击下方保存后才会更新文献。",
                  "Changes take effect after saving.",
                )}
              </small>
            </div>
          )}
        </section>
      )}
      {Object.entries({
        name: "简称",
        title: "原文标题",
        zh: "中文标题",
        authors: "作者（多位作者请用分号分隔）",
        venue: "会议或期刊",
        year: "年份",
        tags: "标签（逗号分隔）",
        ...(demo ? { doi: "DOI" } : {}),
        repo: "代码地址",
      }).map(([k, l]) => (
        <Field key={k} name={l}>
          <input
            value={d[k] || ""}
            aria-label={l}
            onChange={(e) => set({ ...d, [k]: e.target.value })}
          />
        </Field>
      ))}
      {singleName && (
        <label className="row fill-check">
          <input
            type="checkbox"
            checked={preserveName}
            onChange={(e) => set({ ...d, fullName: e.target.checked })}
          />
          {t(
            "引用时保留完整署名（适用于一个机构或团队）",
            "Keep this byline intact for a single group or institution",
          )}
        </label>
      )}
      <details className="milestone-editor">
        <summary>引用信息 · 文献类型、卷期与页码</summary>
        <Field name="文献类型">
          <Select
            value={d.entryType || ""}
            items={{ "": "自动", ...types }}
            onChange={(entryType) => set({ ...d, entryType })}
          />
        </Field>
        {Object.entries({
          volume: "卷",
          issue: "期",
          citationPages: "出版页码或文章编号",
          publisher: "出版社",
          place: "出版地",
          isbn: "ISBN",
        }).map(([k, label]) => (
          <Field key={k} name={label}>
            <input
              maxLength={500}
              value={d[k] || ""}
              onChange={(e) => set({ ...d, [k]: e.target.value })}
            />
          </Field>
        ))}
      </details>
      <details className="milestone-editor">
        <summary>研究时间线 · 方向、改进与依据</summary>
        {Object.entries({
          track: "研究方向",
          early: "首次公开年份",
          task: "任务与输出",
          change: "方法与改进",
          limits: "比较限制或待核实点",
          metrics: "结果与实验条件",
          version: "版本差异",
          page: "证据所在 PDF 页码",
          section: "章节、表号或来源说明",
        }).map(([key, label]) => {
          const input = {
            value: d.milestone?.[key] ?? "",
            onChange: (e) =>
              set({
                ...d,
                milestone: { ...d.milestone, [key]: e.target.value },
              }),
          };
          return (
            <Field key={key} name={label}>
              {["change", "limits", "metrics", "version"].includes(key) ? (
                <textarea rows={3} maxLength={4000} {...input} />
              ) : (
                <input
                  {...input}
                  type={["early", "page"].includes(key) ? "number" : "text"}
                  min={key === "page" ? 1 : 1000}
                  max={key === "page" ? cap : 2200}
                  maxLength={4000}
                />
              )}
            </Field>
          );
        })}
      </details>
      <Field name={localize("所属课题")}>
        <Select
          items={Object.fromEntries(ui.topics.map((t) => [t.id, t.name]))}
          value={d.project}
          onChange={(project) => set({ ...d, project })}
        />
      </Field>
      {ui.topics.length > 1 && (
        <fieldset className="related-topics">
          <legend>{localize("同时显示在其他课题")}</legend>
          {ui.topics
            .filter((t) => t.id !== d.project)
            .map((t) => (
              <label className="row" key={t.id}>
                <input
                  type="checkbox"
                  checked={!!d.alsoIn?.includes(t.id)}
                  onChange={(e) =>
                    set({
                      ...d,
                      alsoIn: e.target.checked
                        ? [...(d.alsoIn || []), t.id]
                        : (d.alsoIn || []).filter((x) => x !== t.id),
                    })
                  }
                />
                {t.name}
              </label>
            ))}
        </fieldset>
      )}
      {error && <Note>{error}</Note>}
      <div className="row">
        {!demo && (
          <Action
            icon={Archive}
            onClick={async () => {
              if (
                await confirm(
                  "归档文献",
                  d.title + " 将从所有课题中归档，可在偏好设置中恢复。",
                )
              ) {
                await edit(paper.id, { archived: true });
                go("library");
              }
            }}
          >
            {localize("归档")}
          </Action>
        )}
        <span className="spacer" />
        <Action
          className="primary"
          disabled={!d.title.trim() || !d.name.trim()}
          onClick={async () => {
            const { page, early } = d.milestone || {};
            if (page && (!/^\d+$/.test(page) || page < 1 || page > cap))
              return report("证据页码需为 1 至 " + cap + " 的整数。");
            if (early && (!/^\d+$/.test(early) || early < 1000 || early > 2200))
              return report("首次公开年份需为 1000 至 2200 年之间的整数。");
            report("");
            const ok = await edit(paper.id, {
              ...Object.fromEntries(
                [
                  "name",
                  "title",
                  "zh",
                  "authors",
                  "venue",
                  "year",
                  "doi",
                  "repo",
                  "project",
                  "milestone",
                  "entryType",
                  "volume",
                  "issue",
                  "citationPages",
                  "publisher",
                  "place",
                  "isbn",
                ]
                  .filter((k) => k in d)
                  .map((k) => [k, d[k]]),
              ),
              ...(authorsChanged || d.fullName !== undefined
                ? {
                    creators: preserveName
                      ? [{ literal: authorText }]
                      : d.fullName === false
                        ? []
                        : people || [],
                  }
                : {}),
              tags: split(d.tags),
              alsoIn: (d.alsoIn || []).filter((id) => id !== d.project),
            });
            if (ok) close();
            else report("暂未保存，请检查连接后重试。");
          }}
        >
          {localize("保存")}
        </Action>
      </div>
    </Modal>
  );
}
