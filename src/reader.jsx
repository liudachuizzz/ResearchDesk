import { tr as localize } from "./labels";
import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  BookOpen,
  ChevronLeft,
  ChevronRight,
  PenTool,
  Minus,
  Plus,
  Highlighter,
  Sparkles,
  Undo2,
  Maximize2,
  Minimize2,
  X,
  Link,
  FileText,
  Download,
  MousePointer2,
  NotebookPen,
  Check,
  BookMarked,
  Lightbulb,
  ScanText,
} from "lucide-react";
import Translation from "./translation";
import { translationTasks } from "./translationTasks";
import {
  Action,
  Button,
  Empty,
  Select,
  api,
  useDesk,
  useLoad,
  useConfirm,
  uid,
  download,
  link,
} from "./base";
import { PaperNotes } from "./notebook";
import { markPosition } from "./excerpts";
import { Attach } from "./library";
import { homepage } from "./literature";
import Pdf from "./pdf";
export default function Reader() {
  const {
    selected: p,
    show,
    focus,
    focusMode,
    focusRecord,
    papers,
    setCurr,
    go,
    edit,
    ui,
    save,
    ask,
    pid,
    t,
  } = useDesk();
  const watch = useCallback(
    (patch) =>
      translationTasks.watch(p?.id, (page, value) => {
        patch((doc) =>
          doc?.id === p?.id
            ? {
                ...doc,
                translations: { ...doc.translations, [page]: value },
              }
            : doc,
        );
      }),
    [p?.id],
  );
  const [doc, setDoc] = useLoad(p ? "paper/" + p.id : null, p?.pages, watch),
    [zoom, scale] = useState(1),
    [mode, setMode] = useState("cursor"),
    [color, ink] = useState("#e34a34"),
    [highlighter, tint] = useState(ui.highlightColor || "#fbd454"),
    [tab, side] = useState("layout"),
    [translationTools, setTranslationTools] = useState(null),
    [sel, select] = useState(null),
    [excerpt, sendToNote] = useState(null),
    [comment, commentOn] = useState(""),
    [width, resize] = useState(40),
    [point, setPoint] = useState(null),
    [raster, setRaster] = useState(null),
    [sync, tie] = useState(true);
  const locating = useRef(false);
  const locate = (block) => {
    locating.current = true;
    setPoint({ ...block });
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        locating.current = false;
      }),
    );
  };
  const num = p?.page || 1,
    marksKey = "marks_" + p?.id,
    marks = ui[marksKey] || [],
    current = marks.filter((m) => m.page === num),
    canvas = useRef(),
    translation = useRef(),
    split = useRef();
  const anchorMark = React.useMemo(() => {
    if (!raster || raster.num !== num || raster.id !== p?.id) return null;
    return markPosition(current.find((m) => m.id === focusRecord));
  }, [num, raster, p?.id, focusRecord]);
  const move = (page) => {
    if (page > 0 && page <= doc?.pages)
      edit(p.id, { page, status: p.status === "done" ? "done" : "reading" });
  };
  useEffect(() => {
    select(null);
    setPoint(null);
    commentOn("");
    if (translation.current) {
      translation.current.scrollTop = 0;
      translation.current.scrollLeft = 0;
    }
  }, [num, p?.id]);
  useEffect(() => {
    const a = canvas.current,
      b = translation.current;
    if (!sync || !["tr", "layout"].includes(tab) || !a || !b) return;
    let active = null;
    const mirror = (from, to) => () => {
      if (locating.current || active === from) return;
      active = to;
      if (tab === "layout") {
        to.scrollTop = from.scrollTop;
        to.scrollLeft = from.scrollLeft;
      } else if (
        from.scrollHeight > from.clientHeight &&
        to.scrollHeight > to.clientHeight
      ) {
        to.scrollTop =
          (from.scrollTop / (from.scrollHeight - from.clientHeight)) *
          (to.scrollHeight - to.clientHeight);
      }
      requestAnimationFrame(() => {
        active = null;
      });
    };
    const f = mirror(a, b),
      r = mirror(b, a);
    a.addEventListener("scroll", f);
    b.addEventListener("scroll", r);
    // Restore the position when Chinese rendering finishes after the user
    // has already scrolled through the original, including after a zoom.
    const paper = tab === "layout" ? b.querySelector(".pdfpaper") : null;
    const resize =
      paper &&
      new ResizeObserver(() => {
        if (paper.clientHeight > 0) f();
      });
    if (resize) resize.observe(paper);
    return () => {
      resize?.disconnect();
      a.removeEventListener("scroll", f);
      b.removeEventListener("scroll", r);
    };
  }, [sync, tab, doc, num, zoom]);
  if (!p)
    return (
      <Empty icon={BookOpen} title={localize("导入一篇论文开始阅读")}>
        <Button onClick={() => show("import")}>{localize("导入 PDF")}</Button>
      </Empty>
    );
  if (!p.available)
    return (
      <Empty icon={FileText} title={p.name + " · 尚未关联原文"}>
        <Attach p={p} />
        {homepage(p) && (
          <a target="_blank" rel="noreferrer" href={homepage(p)}>
            论文出版页 ↗
          </a>
        )}
        {p.preprint && (
          <a target="_blank" rel="noreferrer" href={link(p.preprint)}>
            早期公开稿 ↗
          </a>
        )}
        <Button onClick={() => go("library")}>{localize("返回文献库")}</Button>
      </Empty>
    );
  if (!doc) return <Empty title={localize("正在打开原文")} />;
  function addMark(m, excerpt = false) {
    if (excerpt) {
      sendToNote(m.id);
      side("note");
      focusMode(false);
    }
    save(marksKey, [...marks, { ...m, color: highlighter, comment }]);
    select(null);
    setPoint(null);
    commentOn("");
    window.getSelection()?.removeAllRanges();
  }
  return (
    <div className="column fill">
      <div className="toolbar row wrap">
        <Select
          aria-label={localize("切换文献")}
          value={p.id}
          items={Object.fromEntries(papers.map((p) => [p.id, p.name]))}
          onChange={setCurr}
        />
        <Button
          icon={ChevronLeft}
          title={localize("上一页")}
          disabled={num <= 1}
          onClick={() => move(num - 1)}
        />
        <Select
          aria-label={localize("选择页码")}
          items={Object.fromEntries(
            Array.from({ length: doc.pages }, (_, i) => [
              i + 1,
              i + 1 + " / " + doc.pages,
            ]),
          )}
          value={num}
          onChange={(v) => move(+v)}
        />
        <Button
          icon={ChevronRight}
          title={localize("下一页")}
          disabled={num >= doc.pages}
          onClick={() => move(num + 1)}
        />
        <div className="divider" />
        <Button
          icon={Minus}
          title={localize("缩小")}
          onClick={() => scale(Math.max(0.6, zoom - 0.15))}
        />
        <button onClick={() => scale(1)}>{Math.round(zoom * 100)}%</button>
        <Button
          icon={Plus}
          title={localize("放大")}
          onClick={() => scale(Math.min(3, zoom + 0.15))}
        />
        <div className="divider" />
        <Button
          title={localize("选择文本")}
          className={mode === "cursor" ? "active" : ""}
          icon={MousePointer2}
          onClick={() => setMode("cursor")}
        />
        <Button
          title={localize("手写批注")}
          className={mode === "pen" ? "active" : ""}
          icon={PenTool}
          onClick={() => setMode(mode === "pen" ? "cursor" : "pen")}
        />
        {mode === "pen" && (
          <input
            aria-label="笔迹颜色"
            type="color"
            value={color}
            onChange={(e) => ink(e.target.value)}
          />
        )}
        <Button
          icon={Undo2}
          title={localize("撤销本页最近批注")}
          disabled={!current.length}
          onClick={() =>
            save(
              marksKey,
              marks.filter((m) => m !== current.at(-1)),
            )
          }
        />
        <a
          href={"/api/pdf/" + p.id}
          title={localize("下载原文")}
          className="btn icon"
          download
        >
          <Download size={16} />
        </a>
        <div className="spacer" />
        <Button
          icon={focus ? Minimize2 : Maximize2}
          title={localize("专注模式")}
          onClick={() => focusMode(!focus)}
        />
        <Select
          value={p.status}
          onChange={(status) => edit(p.id, { status })}
          items={{ unread: "未读", reading: "在读", done: "已读" }}
        />
      </div>
      <div className="row readtabs">
        {Object.entries({
          layout: "双语对照",
          tr: "逐段校订",
          note: "笔记与批注",
          evidence: "复现档案",
          text: "原文文本",
          hide: "仅原文",
        }).map(([k, v]) => (
          <Button
            key={k}
            className={k === tab ? "active" : ""}
            onClick={() => side(k)}
          >
            {localize(v)}
          </Button>
        ))}
        <span className="spacer" />
        {tab === "layout" && (
          <div className="row layout-actions" ref={setTranslationTools} />
        )}
        {(tab === "tr" || tab === "layout") && (
          <Button
            title="同步滚动"
            className={sync ? "active" : ""}
            icon={Link}
            onClick={() => tie(!sync)}
          >
            {localize("同步")}
          </Button>
        )}
      </div>
      <div
        className={"reader grow" + (tab === "layout" ? " parallel" : "")}
        ref={split}
      >
        <Pdf
          id={p.id}
          num={num}
          anchor={canvas}
          onRendered={setRaster}
          zoom={zoom}
          mode={mode}
          color={color}
          highlighted={(tab === "tr" && point) || anchorMark}
          marks={current}
          change={(ms) =>
            save(marksKey, [...marks.filter((x) => x.page !== num), ...ms])
          }
          onSelect={(m) => {
            commentOn("");
            select(m);
          }}
        />
        {sel && (
          <div className="selection">
            <div className="row">
              <b>P.{num}</b>
              <span className="cut">{sel.text}</span>
              <span className="spacer" />
              <div className="mark-palette">
                {[
                  ["#fbd454", t("黄色", "Yellow")],
                  ["#7fd3a4", t("绿色", "Green")],
                  ["#86bbef", t("蓝色", "Blue")],
                  ["#f09fbe", t("粉色", "Pink")],
                ].map(([value, label]) => (
                  <button
                    key={value}
                    aria-pressed={highlighter === value}
                    title={label}
                    aria-label={label}
                    style={{ background: value }}
                    onClick={() => {
                      tint(value);
                      save("highlightColor", value);
                    }}
                  >
                    {highlighter === value && <Check size={13} />}
                  </button>
                ))}
              </div>
              <Button
                icon={X}
                title={localize("关闭")}
                onClick={() => select(null)}
              />
            </div>
            <input
              placeholder={localize("为选区添加批注…")}
              value={comment}
              onChange={(e) => commentOn(e.target.value)}
            />
            <div className="row wrap">
              <Button
                icon={Highlighter}
                className="primary"
                onClick={() => addMark(sel)}
              >
                {localize("高亮保存")}
              </Button>
              <Button icon={NotebookPen} onClick={() => addMark(sel, true)}>
                {t("摘入笔记", "Save to note")}
              </Button>
              <Button
                icon={BookMarked}
                onClick={() => show({ cite: [p], page: num })}
              >
                {t("引用", "Cite")}
              </Button>
              <Button
                icon={Sparkles}
                onClick={() => {
                  ask(p.title + " · P." + num + "\n" + sel.text);
                  select(null);
                }}
              >
                {localize("问 AI")}
              </Button>
              <Button
                icon={Lightbulb}
                onClick={() => {
                  save("ideas_" + pid, [
                    {
                      id: uid(),
                      title: comment || sel.text.slice(0, 45),
                      text: sel.text,
                      papers: [p.id],
                      page: num,
                      status: "萌芽",
                    },
                    ...(ui["ideas_" + pid] || []),
                  ]);
                  select(null);
                  go("ideas");
                }}
              >
                {localize("转为想法")}
              </Button>
            </div>
          </div>
        )}
        {tab !== "hide" && (
          <>
            {tab !== "layout" && (
              <div
                className="grip"
                title="拖动调整宽度"
                onPointerDown={(e) =>
                  e.currentTarget.setPointerCapture(e.pointerId)
                }
                onPointerMove={(e) => {
                  if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
                  const b = split.current.getBoundingClientRect();
                  resize(
                    Math.max(
                      25,
                      Math.min(72, ((b.right - e.clientX) / b.width) * 100),
                    ),
                  );
                }}
              />
            )}
            <div
              className={
                tab === "layout"
                  ? "pdfscroll scroll translated-pane"
                  : "readside scroll"
              }
              ref={translation}
              style={tab === "layout" ? undefined : { width: width + "%" }}
            >
              {(tab === "tr" || tab === "layout") && (
                <Translation
                  key={doc.id}
                  parallel={tab === "layout"}
                  tools={translationTools}
                  original={
                    raster?.num === num && raster?.id === doc.id
                      ? raster.canvas
                      : null
                  }
                  doc={doc}
                  setDoc={setDoc}
                  num={num}
                  locate={locate}
                  highlight={point?.id}
                >
                  <LayoutTools id={doc.id} />
                </Translation>
              )}
              {tab === "note" && (
                <>
                  <h3>{p.name} · 阅读笔记</h3>
                  <PaperNotes
                    paper={p}
                    excerpt={excerpt}
                    consumed={() => sendToNote(null)}
                  />
                </>
              )}
              {tab === "text" && (
                <TextPanel doc={doc} num={num} setDoc={setDoc} />
              )}
              {tab === "evidence" && <Evidence doc={doc} move={move} />}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
function TextPanel({ doc, num, setDoc }) {
  const { ask } = useDesk(),
    text = doc.texts[num - 1]?.text;
  return (
    <>
      <div className="row wrap">
        <Button
          icon={Sparkles}
          onClick={() => ask(doc.title + " P." + num + "\n" + text)}
        >
          {localize("问 AI")}
        </Button>
        <Action
          icon={ScanText}
          onClick={async () => {
            await api("ocr/" + doc.id + "/" + num, {});
            setDoc(await api("paper/" + doc.id));
          }}
        >
          {localize("本地 OCR")}
        </Action>
      </div>
      <p className="plaintext">
        {text || "没有可提取的文字。可使用本地 OCR 识别扫描页面。"}
      </p>
    </>
  );
}
function Evidence({ doc, move }) {
  const { ui, save, provider, route } = useDesk(),
    confirm = useConfirm(),
    [fields] = useLoad("evidence/" + doc.id);
  const key = "extract_" + doc.id,
    manual = "checks_" + doc.id,
    items = ui[key],
    notes = ui[manual] || {};
  return (
    <>
      <h3>{localize("复现档案")}</h3>
      <p>
        本地关键词命中只提供查找线索。AI
        提取后会自动匹配原文证据，结论仍需核对。
      </p>
      <div className="row wrap">
        <Action
          className="primary"
          icon={Sparkles}
          onClick={async () => {
            if (
              await confirm(
                "生成复现档案",
                "将向 " +
                  provider +
                  " 发送《" +
                  doc.title +
                  "》全部 " +
                  doc.pages +
                  " 页的提取文本，更新 AI 结论，保留手写核查记录。",
                "发送并提取",
              )
            )
              await save(
                key,
                await api("assist", {
                  paper: doc.id,
                  mode: "extract",
                  provider: route,
                  consent: true,
                }),
              );
          }}
        >
          {localize("提取关键信息")}
        </Action>
        <Button
          icon={Download}
          onClick={() =>
            download(
              doc.id + "-evidence.json",
              JSON.stringify(
                { title: doc.title, doi: doc.doi, fields, items, notes },
                null,
                2,
              ),
            )
          }
        >
          {localize("导出")}
        </Button>
      </div>
      {fields?.map((f) => (
        <details className="evidence" key={f.field}>
          <summary>
            {f.field}{" "}
            <small>
              {notes[f.field] ? "已记录" : f.matches.length + " 条线索"}
            </small>
          </summary>
          {items
            ?.filter((i) => i.field === f.field)
            .map((i, n) => (
              <div className="citation" key={n}>
                {i.value}
                <br />
                <small>
                  {i.verified
                    ? "已匹配原文"
                    : i.page
                      ? "证据待核对"
                      : "未定位页码"}
                </small>{" "}
                {i.page > 0 && (
                  <button onClick={() => move(i.page)}>P.{i.page} ↗</button>
                )}
                <p>{i.quote}</p>
              </div>
            ))}
          {f.matches.map((i, n) => (
            <button
              className="citation"
              key={i.page + "-" + n}
              onClick={() => move(i.page)}
            >
              <b>P.{i.page} ↗</b> {i.quote}
            </button>
          ))}
          <textarea
            rows={3}
            placeholder="手动确认值、差异或缺失信息…"
            defaultValue={notes[f.field]}
            onBlur={(e) =>
              save(manual, { ...notes, [f.field]: e.target.value })
            }
          />
        </details>
      ))}
    </>
  );
}

function LayoutTools({ id }) {
  const [tick, next] = useState(0),
    [info] = useLoad("layout/" + id, tick);
  const confirm = useConfirm();
  useEffect(() => {
    if (info?.job?.state === "running") {
      const timer = setTimeout(() => next((v) => v + 1), 5000);
      return () => clearTimeout(timer);
    }
  }, [info]);
  return (
    <details className="evidence layoutoptions">
      <summary>其他翻译引擎 · PDFMathTranslate</summary>
      <p>
        使用单独安装的 pdf2zh
        命令。它会将原文交给另行配置的服务，输出独立的译文和双语 PDF。
      </p>
      {info?.installed ? (
        <Action
          className="outline"
          disabled={info.job?.state === "running"}
          onClick={async () => {
            if (
              await confirm(
                "交由独立服务翻译",
                "将整篇 PDF 交给本机 pdf2zh，按其配置发送至 " +
                  info.service +
                  "。可能额外收费。",
                "开始",
              )
            ) {
              await api("layout/" + id, {
                consent: true,
                service: info.service,
              });
              next((v) => v + 1);
            }
          }}
        >
          {info.job?.state === "running"
            ? "正在处理"
            : "使用 " + info.service + " 翻译"}
        </Action>
      ) : (
        <small>
          未启用。需独立安装 pdf2zh，并设置 RESEARCHDESK_PDF2ZH_SERVICE。现有
          内置分段翻译不受影响。
        </small>
      )}
      {info?.job?.state === "failed" && (
        <p>转换失败，请检查独立 CLI、模型和服务配置。</p>
      )}
      {info?.job?.outputs?.map((m) => (
        <a className="btn" key={m} href={"/api/layout/" + id + "/" + m}>
          {localize("下载")}
          {m === "dual" ? "双语" : "中文"}版
        </a>
      ))}
    </details>
  );
}
