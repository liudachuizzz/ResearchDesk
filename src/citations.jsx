import React, { useEffect, useMemo, useState } from "react";
import {
  BookMarked,
  Copy,
  Download,
  FileCode2,
  Share2,
  ShieldCheck,
} from "lucide-react";
import {
  useDesk,
  Modal,
  Button,
  Action,
  Select,
  Field,
  Note,
  download,
} from "./base";
import { asHtml, readingList } from "./references";

const formatNames = { gb: "GB/T 7714—2015", ieee: "IEEE", apa: "APA 7" };
const formats = { bibtex: "BibTeX", ris: "RIS", json: "CSL JSON" };
const suffix = { bibtex: "bib", ris: "ris", json: "json" };

export async function copyText(text, notify, t) {
  try {
    await navigator.clipboard.writeText(text);
    notify(t("已复制", "Copied"));
  } catch {
    throw Error(
      t(
        "无法写入剪贴板，请选中预览文字复制。",
        "Clipboard unavailable. Select and copy the preview.",
      ),
    );
  }
}

export default function Citations({ papers, initial = "cite", page, close }) {
  const { ui, t } = useDesk();
  const [tab, switchTo] = useState(initial);
  return (
    <Modal
      title={t("引用与分享", "Cite and share") + " · " + papers.length}
      close={close}
      wide
    >
      <div className="segments wrap">
        {[
          ["cite", BookMarked, t("生成引用", "Cite")],
          ["export", FileCode2, t("导出题录", "Export references")],
          ["share", Share2, t("分享清单", "Share list")],
        ].map(([key, icon, text]) => (
          <Button
            key={key}
            icon={icon}
            className={tab === key ? "active" : ""}
            onClick={() => switchTo(key)}
          >
            {text}
          </Button>
        ))}
      </div>
      {tab === "share" ? (
        <Share papers={papers} />
      ) : (
        <Output
          key={tab}
          papers={papers}
          cite={tab === "cite"}
          page={page}
          pref={ui.citeStyle}
        />
      )}
    </Modal>
  );
}

function Output({ papers, cite, page, pref }) {
  const { t, en, ui, save, notify } = useDesk();
  const [format, setFormat] = useState(
      cite ? (Object.hasOwn(formatNames, pref) ? pref : "gb") : "bibtex",
    ),
    [loc, locate] = useState(page ? String(page) : ""),
    [lang, language] = useState(ui.citeLocale || (en ? "en-US" : "zh-CN")),
    [error, setError] = useState(""),
    [output, render] = useState(null);
  const options = { format, locale: format === "gb" ? "zh-CN" : lang };
  useEffect(() => {
    let live = true;
    setError("");
    render(null);
    (async () => {
      if (cite) {
        const { formatCitations } = await import("./citeEngine");
        const result = await formatCitations(
          papers,
          format,
          options.locale,
          loc.trim(),
        );
        if (live)
          render({ inline: result.inline, body: result.entries.join("\n\n") });
      } else {
        const { encodeFile } = await import("./exchange");
        if (live) render({ body: encodeFile(papers, format) });
      }
    })().catch((e) => {
      if (live) setError(e.message);
    });
    return () => {
      live = false;
    };
  }, [papers, cite, format, options.locale, loc]);
  const missing = papers.filter((p) => !p.authors || !p.year);
  return (
    <>
      <div className="row wrap cite-options">
        <Field
          name={
            cite
              ? t("参考文献样式", "Citation style")
              : t("题录格式", "File format")
          }
        >
          <Select
            items={cite ? formatNames : formats}
            value={format}
            onChange={(v) => {
              setFormat(v);
              if (cite) save("citeStyle", v);
            }}
          />
        </Field>
        {cite && format !== "gb" && (
          <Field name={t("引文语言", "Language")}>
            <Select
              items={{ "zh-CN": "中文", "en-US": "English" }}
              value={lang}
              onChange={(v) => {
                language(v);
                save("citeLocale", v);
              }}
            />
          </Field>
        )}
        {cite && papers.length === 1 && (
          <Field name={t("引文页码（可选）", "Page locator (optional)")}>
            <input
              maxLength={24}
              placeholder="12–13"
              value={loc}
              onChange={(e) => locate(e.target.value)}
            />
          </Field>
        )}
      </div>
      {page && cite && (
        <small>
          {t(
            "已填入 PDF 页序。出版页码不同时可在上方修改。",
            "Prefilled from the PDF page. Adjust if printed pagination differs.",
          )}
        </small>
      )}
      {missing.length > 0 && (
        <small className="ref-warning">
          {t(
            missing.length + " 篇缺少作者或年份。可在「编辑文献」补全。",
            missing.length +
              " items lack authors or dates. Use Edit metadata to fill them in.",
          )}
        </small>
      )}
      {error ? (
        <Note>{error}</Note>
      ) : !output ? (
        <small role="status">{t("本机排版中…", "Formatting locally…")}</small>
      ) : (
        <>
          {cite && (
            <div className="cite-inline row wrap">
              <small>{t("文内引用", "In-text citation")}</small>
              <b>{output.inline}</b>
              <span className="spacer" />
              <Action
                icon={Copy}
                onClick={() => copyText(output.inline, notify, t)}
              >
                {t("复制引文", "Copy citation")}
              </Action>
            </div>
          )}
          <div className="row">
            <b>
              {cite
                ? t("参考文献表", "Bibliography")
                : t("文件预览", "File preview")}
            </b>
            <span className="spacer" />
            <small>{t("只含题录", "Bibliographic fields only")}</small>
          </div>
          <pre className={"cite-preview scroll" + (cite ? " refs" : "")}>
            {output.body}
          </pre>
          <div className="row wrap">
            {cite ? (
              <a
                className="legal"
                href="/csl/NOTICE.txt"
                target="_blank"
                rel="noreferrer"
              >
                citeproc-js © Frank Bennett · CSL
              </a>
            ) : (
              <small>
                {t(
                  "不包含笔记、附件、私有标签或存储路径。",
                  "No notes, attachments, tags or storage paths.",
                )}
              </small>
            )}
            <span className="spacer" />
            <Action
              icon={Copy}
              className={cite ? "primary" : "outline"}
              onClick={() => copyText(output.body, notify, t)}
            >
              {cite
                ? t("复制参考文献", "Copy bibliography")
                : t("复制题录", "Copy records")}
            </Action>
            <Button
              icon={Download}
              className={cite ? "outline" : "primary"}
              onClick={() =>
                download(
                  "references." + (cite ? "txt" : suffix[format]),
                  output.body,
                  format === "json"
                    ? "application/json"
                    : "text/plain;charset=utf-8",
                )
              }
            >
              {t("保存", "Save") + " ." + (cite ? "txt" : suffix[format])}
            </Button>
          </div>
          {cite && (
            <small>
              {t(
                "数字编号仅对应这次选中的文献。",
                "Numbering applies to this selection only.",
              )}
            </small>
          )}
        </>
      )}
    </>
  );
}

function Share({ papers }) {
  const { ui, t, en } = useDesk();
  const [selected, set] = useState(new Set()),
    [comments, include] = useState(false);
  const candidates = useMemo(
    () =>
      papers.flatMap((p) =>
        (ui["marks_" + p.id] || [])
          .filter((m) => m.text?.trim())
          .map((m) => ({ key: p.id + "/" + m.id, m, p })),
      ),
    [papers, ui],
  );
  const picked = new Map();
  for (const { p, key, m } of candidates)
    if (selected.has(key)) {
      if (!picked.has(p.id)) picked.set(p.id, []);
      picked.get(p.id).push(m);
    }
  const list = readingList(papers, picked, comments);
  return (
    <>
      <div className="privacy">
        <ShieldCheck size={18} />
        <span>
          {t(
            "仅生成本地 HTML，可离线打开。默认只含题录和来源链接，不含 PDF、个人笔记、标签、课题或 AI 对话。",
            "Save a local, offline HTML list. Only references and source links by default. PDFs, notes, tags, topics and chats stay private.",
          )}
        </span>
      </div>
      {candidates.length > 0 && (
        <details className="share-choices">
          <summary>
            {t("选择要附带的高亮摘录", "Choose highlights")} · {selected.size} /{" "}
            {candidates.length}
          </summary>
          <div className="scroll">
            {candidates.map(({ key, m, p }) => (
              <label key={key}>
                <input
                  type="checkbox"
                  checked={selected.has(key)}
                  onChange={(e) => {
                    const next = new Set(selected);
                    if (e.target.checked) next.add(key);
                    else next.delete(key);
                    set(next);
                    if (!next.size) include(false);
                  }}
                />
                <span>
                  <small>
                    {p.name} · PDF p. {m.page}
                  </small>
                  {m.text}
                </span>
              </label>
            ))}
          </div>
        </details>
      )}
      {selected.size > 0 && (
        <label className="row">
          <input
            type="checkbox"
            checked={comments}
            onChange={(e) => include(e.target.checked)}
          />
          {t(
            "同时附上所选摘录的个人评论",
            "Include my comments on the selected highlights",
          )}
        </label>
      )}
      <b>{t("收件人将看到", "Recipient preview")}</b>
      <div className="share-preview scroll">
        {list.map((r, i) => (
          <article key={i}>
            <strong>
              {i + 1}. {r.title}
            </strong>
            <p>{r.authors}</p>
            <small>{r.details}</small>
            {r.url && (
              <a href={r.url} rel="noreferrer" target="_blank">
                {r.url}
              </a>
            )}
            {r.quotes.map((m, j) => (
              <blockquote key={j}>
                <small>PDF p. {m.page}</small>
                <p>{m.text}</p>
                {m.comment && (
                  <p>
                    <b>{t("评论", "Comment")}</b> · {m.comment}
                  </p>
                )}
              </blockquote>
            ))}
          </article>
        ))}
      </div>
      <div className="row wrap">
        <small>
          {t(
            "保存后由你决定发给谁。",
            "Choose whom to send the saved file to.",
          )}
        </small>
        <span className="spacer" />
        <Button
          className="primary"
          icon={Download}
          onClick={() =>
            download(
              "reading-list.html",
              asHtml(list, en),
              "text/html;charset=utf-8",
            )
          }
        >
          {t("保存分享清单", "Save reading list")}
        </Button>
      </div>
    </>
  );
}
