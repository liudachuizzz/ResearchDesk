import React, { lazy, Suspense, useState } from "react";
import {
  BookOpen,
  BookMarked,
  CalendarRange,
  Check,
  FileCheck2,
  FileText,
  Folder,
  FolderPlus,
  FolderMinus,
  GitFork,
  PenLine,
  Plus,
  Search,
  Share2,
  Tag,
  Trash2,
  X,
  ExternalLink,
  NotebookText,
  Files,
} from "lucide-react";
import {
  Button,
  Action,
  Modal,
  Field,
  Note,
  Select,
  useDesk,
  useConfirm,
  statuses,
  openDoi,
  uid,
  link,
  split,
} from "./base";
import { removeFolder } from "./organize";
import { types } from "./references";

const Preview = lazy(() =>
  import("./pdf").then((m) => ({ default: m.Preview })),
);
const PaperNotes = lazy(() =>
  import("./notebook").then((m) => ({ default: m.PaperNotes })),
);

export function lineTitle(p, en) {
  return !en && p.zh ? p.zh : p.title;
}
const folderItems = (tree) =>
  Object.fromEntries(tree.map((s) => [s.id, "— ".repeat(s.depth) + s.name]));
export function Information({
  p,
  Attach,
  page,
  noteHit,
  read,
  folders,
  addTo,
  tag,
}) {
  const { ui, t, en, demo, edit, show, setCurr, go } = useDesk();
  const [tab, select] = useState("info");
  const memberships = folders.filter((f) => f.ids.includes(p.id));
  const visit = (view) => {
    setCurr(p.id);
    go(view, p.id);
  };
  const source = openDoi(p);
  return (
    <>
      <div className="info-tabs row">
        <button
          className={tab === "info" ? "current" : ""}
          onClick={() => select("info")}
        >
          {t("信息", "Info")}
        </button>
        <button
          className={tab === "notes" ? "current" : ""}
          onClick={() => select("notes")}
        >
          {t("批注与笔记", "Notes")}{" "}
          <small>{ui["marks_" + p.id]?.length || 0}</small>
        </button>
        <span className="spacer" />
        <Button
          title={t("编辑文献", "Edit metadata")}
          icon={PenLine}
          onClick={() => show({ paper: p })}
        />
      </div>
      <div className="info-body">
        <div className="info-title">
          {p.available && tab === "info" && (
            <button
              className="info-thumbnail"
              title={t("打开 PDF", "Open PDF")}
              onClick={read}
            >
              <Suspense fallback={<FileText />}>
                <Preview key={p.id} id={p.id} />
              </Suspense>
            </button>
          )}
          <div>
            <small>
              {types[p.entryType] || t("文献", "Reference")}{" "}
              {p.year && " · " + p.year}{" "}
              {p.pages > 0 && " · " + p.pages + " p."}
            </small>
            <h3>{lineTitle(p, en)}</h3>
          </div>
        </div>
        {tab === "notes" ? (
          <>
            {!demo && (
              <Button
                className="outline full"
                icon={NotebookText}
                onClick={() => visit("notebook")}
              >
                {t("打开笔记本", "Open notebook")}
              </Button>
            )}
            <Suspense fallback={<small>{t("加载中…", "Loading…")}</small>}>
              <PaperNotes paper={p} />
            </Suspense>
          </>
        ) : (
          <>
            {!!p.zh && !en && <p className="authors">{p.title}</p>}
            <p className="authors">
              {p.authors || t("未填写作者", "Author not set")}
            </p>
            {p.available ? (
              <Button icon={BookOpen} className="primary full" onClick={read}>
                {page
                  ? t("查看命中页", "View match") + " · " + page
                  : p.status === "reading"
                    ? t("继续阅读", "Continue") + " · " + p.page
                    : t("开始阅读", "Read paper")}
              </Button>
            ) : demo ? (
              <small>
                {t("此示例仅含虚构题录", "Fictional example without a PDF")}
              </small>
            ) : (
              <Attach p={p} />
            )}
            {noteHit && (
              <Button
                icon={NotebookText}
                className="outline full"
                onClick={() => select("notes")}
              >
                {t("查看命中笔记", "View matching note")}
              </Button>
            )}
            {!demo && p.available && !p.doi && p.doiHint && (
              <Button
                icon={Search}
                title={p.doiHint}
                aria-label={t("根据首页 DOI 补全题录", "Look up detected DOI")}
                className="full"
                onClick={() => show({ paper: p })}
              >
                {t("根据首页 DOI 补全题录", "Look up detected DOI")}
              </Button>
            )}
            <div className="info-links">
              <Button
                className="outline"
                icon={CalendarRange}
                onClick={() => visit("timeline")}
              >
                {t("时间线", "Timeline")}
              </Button>
              <Button
                className="outline"
                icon={GitFork}
                onClick={() => visit("graph")}
              >
                {t("关系图谱", "Graph")}
              </Button>
            </div>
            <dl className="info-meta">
              {p.name && !p.title.startsWith(p.name) && (
                <>
                  <dt>{t("简称", "Label")}</dt>
                  <dd>{p.name}</dd>
                </>
              )}
              <dt>{t("出版物", "Venue")}</dt>
              <dd>{p.venue || "—"}</dd>
              {(p.volume || p.issue || p.citationPages) && (
                <>
                  <dt>{t("卷期页", "Pages")}</dt>
                  <dd>
                    {[
                      (p.volume || "") + (p.issue ? " (" + p.issue + ")" : ""),
                      p.citationPages,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </dd>
                </>
              )}
              {p.publisher && (
                <>
                  <dt>{t("出版方", "Publisher")}</dt>
                  <dd>{p.publisher}</dd>
                </>
              )}
              {source && (
                <>
                  <dt>{p.doi ? "DOI" : t("来源", "Source")}</dt>
                  <dd>
                    <a target="_blank" rel="noreferrer" href={source}>
                      {p.doi || t("原文链接", "Original link")}{" "}
                      <ExternalLink size={12} />
                    </a>
                  </dd>
                </>
              )}
              {link(p.repo) && (
                <>
                  <dt>{t("代码", "Code")}</dt>
                  <dd>
                    <a target="_blank" rel="noreferrer" href={link(p.repo)}>
                      {p.repo.split("/").pop() || "GitHub"}{" "}
                      <ExternalLink size={12} />
                    </a>
                  </dd>
                </>
              )}
              <dt>{t("进度", "Status")}</dt>
              <dd>
                <Select
                  aria-label={t("阅读进度", "Reading status")}
                  value={p.status}
                  onChange={(status) => edit(p.id, { status })}
                  items={statuses}
                />
              </dd>
              <dt>{t("标签", "Tags")}</dt>
              <dd className="info-tags">
                {(p.tags || []).map((s) => (
                  <button key={s} onClick={() => tag(s)}>
                    {s}
                  </button>
                ))}
                {!p.tags?.length && (
                  <button onClick={() => show({ paper: p })}>
                    ＋ {t("添加", "Add")}
                  </button>
                )}
              </dd>
              {memberships.length > 0 && (
                <>
                  <dt>{t("分类", "Filed in")}</dt>
                  <dd>
                    {memberships.map((s) => (
                      <div className="filed-in row" key={s.id}>
                        <Folder size={13} />
                        <span>{s.name}</span>
                        <span className="spacer" />
                        <Button
                          title={
                            t("从此分类移除", "Remove from collection") +
                            " · " +
                            s.name
                          }
                          icon={X}
                          onClick={() => addTo(s.id, [p.id], false)}
                        />
                      </div>
                    ))}
                  </dd>
                </>
              )}
            </dl>
            <div className="row wrap">
              {p.doi && (
                <Button icon={GitFork} onClick={() => show({ related: p })}>
                  {t("引文与相关论文", "Related papers")}
                </Button>
              )}
              <Button
                icon={Files}
                onClick={() => show({ cite: [p], tab: "export" })}
              >
                {t("导出题录", "Export")}
              </Button>
            </div>
            {p.milestone?.change && (
              <div className="library-progress">
                <b>{p.milestone.track || t("研究进展", "Research progress")}</b>
                <p>{p.milestone.change}</p>
                {p.milestone.version && <small>{p.milestone.version}</small>}
              </div>
            )}
          </>
        )}
      </div>
    </>
  );
}

export function Batch({ papers, file, tags, cite, clear }) {
  const { t, edit, notify } = useDesk();
  return (
    <div className="batch-pane">
      <Files size={24} />
      <h2>
        {t(
          "已选择 " + papers.length + " 篇文献",
          papers.length + " papers selected",
        )}
      </h2>
      <small>
        {papers.filter((p) => p.available).length} PDF ·{" "}
        {t("仅操作勾选的条目", "Only checked papers are affected")}
      </small>
      <div className="info-links">
        <Button className="outline" icon={FolderPlus} onClick={file}>
          {t("加入分类", "File")}
        </Button>
        <Button className="outline" icon={Tag} onClick={tags}>
          {t("添加标签", "Tag")}
        </Button>
        <Button className="outline" icon={BookMarked} onClick={() => cite()}>
          {t("生成引用", "Cite")}
        </Button>
        <Button className="outline" icon={Files} onClick={() => cite("export")}>
          {t("导出题录", "Export")}
        </Button>
      </div>
      <Button
        className="primary full"
        icon={Share2}
        onClick={() => cite("share")}
      >
        {t("生成分享清单", "Create reading list")}
      </Button>
      <div className="row wrap">
        <Action
          icon={FileCheck2}
          onClick={async () => {
            const ok = await Promise.all(
              papers.map((p) => edit(p.id, { status: "done" })),
            );
            if (ok.every(Boolean))
              notify(t("已更新阅读进度", "Status updated"));
          }}
        >
          {t("标为已读", "Mark read")}
        </Action>
        <Button onClick={clear}>{t("取消选择", "Clear selection")}</Button>
      </div>
      <ol>
        {papers.map((p) => (
          <li key={p.id}>{p.title}</li>
        ))}
      </ol>
    </div>
  );
}

export function Organizer({
  dialog,
  close,
  filter,
  targets,
  shelves,
  folders,
  saved,
  sk,
  vk,
  addTo,
  newShelf,
  unfold,
}) {
  const { save, notify, t, query, edit } = useDesk(),
    confirm = useConfirm();
  const { kind, folder, ids = [] } = dialog;
  const [text, set] = useState(
      folder?.name || (kind === "search" ? query : ""),
    ),
    [parent, choose] = useState(dialog.parent || ""),
    [error, issue] = useState("");
  const title = {
    folder: folder
      ? t("管理分类", "Edit collection")
      : t("新建分类", "New collection"),
    tags: t("批量添加标签", "Add tags"),
    file: t("加入或移出分类", "File papers"),
    search: t("保存当前检索", "Save search"),
  }[kind];
  const submit = async () => {
    const v = text.trim();
    if (!v) return;
    if (kind === "folder") {
      if (
        shelves.some(
          (s) =>
            (s.parent || "") === (folder?.parent || parent) &&
            s.name === v &&
            s.id !== folder?.id,
        )
      )
        return issue(t("同级分类已存在", "Choose a different name"));
      const updated = folder
        ? shelves.map((s) => (s.id === folder.id ? { ...s, name: v } : s))
        : [...shelves, { id: uid(), name: v, parent, ids }];
      if (!(await save(sk, updated))) return;
      unfold(parent);
    } else if (kind === "tags") {
      const add = split(v);
      if (!add.length) return issue(t("请填写标签", "Enter tags"));
      const result = await Promise.all(
        targets.map((p) =>
          edit(p.id, { tags: [...new Set([...p.tags, ...add])] }),
        ),
      );
      if (!result.every(Boolean)) return;
    } else if (kind === "search") {
      if (saved.some((s) => s.name === v))
        return issue(t("检索名称已存在", "Choose a different name"));
      if (!(await save(vk, [...saved, { name: v, id: uid(), query, filter }])))
        return;
    }
    notify(t("已保存", "Saved"));
    close();
  };
  return (
    <Modal close={close} title={title}>
      {kind === "file" ? (
        <>
          <small>
            {t(
              "同一篇文献可在多个分类中显示。移出分类会保留文献和笔记。",
              "One paper can appear in several collections. Removing it from a collection keeps the paper and its notes.",
            )}
          </small>
          <div className="folder-options scroll">
            {folders.map((s) => {
              const n = ids.filter((id) => s.ids.includes(id)).length;
              return (
                <div
                  className="row"
                  key={s.id}
                  style={{ paddingLeft: Math.min(s.depth, 6) * 12 }}
                >
                  <Folder size={16} />
                  <span>{s.name}</span>
                  <small>
                    {n}/{ids.length}
                  </small>
                  <span className="spacer" />
                  {n < ids.length && (
                    <Button
                      className="outline"
                      icon={Plus}
                      onClick={() => {
                        addTo(s.id, ids);
                        close();
                      }}
                    >
                      {t("加入", "Add")}
                    </Button>
                  )}
                  {n > 0 && (
                    <Button
                      icon={FolderMinus}
                      onClick={() => {
                        addTo(s.id, ids, false);
                        close();
                      }}
                    >
                      {t("移出", "Remove")}
                    </Button>
                  )}
                </div>
              );
            })}
          </div>
          <Button icon={FolderPlus} className="outline" onClick={newShelf}>
            {t("新建分类并加入", "Create collection with selection")}
          </Button>
        </>
      ) : (
        <>
          {kind === "folder" && !folder && folders.length > 0 && (
            <Field name={t("上级分类", "Parent collection")}>
              <Select
                items={{ "": t("顶层", "Top level"), ...folderItems(folders) }}
                value={parent}
                onChange={choose}
              />
            </Field>
          )}
          <Field
            name={
              kind === "tags"
                ? t("标签（逗号分隔）", "Tags, comma separated")
                : kind === "folder"
                  ? t("分类名称", "Collection name")
                  : t("检索名称", "Search name")
            }
          >
            <input
              autoFocus
              value={text}
              maxLength={kind === "tags" ? 250 : 64}
              onChange={(e) => set(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing) submit();
              }}
            />
          </Field>
          {kind === "folder" && !!ids.length && (
            <small>
              {t(
                "将同时加入 " + ids.length + " 篇文献",
                "Include " + ids.length + " papers",
              )}
            </small>
          )}
          {kind === "search" && (
            <small>
              {t(
                "保存搜索词、标签、分类和阅读筛选。新文献符合条件时也会显示。",
                "New matches are included automatically using these keywords, tags, collection and filters.",
              )}
            </small>
          )}
          {kind === "tags" && (
            <small>
              {t(
                "为 " + targets.length + " 篇文献追加标签，保留已有标签。",
                "Append tags to " +
                  targets.length +
                  " papers without replacing existing tags.",
              )}
            </small>
          )}
          {error && <Note>{error}</Note>}
          <div className="row">
            {folder && (
              <Button
                className="danger"
                icon={Trash2}
                onClick={async () => {
                  if (
                    !(await confirm(
                      t("移除分类", "Remove collection"),
                      t(
                        "保留全部文献和笔记。子分类会提升一级，依赖此分类的检索会被移除。",
                        "Papers and notes are kept. Child collections move up. Searches that depend on this collection will be removed.",
                      ),
                    ))
                  )
                    return;
                  if (saved.some((s) => s.filter.shelf === folder.id))
                    await save(
                      vk,
                      saved.filter((s) => s.filter.shelf !== folder.id),
                    );
                  await save(sk, removeFolder(shelves, folder.id));
                  close();
                }}
              >
                {t("移除分类", "Remove collection")}
              </Button>
            )}
            <span className="spacer" />
            <Action
              className="primary"
              disabled={!text.trim()}
              icon={Check}
              onClick={submit}
            >
              {t("保存", "Save")}
            </Action>
          </div>
        </>
      )}
    </Modal>
  );
}
