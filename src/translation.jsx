import React, { useState, useRef, useEffect } from "react";
import {
  Languages,
  History,
  ArrowDownToLine,
  PenLine,
  RotateCw,
  Focus,
  Square,
  Sparkles,
  Check,
  SlidersHorizontal,
  ChevronDown,
} from "lucide-react";
import Markdown from "react-markdown";
import math from "remark-math";
import gfm from "remark-gfm";
import katex from "rehype-katex";
import {
  Action,
  Button,
  Modal,
  Note,
  api,
  useDesk,
  useLoad,
  useConfirm,
  link,
  download,
} from "./base";
import { ModelButton } from "./models";
import { createPortal } from "react-dom";
import ParallelPage from "./parallel";
import {
  translationTasks,
  remainingPages,
  isLayoutDone,
} from "./translationTasks";

const kinds = {
  heading: "标题",
  text: "正文",
  caption: "图表说明",
  figure: "原图",
  diagram: "图内文字",
  cell: "表格文字",
  formula: "公式或符号",
  table: "表格",
  reference: "参考文献",
  metadata: "页眉与署名",
};
function Render({ value }) {
  return (
    <div className="translation">
      <Markdown
        remarkPlugins={[math, gfm]}
        rehypePlugins={[katex]}
        components={{
          img: () => null,
          a: ({ href, children }) => (
            <a target="_blank" rel="noreferrer" href={link(href)}>
              {children}
            </a>
          ),
        }}
      >
        {value}
      </Markdown>
    </div>
  );
}
function OriginalBlock({ block, original, locate }) {
  const ref = useRef();
  useEffect(() => {
    if (!original || !block.box) return;
    const [x, y, w, h] = block.box;
    const crop = ref.current;
    const padX = Math.ceil(original.width * 0.006),
      padY = Math.ceil(original.height * 0.004);
    const left = Math.max(0, Math.floor(x * original.width) - padX);
    const top = Math.max(0, Math.floor(y * original.height) - padY);
    crop.width = Math.min(
      original.width - left,
      Math.ceil((x + w) * original.width) - left + padX,
    );
    crop.height = Math.min(
      original.height - top,
      Math.ceil((y + h) * original.height) - top + padY,
    );
    crop
      .getContext("2d")
      .drawImage(
        original,
        left,
        top,
        crop.width,
        crop.height,
        0,
        0,
        crop.width,
        crop.height,
      );
  }, [original, block.box]);
  return original && block.box ? (
    <button
      className="tr-crop"
      onClick={() => locate(block)}
      title={"在原文中查看" + kinds[block.kind] + " " + block.id}
    >
      <canvas ref={ref} aria-label={kinds[block.kind] + "原貌"} />
    </button>
  ) : null;
}
export default function Translation({
  original,
  parallel,
  tools,
  doc,
  setDoc,
  num,
  locate,
  highlight,
  children,
}) {
  const { ui, ask, save, provider, route, notify, t, allowCrops } = useDesk(),
    confirm = useConfirm();
  const id = doc.id,
    tr = doc.translations[num];
  const [preview] = useLoad(
    parallel ? null : "paragraphs/" + id + "/" + num + "?layout=true",
    doc.texts[num - 1]?.text,
  );
  const [edit, set] = useState(null),
    [prior, compare] = useState(null),
    [exportOpen, setExportOpen] = useState(false),
    [bilingual, showOriginal] = useState(true),
    [onlyIssues, filter] = useState(false),
    [context, withContext] = useState(ui.trContext !== false),
    [glossary, gloss] = useState(ui.glossary || "");
  const task = React.useSyncExternalStore(translationTasks.subscribe, () =>
    translationTasks.get(id),
  );
  const busy = task
    ? "第 " + task.page + " 页 · " + task.current + "/" + task.total
    : "";
  const stop = () => {
    translationTasks.stop(id);
    notify("本页完成后停止");
  };
  useEffect(() => {
    filter(false);
  }, [num]);
  const parts = tr?.parts || (tr ? [] : preview?.parts || []),
    prose = parts.filter((p) => p.translate),
    warn = prose.filter((p) => p.issues?.length),
    retry = warn.filter(
      (b) => !b.edited && b.issues.some((x) => x !== "行内公式请核对原图"),
    ),
    done = prose.filter((p) => p.target).length;
  const protectedBlocks = parts.length - prose.length;
  const progress = Object.values(doc.translations).filter(isLayoutDone).length;
  const canFill = tr?.parts && !isLayoutDone(tr);
  const remaining = remainingPages(doc, num);
  const pageAction = canFill ? "补译图文" : tr ? "重译本页" : "翻译本页";
  const apply = (page, value) =>
    setDoc((d) =>
      d?.id === id
        ? {
            ...d,
            translations: { ...d.translations, [page]: value },
          }
        : d,
    );
  const translate = async (all = false, keys = null, fillOnly = all) => {
    const pages = all ? remaining : [num];
    if (!pages.length)
      return notify("已完成版式翻译。纯文字译页可在对应页选择重译。");
    const targets = pages.map((page) => ({
      page,
      old: doc.translations[page],
      selected: keys ?? undefined,
    }));
    const sample =
      (keys
        ? parts.find((p) => keys.includes(p.id))?.source
        : all
          ? doc.texts[pages[0] - 1]?.text
          : prose[0]?.source) || "";
    if (
      !(await confirm(
        "翻译至简体中文 · " + provider,
        doc.title +
          "\n\n将发送标题、术语表和" +
          (all ? " " + pages.length + " 页" : "第 " + num + " 页") +
          (keys ? "的选中段落及少量同页上下文" : "的提取文本") +
          (context ? "，另附每页相邻两页首尾各最多 360 字符" : "") +
          "。" +
          (keys
            ? ""
            : allowCrops
              ? "优先在本机识别图中文字，必要时将插图裁片发送给所选模型。"
              : "图中文字只在本机识别，不发送插图。") +
          "不发送 PDF 文件、工作台笔记或批注。逐页使用模型额度，缺段时最多自动补译一次。" +
          (fillOnly
            ? "已对齐的译文和手工校订会保留。"
            : keys
              ? "仅替换选中段落，含其中的手工校订。"
              : tr?.parts
                ? "将替换机器译文，保留已校订段落。"
                : tr
                  ? "将替换本页旧版译文。"
                  : "") +
          (all && targets.some((t) => t.old && !t.old.parts)
            ? "旧版纯文字机译将重新排版翻译，可恢复上一版。"
            : "") +
          (parallel
            ? all
              ? "\n\n优先翻译当前页。可切换论文或去做笔记，保持工作台打开即可。每页自动保存，可随时停止后续翻译。"
              : ""
            : "\n\n术语表\n" +
              [preview?.terms, glossary]
                .filter(Boolean)
                .join("\n")
                .slice(0, 800) +
              "\n\n原文预览\n" +
              sample.slice(0, 380)),
        "开始翻译",
      ))
    )
      return;
    const { incomplete, stopped } = await translationTasks.run(
      id,
      targets,
      {
        mode: "translate",
        layout: true,
        fillOnly,
        visionConsent: !keys && allowCrops,
        provider: route,
        glossary,
        contextPages: context,
        consent: true,
      },
      (data) => api("assist", data),
    );
    if (incomplete.length)
      notify(
        "第 " +
          incomplete.join("、") +
          " 页未全部译完，已保留原文和已完成的译文。",
      );
    else if (stopped) notify("翻译已停止，已完成的页面已保存。");
    else if (all) notify(doc.name + " · 版式翻译完成，已保存到本机。");
  };
  const correct = (block) =>
    set({
      page: num,
      previous: tr,
      segment: block?.id,
      source: block?.source,
      text: block ? block.target || "" : tr?.text || "",
    });
  const exportMd = () => {
    const items = doc.texts.map(({ page }) => {
      const val = doc.translations[page];
      return (
        "## 第 " +
        page +
        " 页\n\n" +
        (val?.parts
          ?.map(
            (b) =>
              b.source +
              "\n\n" +
              (b.translate ? b.target || "【未译】" : "【保留原文】"),
          )
          .join("\n\n") ||
          val?.text ||
          "【未译】")
      );
    });
    download(
      id + "-parallel.md",
      "# " + doc.title + "\n\n" + items.join("\n\n"),
      "text/markdown;charset=utf-8",
    );
  };
  if (parallel)
    return (
      <>
        {tools &&
          createPortal(
            <>
              <small className="layout-count" title="已完成版式翻译的页数">
                {progress} / {doc.pages} 页
              </small>
              {busy ? (
                <Button icon={Square} disabled={task?.stopping} onClick={stop}>
                  {task?.stopping ? "即将停止" : "停止"} · {busy}
                </Button>
              ) : (
                <>
                  <Action
                    className={remaining.length ? "primary" : ""}
                    icon={Languages}
                    onClick={() => translate(!!remaining.length)}
                  >
                    {!remaining.length
                      ? "重译本页"
                      : progress
                        ? "继续翻译"
                        : "翻译全文"}
                  </Action>
                  {remaining.length > 0 && (
                    <Action onClick={() => translate(false, null, !!canFill)}>
                      {pageAction}
                    </Action>
                  )}
                </>
              )}
              <Button
                title="导出版式 PDF"
                icon={ArrowDownToLine}
                onClick={() => setExportOpen(true)}
              >
                导出
              </Button>
            </>,
            tools,
          )}
        <ParallelPage
          {...{ id, num, original, translate, busy, progress }}
          total={doc.pages}
          hasRemaining={!!remaining.length}
          value={tr}
        />
        {exportOpen && (
          <Modal title="导出版式 PDF" close={() => setExportOpen(false)}>
            <small>
              并排导出只收录已有版式译文的页面，左侧原文、右侧中文。其他 PDF
              保留未译原页。
            </small>
            {Object.values(doc.translations).some((entry) =>
              entry.parts?.some((b) => b.target),
            ) && (
              <a
                className="btn primary"
                download
                href={"/api/layout-export/" + id + "?paired=true"}
              >
                左右对照 PDF · 已译页
              </a>
            )}
            {tr?.parts?.some((b) => b.target) && (
              <a
                className="btn outline"
                download
                href={"/api/layout-export/" + id + "?paired=true&number=" + num}
              >
                左右对照 PDF · 本页
              </a>
            )}
            <a
              className="btn outline"
              download
              href={"/api/layout-export/" + id + "?bilingual=false"}
            >
              中文 PDF
            </a>
            <a
              className="btn outline"
              download
              href={"/api/layout-export/" + id}
            >
              逐页交替双语 PDF
            </a>
            <a
              className="btn outline"
              download
              href={"/api/layout-export/" + id + "?number=" + num}
            >
              当前页双语 PDF
            </a>
            <Button onClick={exportMd}>对照 Markdown</Button>
          </Modal>
        )}
      </>
    );
  return (
    <section className="tr-panel">
      <div className="tr-summary">
        <div>
          <b>
            {t("简体中文", "Chinese")} · P.{num}
          </b>
          <small>
            已译 {progress} / {doc.pages} 页
          </small>
        </div>
        <ModelButton />
      </div>
      <div className="row wrap tr-actions">
        {busy ? (
          <Button icon={Square} disabled={task?.stopping} onClick={stop}>
            {task?.stopping ? "即将停止" : "停止"} · {busy}
          </Button>
        ) : (
          <>
            <Action
              icon={Languages}
              className="primary"
              disabled={!tr && !preview}
              onClick={() => translate()}
            >
              {tr ? "重译本页" : "翻译本页"}
            </Action>
            <Action onClick={() => translate(true)}>全文补译</Action>
          </>
        )}
        {tr?.hasPrevious && (
          <Action
            icon={History}
            disabled={!!busy}
            onClick={async () => {
              const revision = await api(
                "translation/" + id + "/" + num + "/previous",
              );
              compare({ revision, page: num, current: tr });
            }}
          >
            对比上一版
          </Action>
        )}
        {!tr?.parts && (
          <Button disabled={!!busy} icon={PenLine} onClick={() => correct()}>
            手动校订
          </Button>
        )}
      </div>
      <div className="tr-links">
        <details>
          <summary>
            <SlidersHorizontal size={14} />
            术语与上下文
          </summary>
          <div className="tr-controls">
            <label className="row option-check">
              <input
                type="checkbox"
                checked={context}
                onChange={(e) => {
                  withContext(e.target.checked);
                  save("trContext", e.target.checked);
                }}
              />
              使用相邻页上下文
            </label>
            {preview?.terms && (
              <details>
                <summary>论文术语建议</summary>
                <pre>{preview.terms}</pre>
              </details>
            )}
            <label>
              自定义术语优先，每行一条
              <textarea
                aria-label="翻译术语表"
                rows={4}
                maxLength={5000}
                placeholder="learning rate = 学习率"
                value={glossary}
                onChange={(e) => gloss(e.target.value)}
                onBlur={() => save("glossary", glossary)}
              />
            </label>
            {children}
          </div>
        </details>
        <details>
          <summary>
            <ArrowDownToLine size={14} />
            导出译文
          </summary>
          <div className="tr-controls">
            <small>
              版式版保留图表。无法安全放入的段落另附补页。未翻译的页面保留原页。
            </small>
            <div className="row wrap">
              <a
                className="btn outline"
                href={"/api/layout-export/" + id + "?number=" + num}
              >
                本页双语 PDF
              </a>
              <a className="btn outline" href={"/api/layout-export/" + id}>
                版式双语 PDF
              </a>
              <a
                className="btn outline"
                href={"/api/layout-export/" + id + "?bilingual=false"}
              >
                版式译文 PDF
              </a>
              <a className="btn" href={"/api/export/" + id + "?bilingual=true"}>
                重排双语 PDF
              </a>
              <a
                className="btn"
                href={"/api/export/" + id + "?bilingual=false"}
              >
                中文 PDF
              </a>
              <Button onClick={exportMd}>对照 Markdown</Button>
            </div>
          </div>
        </details>
      </div>
      {!tr && !!preview && (
        <small className="tr-muted">
          本页识别 {prose.length} 段待译内容，保留 {protectedBlocks}{" "}
          处图表、公式或署名。点击段号定位原文。
        </small>
      )}
      {!tr && !preview && (
        <small>正在识别版面。无文本的扫描页可在「原文文本」中运行 OCR。</small>
      )}
      {tr && !tr.parts && (
        <>
          <small>
            {tr.source === "edited" ? "人工校订" : tr.source} ·
            单页译文，重译后可逐段核对。
          </small>
          <Render value={tr.text} />
        </>
      )}
      {tr?.parts && (
        <>
          <div className="row wrap tr-count">
            <span>
              {done}/{prose.length} 段
            </span>
            <small>{protectedBlocks} 处保留原文</small>
            <span className="spacer" />
            <Button
              onClick={() => showOriginal(!bilingual)}
              className={bilingual ? "active" : ""}
            >
              {bilingual ? "原文对照" : "仅看译文"}
            </Button>
          </div>
          {!!tr.skipped?.length && (
            <Note>本次漏回 {tr.skipped.join("、")}，保留了已有内容。</Note>
          )}
          {warn.length > 0 ? (
            <div className="tr-issues">
              <button onClick={() => filter(!onlyIssues)}>
                {warn.length} 段待核对 · {onlyIssues ? "返回全部" : "只看提示"}
              </button>
              {!!retry.length && (
                <Action
                  disabled={!!busy}
                  onClick={() =>
                    translate(
                      false,
                      retry.map((b) => b.id),
                    )
                  }
                >
                  重译异常段落（{retry.length}）
                </Action>
              )}
            </div>
          ) : (
            <small className="tr-muted">
              <Check size={14} />
              段落与数字检查未发现异常，术语和公式仍需人工核读。
            </small>
          )}
        </>
      )}

      {parts
        .filter((b) => !onlyIssues || !warn.length || b.issues?.length)
        .map((b, i) => (
          <article
            key={num + "-" + b.id}
            className={
              "tr-piece " +
              (highlight === b.id ? "lit " : "") +
              (b.issues?.length ? "review " : "") +
              (b.translate ? "" : "kept")
            }
          >
            <div className="row">
              <Button
                className="tr-locate"
                disabled={!b.box}
                icon={Focus}
                title={"定位原文 " + b.id}
                onClick={() => locate(b)}
              >
                {b.id.slice(1).padStart(2, "0")} · {kinds[b.kind]}
              </Button>
              <span className="spacer" />
              {!b.translate && <small>保留原文</small>}
              {b.translate && (
                <Button
                  icon={Sparkles}
                  title={"就此段提问 " + b.id}
                  onClick={() =>
                    ask(
                      doc.title +
                        " · P." +
                        num +
                        "\n" +
                        b.source +
                        "\n" +
                        (b.target || ""),
                    )
                  }
                />
              )}
              {b.translate && tr && (
                <Action
                  icon={RotateCw}
                  disabled={!!busy}
                  title={"重译此段 " + b.id}
                  onClick={() => translate(false, [b.id])}
                />
              )}
              <Button
                icon={PenLine}
                title={"校订此段 " + b.id}
                disabled={!!busy}
                onClick={() => correct(b)}
              />
            </div>
            {!b.translate ? (
              <>
                {["formula", "table"].includes(b.kind) && (
                  <OriginalBlock
                    block={b}
                    original={original}
                    locate={locate}
                  />
                )}
                <details>
                  <summary>
                    {b.kind === "formula"
                      ? "查看提取文本（公式以原图为准）"
                      : "查看提取文本"}{" "}
                    <ChevronDown size={12} />
                  </summary>
                  <pre>{b.source}</pre>
                </details>
              </>
            ) : (
              <>
                {(bilingual || !b.target) && (
                  <p className="tr-source" lang="en">
                    {b.source}
                  </p>
                )}
                {b.target && <Render value={b.target} />}
                {b.by && (
                  <small className="tr-by">
                    {b.edited ? "人工校订" : b.by}
                  </small>
                )}
                {!!b.issues?.length && (
                  <small className="tr-alert">{b.issues.join(" · ")}</small>
                )}
              </>
            )}
          </article>
        ))}
      {prior && (
        <Modal
          title={"译文版本对比 · 第 " + prior.page + " 页"}
          close={() => compare(null)}
          wide
        >
          <small>每页在本机保存上一次改动前的版本。恢复后可切回当前版。</small>
          <div className="version-compare">
            {[
              [prior.revision, "上一版"],
              [prior.current, "当前版"],
            ].map(([version, label]) => (
              <section key={label}>
                <b>{label}</b>
                <small>
                  {version.source === "edited" ? "人工校订" : version.source}
                </small>
                {version.parts ? (
                  version.parts
                    .filter((b) => b.translate)
                    .map((b) => (
                      <article key={b.id}>
                        <small>
                          {b.id} · {b.by || "未译"}
                        </small>
                        <Render value={b.target || b.source} />
                      </article>
                    ))
                ) : (
                  <Render value={version.text} />
                )}
              </section>
            ))}
          </div>
          {prior.error && <Note>{prior.error}</Note>}
          <div className="row">
            <Button onClick={() => compare(null)}>保留当前版</Button>
            <span className="spacer" />
            <Action
              icon={History}
              className="outline"
              onClick={async () => {
                try {
                  const restored = await api(
                    "translation/" + id + "/" + prior.page + "/restore",
                    { revision: prior.revision, previous: prior.current },
                  );
                  apply(prior.page, restored);
                  compare(null);
                  notify("已恢复上一版译文");
                } catch (e) {
                  compare({ ...prior, error: e.message });
                }
              }}
            >
              恢复上一版
            </Action>
          </div>
        </Modal>
      )}
      {edit && (
        <Modal
          title={
            "校订第 " +
            edit.page +
            (edit.segment ? " · 段落 " + edit.segment.slice(1) : "")
          }
          wide
          close={() => set(null)}
        >
          {edit.source && <p className="tr-source">{edit.source}</p>}
          <textarea
            aria-label="校订译文"
            rows={edit.segment ? 8 : 16}
            value={edit.text}
            onChange={(e) => set({ ...edit, text: e.target.value })}
          />
          {edit.error && <Note>{edit.error}</Note>}
          <Action
            className="primary"
            disabled={!edit.text.trim()}
            onClick={async () => {
              try {
                const r = await api("translation/" + id + "/" + edit.page, {
                  text: edit.text,
                  layout: true,
                  previous: edit.previous || null,
                  segment: edit.segment,
                });
                apply(edit.page, r);
                set(null);
              } catch (e) {
                set({ ...edit, error: e.message });
              }
            }}
          >
            保存译文
          </Action>
        </Modal>
      )}
    </section>
  );
}
