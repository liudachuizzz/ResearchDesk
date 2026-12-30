import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowDown,
  ArrowUp,
  BookMarked,
  BookText,
  Check,
  ChevronRight,
  File,
  FileText,
  FileX2,
  Folder,
  FolderOpen,
  FolderPlus,
  Highlighter,
  Inbox,
  LibraryBig,
  ListFilter,
  PenLine,
  Plus,
  Search,
  Share2,
  Star,
  Tag,
  X,
  PanelLeft,
  PanelRight,
  BookmarkPlus,
} from "lucide-react";
import { Button, Empty, Status, api, useDesk, useConfirm } from "./base";
import {
  comparePapers,
  findAnnotations,
  emptyFilter,
  facets,
  filterPapers,
  folderTree,
  selectItems,
  setMembership,
} from "./organize";
import { copyText } from "./citations";
import { Information, Batch, Organizer, lineTitle } from "./libraryPanels";

const statusIcons = {
  all: LibraryBig,
  star: Star,
  loose: Inbox,
  marked: Highlighter,
  missing: FileX2,
};
const hotkeyTarget = (e) =>
  !e.target.closest(
    'input:not([type="checkbox"]),textarea,select,dialog:not(.demo-window),[contenteditable]',
  );
export default function CollectionBrowser({ Attach }) {
  const {
    pid,
    ui,
    papers,
    query,
    setQ,
    selected,
    setCurr,
    open,
    t,
    en,
    save,
    edit,
    show,
    notify,
    focusRecord,
    drain,
    librarySession,
    demo,
  } = useDesk();
  const confirm = useConfirm(),
    [dialog, setDialog] = useState(null),
    [panel, setPanel] = useState(""),
    [filter, setFilter] = useState(
      () => librarySession.current[pid]?.filter || emptyFilter,
    ),
    [sort, order] = useState(
      () =>
        librarySession.current[pid]?.sort || { column: "year", direction: -1 },
    ),
    [checked, pick] = useState(new Set()),
    anchor = useRef(""),
    list = useRef(null),
    [tagQ, findTag] = useState(""),
    [drop, dropping] = useState(""),
    [textHits, match] = useState([]),
    [folded, fold] = useState(new Set());
  const sk = "shelves_" + pid,
    vk = "savedFilters_" + pid,
    shelves = ui[sk] || [],
    saved = ui[vk] || [];
  const folders = useMemo(() => folderTree(shelves), [shelves]);
  const current = folders.find((s) => s.id === filter.shelf);
  const { groups, tags } = useMemo(
    () => facets(papers, folders, ui),
    [papers, folders, ui],
  );
  const q = query.trim();
  const annotations = useMemo(
    () => findAnnotations(papers, ui, q),
    [papers, ui, q],
  );
  const noteIds = useMemo(
    () => new Set(textHits.filter((x) => x.note).map((x) => x.id)),
    [textHits],
  );
  const hits = useMemo(
    () =>
      new Map([
        ...textHits.map((x) => [x.id, x.page]),
        ...Array.from(annotations, ([id, m]) => [id, m.page]),
      ]),
    [textHits, annotations],
  );
  const read = (p) => open(p, hits.get(p.id), annotations.get(p.id)?.id);
  const shown = useMemo(
    () =>
      filterPapers(papers, filter, groups, folders, q, hits).sort(
        comparePapers(sort),
      ),
    [papers, filter, groups, folders, q, hits, sort],
  );
  const batch = shown.filter((x) => checked.has(x.id));
  const p =
    batch.length === 1
      ? batch[0]
      : shown.find((x) => x.id === selected?.id) || shown[0];
  const targets = batch.length ? batch : p ? [p] : [];
  const ids = targets.map((x) => x.id);
  const labels = {
    all: t("全部文献", "All papers"),
    star: t("已收藏", "Starred"),
    loose: t("未分类", "Unfiled"),
    marked: t("有批注", "Annotated"),
    missing: t("待补 PDF", "Missing PDF"),
    pdf: t("已有 PDF", "With PDF"),
    unread: t("未读", "Unread"),
    reading: t("在读", "Reading"),
    done: t("已读", "Read"),
  };
  const clear = () => {
    pick(new Set());
    anchor.current = "";
  };
  const apply = (next, term = query) => {
    setFilter(next);
    setQ(term);
    clear();
    setPanel("");
    list.current?.scrollTo(0, 0);
  };
  const reset = () => {
    findTag("");
    apply(emptyFilter, "");
  };
  useEffect(() => {
    librarySession.current[pid] = { filter, sort };
  }, [filter, sort, pid]);
  useEffect(() => {
    if (focusRecord && !demo) reset();
  }, [focusRecord]);
  useEffect(() => {
    if (filter.shelf && !current) setFilter({ ...filter, shelf: "" });
  }, [filter.shelf, current]);
  useEffect(() => {
    match([]);
    clear();
    list.current?.scrollTo(0, 0);
    if (!q || q.length > 200) return;
    if (demo) {
      const visibleText = (node) =>
        node?.type === "text"
          ? node.text
          : node?.content?.map(visibleText).join("") || "";
      match(
        papers
          .filter((p) =>
            visibleText(ui["note_" + p.id])
              .toLowerCase()
              .includes(q.toLowerCase()),
          )
          .map(({ id }) => ({ id, note: true })),
      );
      return;
    }
    let live = true;
    const timer = setTimeout(async () => {
      try {
        await drain();
        if (!live) return;
        const data = await api("match", { q, project: pid });
        if (live) match(data);
      } catch (e) {
        if (live) notify(e.message);
      }
    }, 260);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [q, pid]);
  const toggle = (id, range = false) => {
    const next = selectItems(checked, shown, id, anchor.current, range);
    pick(next);
    if (!range || !anchor.current) anchor.current = id;
    setCurr(next.size === 1 ? [...next][0] : id);
  };
  const toggleTag = (tag) =>
    apply({
      ...filter,
      tags: filter.tags.includes(tag)
        ? filter.tags.filter((x) => x !== tag)
        : [...filter.tags, tag],
    });
  const activeFilter = Boolean(
    filter.shelf ||
    filter.mode !== "all" ||
    filter.progress ||
    q ||
    filter.tags.length,
  );
  const newShelf = (withIds = false) =>
    setDialog({
      kind: "folder",
      ids: withIds ? ids : [],
      parent: current?.id || "",
    });
  const cite = (tab = "cite") => {
    if (targets.length) show({ cite: targets, tab });
  };
  const quick = async (inline) => {
    try {
      const { formatCitations } = await import("./citeEngine");
      const v = await formatCitations(
        targets,
        ui.citeStyle || "gb",
        ui.citeLocale || (en ? "en-US" : "zh-CN"),
      );
      await copyText(inline ? v.inline : v.entries.join("\n\n"), notify, t);
    } catch (e) {
      notify(e.message);
    }
  };
  const selectAll = () => {
    if (batch.length === shown.length) clear();
    else pick(new Set(shown.map((x) => x.id)));
  };
  const sortBy = (column) =>
    order({
      column,
      direction:
        sort.column === column ? -sort.direction : column === "year" ? -1 : 1,
    });
  const addTo = async (id, keys, adding = true) => {
    if (!(await save(sk, setMembership(shelves, id, keys, adding)))) return;
    notify(
      (adding
        ? t("已加入分类", "Added to collection")
        : t("已从分类移除，文献仍在库中", "Removed from collection only")) +
        " · " +
        keys.length,
    );
  };
  const keys = (e) => {
    if (!hotkeyTarget(e) || window.getSelection()?.toString()) return;
    if (e.key === "Escape") {
      clear();
      setPanel("");
    }
    if (!targets.length) return;
    const k = e.key.toLowerCase();
    if (e.ctrlKey || e.metaKey) {
      if (k === "a" && !e.shiftKey) {
        e.preventDefault();
        selectAll();
      }
      if (e.shiftKey && ["c", "a"].includes(k)) {
        e.preventDefault();
        quick(k === "a");
      }
    }
  };
  const title = current?.name || labels[filter.mode];
  const rendered = new Set();
  const acceptsFiles = (e) =>
    e.dataTransfer.types.includes("Files") &&
    !e.target.closest("[contenteditable],dialog:not(.demo-window)");
  const dropFolder = (e) =>
    e.target.closest("[data-folder]")?.dataset.folder || current?.id || "";
  const dropTarget = folders.find((f) => f.id === drop);

  return (
    <div
      className={"catalog " + (panel ? "reveal-" + panel : "")}
      onKeyDown={keys}
      onDragOver={(e) => {
        if (!acceptsFiles(e)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = demo ? "none" : "copy";
        if (!demo) dropping(dropFolder(e) || "*");
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) dropping("");
      }}
      onDrop={(e) => {
        dropping("");
        if (!acceptsFiles(e)) return;
        e.preventDefault();
        if (demo || !e.dataTransfer.files.length) return;
        show({
          pdfFiles: Array.from(e.dataTransfer.files),
          collection: dropFolder(e),
        });
      }}
    >
      {!!drop && (
        <div className="file-hint" role="status">
          <FileText size={18} />
          {t("松开以导入到", "Drop to import into")}「
          {dropTarget?.name || t("当前课题", "this topic")}」
        </div>
      )}
      <div className="cat-bar row">
        <Button
          className="cat-menus"
          icon={PanelLeft}
          title={t("显示分类与标签", "Show collections and tags")}
          onClick={() => setPanel(panel === "filters" ? "" : "filters")}
        />
        <h1>{t("文献库", "Library")}</h1>
        <span className="count">{papers.length}</span>
        <span className="spacer" />
        {demo ? (
          <Button
            className="outline"
            icon={BookMarked}
            disabled={!targets.length}
            onClick={() => cite("export")}
          >
            {t("导出题录", "Export")}
          </Button>
        ) : (
          <>
            <Button icon={Search} onClick={() => show("import-search")}>
              {t("发现论文", "Discover")}
            </Button>
            <Button
              icon={BookText}
              className="outline"
              onClick={() =>
                show({ importTab: "refs", collection: current?.id })
              }
            >
              {t("导入题录", "Import references")}
            </Button>
            <Button
              icon={Plus}
              className="primary"
              onClick={() =>
                show({ importTab: "local", collection: current?.id })
              }
            >
              {t("导入文献", "Import")}
            </Button>
          </>
        )}
      </div>
      <div className="cat-frame">
        {panel === "filters" && (
          <button
            className="cat-scrim"
            aria-label={t("关闭分类", "Close collections")}
            onClick={() => setPanel("")}
          />
        )}
        <aside
          className="cat-rail scroll"
          aria-label={t("分类与筛选", "Collections and filters")}
        >
          <div className="rail-heading">
            {t("文献视图", "Library views")}
            <span className="spacer" />
            <Button
              className="cat-menus"
              icon={X}
              title={t("关闭筛选", "Close filters")}
              onClick={() => setPanel("")}
            />
          </div>
          {Object.entries(statusIcons).map(([mode, Icon]) => (
            <button
              key={mode}
              className={
                "rail-entry" +
                (!current && filter.mode === mode ? " chosen" : "")
              }
              onClick={() => apply({ ...filter, mode, shelf: "" })}
            >
              <Icon size={15} />
              <span>{labels[mode]}</span>
              <em>{groups[mode]?.size || 0}</em>
            </button>
          ))}
          <div className="rail-heading">
            {t("我的分类", "Collections")}
            <span className="spacer" />
            <Button
              icon={FolderPlus}
              title={t("新建分类", "New collection")}
              onClick={() => newShelf()}
            />
          </div>
          {!folders.length && (
            <button className="rail-new" onClick={() => newShelf()}>
              <Plus size={14} />
              {t("新建分类", "New collection")}
            </button>
          )}
          {folders.map((s) => {
            if (s.depth && (!rendered.has(s.parent) || folded.has(s.parent)))
              return null;
            rendered.add(s.id);
            const active = current?.id === s.id,
              Icon = active ? FolderOpen : Folder;
            return (
              <div
                data-folder={s.id}
                className={
                  "rail-folder" + (active || drop === s.id ? " chosen" : "")
                }
                key={s.id}
                style={{ paddingLeft: Math.min(s.depth, 4) * 10 }}
                onDragOver={(e) => {
                  if (
                    e.dataTransfer.types.includes("application/x-desk-papers")
                  ) {
                    e.preventDefault();
                    e.dataTransfer.dropEffect = "copy";
                  }
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  const raw = new Set(
                    e.dataTransfer
                      .getData("application/x-desk-papers")
                      .split(","),
                  );
                  const keys = papers
                    .filter((p) => raw.has(p.id))
                    .map((p) => p.id);
                  if (keys.length) addTo(s.id, keys);
                }}
              >
                {!!s.children.length && (
                  <button
                    title={s.name}
                    aria-expanded={!folded.has(s.id)}
                    className="fold"
                    onClick={() => {
                      const next = new Set(folded);
                      if (!next.delete(s.id)) next.add(s.id);
                      fold(next);
                    }}
                  >
                    <ChevronRight size={13} />
                  </button>
                )}
                <button
                  className="rail-entry"
                  title={s.name}
                  onClick={() => apply({ ...filter, shelf: s.id, mode: "all" })}
                >
                  <Icon size={15} />
                  <span>{s.name}</span>
                  <em>{papers.filter((p) => s.included.has(p.id)).length}</em>
                </button>
              </div>
            );
          })}
          {saved.length > 0 && (
            <div className="rail-heading">
              {t("已保存的检索", "Saved searches")}
            </div>
          )}
          {saved.map((s) => (
            <div className="rail-folder" key={s.id}>
              <button
                className="rail-entry"
                title={s.name}
                onClick={() => apply(s.filter, s.query)}
              >
                <ListFilter size={15} />
                <span>{s.name}</span>
              </button>
              <Button
                className="small-action"
                title={t("移除检索", "Remove saved search") + " " + s.name}
                icon={X}
                onClick={async () => {
                  if (
                    await confirm(
                      t("移除已保存的检索", "Remove search"),
                      s.name,
                    )
                  )
                    save(
                      vk,
                      saved.filter((i) => i.id !== s.id),
                    );
                }}
              />
            </div>
          ))}
          <div className="rail-heading">
            {t("标签", "Tags")}
            <span className="spacer" />
            {tags.length}
          </div>
          {tags.length > 7 && (
            <input
              className="tag-query"
              value={tagQ}
              onChange={(e) => findTag(e.target.value)}
              placeholder={t("筛选标签", "Filter tags")}
            />
          )}
          {!tags.length && (
            <small className="rail-hint">
              {t("选择文献后可批量添加标签", "Select items to add tags")}
            </small>
          )}
          {tags
            .filter(([name]) => name.toLowerCase().includes(tagQ.toLowerCase()))
            .map(([name, count]) => (
              <button
                className={
                  "rail-entry tag-entry" +
                  (filter.tags.includes(name) ? " chosen" : "")
                }
                aria-pressed={filter.tags.includes(name)}
                key={name}
                title={name}
                onClick={() => toggleTag(name)}
              >
                {filter.tags.includes(name) ? (
                  <Check size={14} />
                ) : (
                  <Tag size={13} />
                )}
                <span>{name}</span>
                <em>{count}</em>
              </button>
            ))}
        </aside>
        <section className="cat-main">
          <div className="cat-tools row wrap">
            <strong title={title}>
              {title} <small>{shown.length}</small>
            </strong>
            {current && (
              <Button
                title={t("管理分类", "Manage collection")}
                icon={PenLine}
                onClick={() => setDialog({ kind: "folder", folder: current })}
              />
            )}
            <span className="spacer" />
            <select
              aria-label={t("阅读状态筛选", "Filter by status")}
              value={filter.progress || ""}
              onChange={(e) => apply({ ...filter, progress: e.target.value })}
            >
              <option value="">{t("不限进度", "Any status")}</option>
              {["unread", "reading", "done", "pdf"].map((x) => (
                <option key={x} value={x}>
                  {labels[x]}
                </option>
              ))}
            </select>
            <Button
              icon={BookmarkPlus}
              title={t("保存当前检索", "Save current search")}
              disabled={!activeFilter}
              onClick={() => setDialog({ kind: "search" })}
            />
          </div>
          {activeFilter && (
            <div className="cat-chips row wrap">
              {q && (
                <button onClick={() => setQ("")}>
                  <Search size={12} />
                  {q}
                  <X size={11} />
                </button>
              )}
              {filter.tags.map((tag) => (
                <button key={tag} onClick={() => toggleTag(tag)}>
                  {tag}
                  <X size={11} />
                </button>
              ))}
              {filter.progress && (
                <button onClick={() => apply({ ...filter, progress: "" })}>
                  {labels[filter.progress]}
                  <X size={11} />
                </button>
              )}
              {filter.mode !== "all" && (
                <button onClick={() => apply({ ...filter, mode: "all" })}>
                  {labels[filter.mode]}
                  <X size={11} />
                </button>
              )}
              <button className="clear" onClick={reset}>
                {t("清空筛选", "Clear all")}
              </button>
            </div>
          )}
          <div className="cat-actions row wrap">
            <small aria-live="polite">
              {batch.length
                ? t("已选 " + batch.length, batch.length + " selected")
                : t("当前文献", "Active paper")}
            </small>
            {!!batch.length && (
              <Button
                icon={X}
                title={t("取消选择", "Clear selection")}
                onClick={clear}
              />
            )}
            <span className="spacer" />
            <Button
              icon={FolderPlus}
              disabled={!targets.length}
              onClick={() =>
                shelves.length
                  ? setDialog({ kind: "file", ids })
                  : newShelf(true)
              }
            >
              {t("分类", "File")}
            </Button>
            <Button
              icon={Tag}
              title={t("添加标签", "Add tags")}
              disabled={!targets.length}
              onClick={() => setDialog({ kind: "tags" })}
            />
            <Button
              icon={BookMarked}
              disabled={!targets.length}
              onClick={() => cite()}
            >
              {t("引用", "Cite")}
            </Button>
            <Button
              icon={Share2}
              disabled={!targets.length}
              onClick={() => cite("share")}
            >
              {t("分享", "Share")}
            </Button>
            <Button
              className="detail-trigger"
              icon={PanelRight}
              disabled={!p}
              title={t("显示详情", "Show details")}
              onClick={() => setPanel("detail")}
            />
          </div>
          <div className="cat-grid scroll" ref={list}>
            <div className="grid-row grid-header">
              <input
                type="checkbox"
                aria-label={t("全选当前结果", "Select all results")}
                disabled={!shown.length}
                checked={!!shown.length && batch.length === shown.length}
                ref={(el) => {
                  if (el)
                    el.indeterminate =
                      batch.length > 0 && batch.length < shown.length;
                }}
                onChange={selectAll}
              />
              <File size={14} />
              {Object.entries({
                title: t("标题", "Title"),
                authors: t("作者", "Author"),
                venue: t("出版物", "Publication"),
                year: t("年份", "Year"),
                status: t("进度", "Status"),
              }).map(([col, label]) => {
                const SortIcon = sort.direction === 1 ? ArrowUp : ArrowDown;
                return (
                  <button
                    key={col}
                    className={
                      "cell-" + col + (sort.column === col ? " sorted" : "")
                    }
                    onClick={() => sortBy(col)}
                  >
                    {label}
                    {sort.column === col && <SortIcon size={12} />}
                  </button>
                );
              })}
              <Star size={13} />
            </div>
            {!shown.length && (
              <Empty
                icon={LibraryBig}
                title={t("没有符合条件的文献", "No matching papers")}
              >
                <Button className="outline" onClick={reset}>
                  {t("显示全部文献", "Show all papers")}
                </Button>
              </Empty>
            )}
            {shown.map((item, i) => (
              <div
                key={item.id}
                data-ref={item.id}
                className={
                  "grid-row grid-item" +
                  (p === item ? " active" : "") +
                  (checked.has(item.id) ? " checked" : "")
                }
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.effectAllowed = "copy";
                  e.dataTransfer.setData(
                    "application/x-desk-papers",
                    checked.has(item.id) ? ids.join(",") : item.id,
                  );
                }}
                onClick={(e) => {
                  if (e.target.closest("button,input")) return;
                  if (e.ctrlKey || e.metaKey || e.shiftKey)
                    return toggle(item.id, e.shiftKey);
                  setCurr(item.id);
                  clear();
                  anchor.current = item.id;
                  setPanel("detail");
                }}
                onDoubleClick={(e) => {
                  if (!e.target.closest("button,input")) read(item);
                }}
                tabIndex={p === item ? 0 : -1}
                onKeyDown={(e) => {
                  if (e.target !== e.currentTarget) return;
                  if (e.key === "Enter") read(item);
                  if (e.key === " ") {
                    e.preventDefault();
                    toggle(item.id, e.shiftKey);
                  }
                  if (["ArrowDown", "ArrowUp"].includes(e.key)) {
                    e.preventDefault();
                    const dest = shown[i + (e.key === "ArrowUp" ? -1 : 1)];
                    if (dest) {
                      if (e.shiftKey) {
                        if (!anchor.current) anchor.current = item.id;
                        toggle(dest.id, true);
                      } else {
                        clear();
                        setCurr(dest.id);
                      }
                      list.current
                        .querySelector('[data-ref="' + dest.id + '"]')
                        ?.focus();
                    }
                  }
                }}
              >
                <input
                  type="checkbox"
                  aria-label={t("选择 ", "Select ") + item.title}
                  checked={checked.has(item.id)}
                  onChange={(e) => toggle(item.id, e.nativeEvent.shiftKey)}
                />
                {item.available ? (
                  <FileText className="has-pdf" size={16} aria-label="PDF" />
                ) : (
                  <File
                    className="no-pdf"
                    size={15}
                    aria-label={t("仅题录", "Reference only")}
                  />
                )}
                <div className="grid-name" title={item.title}>
                  <strong>{lineTitle(item, en)}</strong>
                  <small>
                    {noteIds.has(item.id) && !annotations.has(item.id) && (
                      <em>{t("笔记", "Note")} · </em>
                    )}
                    {hits.get(item.id) && (
                      <em>
                        {annotations.has(item.id)
                          ? t("批注", "Annotation")
                          : t("正文", "Text")}{" "}
                        p.{hits.get(item.id)} ·{" "}
                      </em>
                    )}
                    {item.name &&
                      item.name !== item.title &&
                      !item.title.startsWith(item.name) && (
                        <b>{item.name} · </b>
                      )}
                    <span className="byline">
                      {item.authors || item.venue || "—"}
                    </span>
                    <span className="tagline">
                      {(item.tags || []).slice(0, 3).join(" · ") ||
                        item.venue ||
                        "—"}
                    </span>
                  </small>
                </div>
                <span className="cell-authors" title={item.authors}>
                  {item.authors || "—"}
                </span>
                <span className="cell-venue" title={item.venue}>
                  {item.venue || "—"}
                </span>
                <span className="cell-year">{item.year || "—"}</span>
                <span className="cell-status">
                  <Status value={item.status || "unread"} />
                </span>
                <Button
                  title={
                    item.starred ? t("取消收藏", "Unstar") : t("收藏", "Star")
                  }
                  className={item.starred ? "favorite" : ""}
                  icon={Star}
                  onClick={() => edit(item.id, { starred: !item.starred })}
                />
              </div>
            ))}
          </div>
          <div className="table-foot row">
            <small>
              {t("共 " + shown.length + " 篇", shown.length + " papers")} ·{" "}
              {shown.filter((p) => p.available).length} PDF
            </small>
            <span className="spacer" />
            <button onClick={() => sortBy("authors")}>
              {t("作者排序", "Sort by author")}
            </button>
            <button onClick={() => sortBy("venue")}>
              {t("出版物排序", "Sort by venue")}
            </button>
          </div>
        </section>
        <aside
          className="cat-info scroll"
          aria-label={t("文献详情", "Paper details")}
        >
          <Button
            icon={ArrowLeft}
            className="info-back"
            onClick={() => setPanel("")}
          >
            {t("返回列表", "Back to list")}
          </Button>
          {batch.length > 1 ? (
            <Batch
              papers={batch}
              file={() =>
                shelves.length
                  ? setDialog({ kind: "file", ids })
                  : newShelf(true)
              }
              tags={() => setDialog({ kind: "tags" })}
              cite={cite}
              clear={clear}
            />
          ) : p ? (
            <Information
              key={p.id}
              p={p}
              read={() => read(p)}
              Attach={Attach}
              page={hits.get(p.id)}
              noteHit={noteIds.has(p.id) && !annotations.has(p.id)}
              folders={folders}
              addTo={addTo}
              tag={toggleTag}
            />
          ) : (
            <Empty title={t("选择一篇文献查看详情", "Select a paper")} />
          )}
        </aside>
      </div>
      {dialog && (
        <Organizer
          key={dialog.kind}
          {...{
            dialog,
            filter,
            targets,
            shelves,
            folders,
            saved,
            sk,
            vk,
            addTo,
          }}
          close={() => setDialog(null)}
          newShelf={() => newShelf(true)}
          unfold={(id) => fold(new Set([...folded].filter((k) => k !== id)))}
        />
      )}
    </div>
  );
}
