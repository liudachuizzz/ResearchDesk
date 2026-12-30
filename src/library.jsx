import { tr as localize } from "./labels";
import { matches as matchesPaper } from "./literature";
import React, { useEffect, useRef, useState, lazy, Suspense } from "react";
import {
  Plus,
  ArrowDownWideNarrow,
  Star,
  BookOpen,
  ArrowUpRight,
  FilePlus2,
  Search,
  CloudDownload,
  PenLine,
  FileText,
  GitFork,
  CalendarRange,
  Archive,
  Bookmark,
  ArrowLeft,
  ExternalLink,
  Tags,
  X,
  SlidersHorizontal,
  ArrowDownToLine,
  Image,
  LibraryBig,
  CloudUpload,
  Play,
  Radio,
  Rss,
  ArrowRight,
} from "lucide-react";
import {
  Button,
  Action,
  Modal,
  Note,
  Empty,
  Field,
  Select,
  Chips,
  Status,
  api,
  useDesk,
  useConfirm,
  inTopic,
  split,
  statuses,
  openDoi,
  link,
  download,
} from "./base";
const Preview = lazy(() =>
  import("./pdf").then((m) => ({ default: m.Preview })),
);
const byYear = (a, b) =>
  Number(b.year || 0) - Number(a.year || 0) || b.id.localeCompare(a.id);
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
                "支持批量导入 PDF，每篇最多 96 MiB。文件保存在本机。",
                "Import multiple PDFs up to 96 MiB each. Files stay on this computer.",
              )}
            </small>
            <span className="btn primary">
              <FilePlus2 size={16} />
              {t("选择 PDF 文件", "Choose PDFs")}
            </span>
          </button>
          <input
            ref={picker}
            hidden
            multiple
            type="file"
            accept=".pdf,application/pdf"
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
                {t("体验时间线与关系图谱", "Explore the timeline and graph")}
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
  const {
    papers,
    query,
    selected,
    setCurr,
    show,
    open,
    edit,
    go,
    t,
    en,
    refresh,
  } = useDesk();
  const [mode, setMode] = useState("all"),
    [sort, setSort] = useState("desc"),
    [tag, filter] = useState(""),
    [matches, setMatches] = useState([]),
    [back, setBack] = useState(false);
  const q = query.trim().toLowerCase();
  useEffect(() => {
    let ok = true;
    setMatches([]);
    let timer = setTimeout(() => {
      if (q)
        api("match?q=" + encodeURIComponent(q))
          .then((d) => ok && setMatches(d))
          .catch(() => {});
    }, 300);
    return () => {
      ok = false;
      clearTimeout(timer);
    };
  }, [q]);
  if (!papers.length && !q) return <Welcome />;
  const tabs = [
    ["all", t("全部文献", "All papers")],
    ["star", t("已收藏", "Starred")],
    ["reading", t("在读", "Reading")],
    ["unread", t("未读", "Unread")],
    ["done", t("已读", "Read")],
  ];
  const tags = [...new Set(papers.flatMap((p) => p.tags))];
  const shown = papers
    .filter(
      (p) =>
        (mode === "all" || (mode === "star" ? p.starred : p.status === mode)) &&
        (!tag || p.tags?.includes(tag)) &&
        (!q || matchesPaper(p, q) || matches.some((k) => k.id === p.id)),
    )
    .sort((a, b) =>
      sort === "name"
        ? a.title.localeCompare(b.title)
        : sort === "desc"
          ? byYear(a, b)
          : byYear(b, a),
    );
  const p = shown.find((x) => x.id === selected?.id) || shown[0];
  return (
    <div className={"library " + (back ? "peek" : "")}>
      <div className="collection">
        <div className="libhead">
          <div className="row wrap">
            <h1>{t("文献库", "Library")}</h1>
            <span className="count">{papers.length}</span>
            <div className="spacer" />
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
          <div className="filters">
            {tabs.map(([k, s]) => (
              <button
                key={k}
                onClick={() => setMode(k)}
                className={mode === k ? "current" : ""}
              >
                {s}
              </button>
            ))}
          </div>
        </div>
        <div className="libbar row">
          <small>
            {shown.length} {t("篇文献", "papers")}
          </small>
          <div className="spacer" />
          <div className="picker">
            <Tags size={14} />
            <Select
              aria-label={localize("标签筛选")}
              value={tag}
              onChange={filter}
              items={{
                "": t("全部标签", "All tags"),
                ...Object.fromEntries(tags.map((t) => [t, t])),
              }}
            />
          </div>
          <div className="picker">
            <ArrowDownWideNarrow size={15} />
            <Select
              aria-label={localize("排序")}
              value={sort}
              onChange={setSort}
              items={{
                desc: t("年份降序", "Newest"),
                asc: t("年份升序", "Oldest"),
                name: t("按标题", "By title"),
              }}
            />
          </div>
        </div>
        <div className="list scroll">
          {!shown.length && (
            <Empty
              icon={LibraryBig}
              title={t("这里还没有匹配的文献", "No papers found")}
            >
              <Button className="outline" onClick={() => show("import")}>
                {t("导入 PDF", "Import PDF")}
              </Button>
            </Empty>
          )}
          {shown.map((item) => (
            <article
              role="button"
              tabIndex={0}
              key={item.id}
              className={"paperline " + (item === p ? "selected" : "")}
              onClick={() => {
                setCurr(item.id);
                setBack(true);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") open(item);
              }}
              onDoubleClick={() => open(item)}
            >
              <PaperIcon paper={item} />
              <div className="paperbody">
                <div className="row">
                  <span className="papername">{item.name}</span>
                  <span className="muted sep">/</span>
                  <span className="venue">
                    {item.venue || "—"} {item.year}
                  </span>
                  <span className="spacer" />
                  <Status value={item.status} />
                </div>
                <h3>{item.title}</h3>
                <div className="row meta">
                  <span>{item.authors || "—"}</span>
                  <Chips tags={item.tags?.slice(0, 2)} />
                  {matches.some((k) => k.id === item.id) && (
                    <small>{localize("正文命中")}</small>
                  )}
                </div>
              </div>
              <Button
                title={item.starred ? "取消收藏" : "收藏"}
                icon={Star}
                className={item.starred ? "favorite" : ""}
                onClick={(e) => {
                  e.stopPropagation();
                  edit(item.id, { starred: !item.starred });
                }}
              />
            </article>
          ))}
        </div>
      </div>
      {p && (
        <aside className="details scroll">
          <div className="row detailhead">
            <Button
              className="back"
              title={localize("返回列表")}
              icon={ArrowLeft}
              onClick={() => setBack(false)}
            />
            <h3>{t("文献详情", "Paper details")}</h3>
            <span className="spacer" />
            <Button
              title={t("编辑文献", "Edit metadata")}
              onClick={() => show({ paper: p })}
              icon={PenLine}
            />
          </div>
          <div
            className="cover"
            onClick={() => (p.available ? open(p) : show({ paper: p }))}
          >
            <div className="ridges" />
            <span className="edition">{p.edition || "PDF"}</span>
            {p.available ? (
              <Suspense fallback={<FileText />}>
                <Preview key={p.id} id={p.id} />
              </Suspense>
            ) : (
              <PaperIcon paper={p} />
            )}
            {p.pages > 0 && (
              <span className="pages">
                {p.pages} {t("页", "pp.")}
              </span>
            )}
          </div>
          <h2>{p.name}</h2>
          <h4>{p.zh && !en ? p.zh : p.title}</h4>
          <p className="authors">{p.authors}</p>
          <div className="metagrid">
            <span>{t("发表", "Venue")}</span>
            <b>
              {p.venue || "—"} {p.year}
            </b>
            <span>{t("标签", "Tags")}</span>
            <Chips tags={p.tags} />
            <span>{t("状态", "Status")}</span>
            <Select
              value={p.status}
              onChange={(status) => edit(p.id, { status })}
              items={statuses}
            />
          </div>
          {p.available ? (
            <Button
              className="primary full"
              icon={BookOpen}
              onClick={() => open(p, matches.find((k) => k.id === p.id)?.page)}
            >
              {p.status === "reading"
                ? t("继续阅读", "Continue") + " · " + p.page
                : t("开始阅读", "Read paper")}
            </Button>
          ) : (
            <Attach p={p} />
          )}
          <div className="row detailactions">
            <Button
              icon={GitFork}
              className="outline"
              onClick={() => {
                setCurr(p.id);
                go("graph");
              }}
            >
              {t("关系图谱", "Graph")}
            </Button>
            {openDoi(p) && (
              <a
                className="btn outline"
                target="_blank"
                rel="noreferrer"
                href={openDoi(p)}
              >
                {t("原文链接", "Source")}
                <ArrowUpRight size={15} />
              </a>
            )}
          </div>
          {p.doi && <p className="doi">DOI · {p.doi}</p>}
          {p.repo && (
            <a
              className="subtlelink"
              target="_blank"
              rel="noreferrer"
              href={link(p.repo)}
            >
              GitHub <ExternalLink size={14} /> {p.repo.split("/").pop()}
            </a>
          )}
          {p.doi && (
            <Button icon={GitFork} onClick={() => show({ related: p })}>
              {localize("引文与相关论文")}
            </Button>
          )}
          {p.milestone?.change && (
            <div className="library-progress">
              <b>{p.milestone.track || "研究进展"}</b>
              <p>{p.milestone.change}</p>
              {p.milestone.version && <small>{p.milestone.version}</small>}
              <Button
                icon={CalendarRange}
                onClick={() => {
                  setCurr(p.id);
                  go("timeline", p.id);
                }}
              >
                查看时间线
              </Button>
            </div>
          )}
          <Button
            icon={ArrowDownToLine}
            onClick={() =>
              download(
                p.id + ".bib",
                "@misc{" +
                  p.id +
                  ",\n title={" +
                  p.title +
                  "},\n author={" +
                  (p.authors || "").replaceAll(", ", " and ") +
                  "},\n year={" +
                  p.year +
                  "},\n doi={" +
                  p.doi +
                  "}\n}",
              )
            }
          >
            BibTeX
          </Button>
        </aside>
      )}
    </div>
  );
}
export function Attach({ p }) {
  const { addPaper, notify } = useDesk();
  return (
    <div className="row wrap">
      {p.url && (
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
const canonicalDoi = (doi) =>
  doi
    .trim()
    .toLowerCase()
    .replace(/^(https?:\/\/(dx\.)?doi\.org\/|doi:\s*)/, "")
    .replace(/\/$/, "");
export function Import({ close, discover = false, related, picked }) {
  const { addPaper, pid, notify, ui, save, t, all } = useDesk(),
    [tab, set] = useState(discover ? "search" : "local"),
    [provider, prov] = useState("Crossref"),
    [q, query] = useState(""),
    [list, results] = useState(null),
    [error, info] = useState(""),
    [busy, loading] = useState(false),
    [progress, count] = useState("");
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
    loading(true);
    info("");
    let failures = [];
    for (const [i, file] of Array.from(items).entries()) {
      count(i + 1 + " / " + items.length + " · " + file.name);
      let data = new FormData();
      data.append("file", file);
      try {
        addPaper(await api("upload?project=" + pid, data));
      } catch (e) {
        failures.push(file.name + " · " + e.message);
      }
    }
    loading(false);
    count("");
    if (!failures.length) {
      notify(
        t(
          "已导入 " + items.length + " 份 PDF",
          "Imported " + items.length + " PDFs",
        ),
      );
      close();
    } else info(failures.join("\n"));
  };
  const initialFiles = useRef(picked);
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
    <Modal title={t("导入文献", "Import papers")} close={close} wide>
      <div className="segments">
        <Button
          className={tab === "local" ? "active" : ""}
          onClick={() => set("local")}
        >
          {localize("本地 PDF")}
        </Button>
        <Button
          className={tab === "search" ? "active" : ""}
          onClick={() => set("search")}
        >
          {localize("在线检索")}
        </Button>
        <Button
          className={tab === "known" ? "active" : ""}
          onClick={() => set("known")}
        >
          {t("已有文献", "Existing papers")}
        </Button>
      </div>
      {tab === "known" ? (
        <ExistingPapers />
      ) : tab === "local" ? (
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
                    {p.url && (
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
  const { edit, ui, go, demo } = useDesk(),
    confirm = useConfirm(),
    [d, set] = useState({ ...paper, tags: paper.tags.join(", ") }),
    [error, report] = useState("");
  const cap = d.pages || 600;
  return (
    <Modal title={localize("编辑文献")} close={close}>
      {Object.entries({
        name: "简称",
        title: "原文标题",
        zh: "中文标题",
        authors: "作者",
        venue: "会议或期刊",
        year: "年份",
        tags: "标签（逗号分隔）",
        doi: "DOI",
        repo: "代码地址",
      }).map(([k, l]) => (
        <Field key={k} name={l}>
          <input
            value={d[k] || ""}
            onChange={(e) => set({ ...d, [k]: e.target.value })}
          />
        </Field>
      ))}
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
                ]
                  .filter((k) => k in d)
                  .map((k) => [k, d[k]]),
              ),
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
