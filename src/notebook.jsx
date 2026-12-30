import { tr as localize } from "./labels";
import React, { useState, useRef, useEffect } from "react";
import { useEditor, EditorContent } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Placeholder from "@tiptap/extension-placeholder";
import Image from "@tiptap/extension-image";
import MathExt from "@tiptap/extension-mathematics";
import { Markdown } from "@tiptap/markdown";
import "katex/dist/katex.min.css";
import {
  Bold,
  Italic,
  Heading2,
  List,
  Code2,
  ImagePlus,
  Sigma,
  Download,
  BookOpen,
  Quote,
  BookMarked,
  NotebookPen,
  Trash2,
  Undo2,
} from "lucide-react";
import { useDesk, Button, Modal, useConfirm, download } from "./base";
import { noteBlocks, noteTarget } from "./excerpts";
export function PaperNotes({ paper, excerpt, consumed }) {
  return (
    <RichNote
      key={paper.id}
      name={paper.id}
      paper={paper}
      excerpt={excerpt}
      consumed={consumed}
    />
  );
}
export function RichNote({
  name,
  paper,
  excerpt,
  consumed,
  placeholder = "记录观点、粘贴截图，或输入 Markdown…",
}) {
  const [content, set] = useState(undefined);
  const { notify, loadDocument } = useDesk();
  useEffect(() => {
    let ok = true;
    set(undefined);
    loadDocument("note_" + name)
      .then((c) => ok && set(c))
      .catch((e) => notify(e.message));
    return () => {
      ok = false;
    };
  }, [name]);
  return content === undefined ? (
    <small>读取中…</small>
  ) : (
    <Editor
      key={name}
      name={name}
      initial={content}
      paper={paper}
      excerpt={excerpt}
      consumed={consumed}
      placeholder={placeholder}
    />
  );
}
function Editor({ name, initial, placeholder, paper, excerpt, consumed }) {
  const [formula, set] = useState(null),
    input = useRef();
  const { save, notify, ui, all, t, open, show } = useDesk();
  const marksKey = "marks_" + paper?.id;
  const marks = ui[marksKey] || [];
  const confirm = useConfirm();
  const follow = (e) => {
    const target = noteTarget(e.target.closest("a")?.getAttribute("href"));
    if (!target) return;
    e.preventDefault();
    e.stopPropagation();
    const p = all.find((p) => p.id === target.id);
    if (!p?.available) return notify(t("本机找不到该 PDF", "PDF not found"));
    open(p, target.page, target.mark);
  };
  function addImage(file) {
    if (
      !file ||
      !/^image\/(png|jpe?g|webp|gif)$/.test(file.type) ||
      file.size > 8000000
    )
      return notify("请使用 8 MB 以下的 PNG、JPEG、WebP 或 GIF");
    const r = new FileReader();
    r.onload = () =>
      editor
        .chain()
        .focus()
        .setImage({ src: r.result, alt: file.name || "插图" })
        .run();
    r.readAsDataURL(file);
  }
  const editor = useEditor({
    extensions: [
      StarterKit.configure({ link: { openOnClick: false } }),
      Image.configure({ allowBase64: true }),
      MathExt.configure({
        katexOptions: { throwOnError: false, trust: false },
      }),
      Markdown,
      Placeholder.configure({ placeholder }),
    ],
    content: initial || "",
    editorProps: {
      handlePaste: (_, e) => {
        let f = e.clipboardData.files[0];
        if (f) {
          addImage(f);
          return true;
        }
        return false;
      },
    },
    onUpdate: ({ editor }) => save("note_" + name, editor.getJSON(), true),
  });
  function append(selected) {
    const nodes = noteBlocks(editor.getJSON(), selected, paper);
    if (!nodes.length)
      return notify(t("这些批注已经在笔记里", "Already in this note"));
    const ok = editor
      .chain()
      .focus("end")
      .insertContentAt(
        editor.isEmpty
          ? { from: 0, to: editor.state.doc.content.size }
          : editor.state.doc.content.size,
        nodes,
      )
      .scrollIntoView()
      .run();
    if (ok)
      notify(
        t(
          "已摘入笔记，点击出处可回到原文",
          "Added to your note. Click the source to return.",
        ),
      );
  }
  useEffect(() => {
    if (!editor || !excerpt || !paper) return;
    const source = marks.find((m) => m.id === excerpt);
    if (source) append([source]);
    consumed?.();
  }, [editor, excerpt]);
  if (!editor) return null;
  return (
    <>
      <div className="rich">
        <div className="row wrap tools">
          {[
            [
              Heading2,
              "标题",
              () => editor.chain().focus().toggleHeading({ level: 2 }).run(),
            ],
            [Bold, "粗体", () => editor.chain().focus().toggleBold().run()],
            [Italic, "斜体", () => editor.chain().focus().toggleItalic().run()],
            [
              List,
              "列表",
              () => editor.chain().focus().toggleBulletList().run(),
            ],
            [
              Quote,
              "引用",
              () => editor.chain().focus().toggleBlockquote().run(),
            ],
            [
              Code2,
              "代码",
              () => editor.chain().focus().toggleCodeBlock().run(),
            ],
            [Sigma, "LaTeX 公式", () => set("")],
            [ImagePlus, "插入图片", () => input.current.click()],
            [Undo2, "撤销", () => editor.chain().focus().undo().run()],
            [
              Download,
              "导出 Markdown",
              () => download(name + ".md", editor.getMarkdown()),
            ],
          ].map(([Icon, title, fn]) => (
            <Button
              key={title}
              title={localize(title)}
              icon={Icon}
              onClick={fn}
            />
          ))}
        </div>
        <input
          ref={input}
          type="file"
          hidden
          accept="image/*"
          onChange={(e) => {
            addImage(e.target.files[0]);
            e.target.value = "";
          }}
        />
        <div onClickCapture={follow}>
          <EditorContent editor={editor} />
        </div>
        {formula !== null && (
          <Modal title={localize("插入 LaTeX 公式")} close={() => set(null)}>
            <input
              autoFocus
              value={formula}
              onChange={(e) => set(e.target.value)}
              placeholder="y = \sum_i w_i x_i"
            />
            <Button
              className="primary"
              disabled={!formula}
              onClick={() => {
                editor
                  .chain()
                  .focus()
                  .insertInlineMath({ latex: formula })
                  .run();
                set(null);
              }}
            >
              {localize("插入")}
            </Button>
          </Modal>
        )}
      </div>
      {paper && (
        <section className="mark-list">
          <div className="row wrap">
            <h3>
              {t("原文批注", "Annotations")} · {marks.length}
            </h3>
            <span className="spacer" />
            {marks.length > 0 && (
              <Button icon={NotebookPen} onClick={() => append(marks)}>
                {t("全部摘入笔记", "Add all to note")}
              </Button>
            )}
          </div>
          {!marks.length && (
            <small>
              {t(
                "在原文中选中文字即可高亮或摘入笔记。",
                "Select PDF text to highlight or add an excerpt.",
              )}
            </small>
          )}
          {[...marks]
            .sort((a, b) => a.page - b.page)
            .map((m) => (
              <div
                key={m.id}
                style={{ borderLeftColor: m.color }}
                className="citation"
              >
                <div className="row wrap">
                  <button
                    className="mark-page"
                    onClick={() => open(paper, m.page, m.id)}
                  >
                    P.{m.page} ↗
                  </button>
                  <span className="spacer" />
                  <Button
                    title={t("摘入笔记", "Save to note")}
                    icon={NotebookPen}
                    onClick={() => append([m])}
                  />
                  <Button
                    title={t("带页码引用", "Cite this page")}
                    icon={BookMarked}
                    onClick={() => show({ cite: [paper], page: m.page })}
                  />
                  <Button
                    title={t("移除批注", "Remove annotation")}
                    icon={Trash2}
                    onClick={async () => {
                      if (
                        await confirm(
                          t("移除批注", "Remove annotation"),
                          t(
                            "已摘入笔记的文字会保留，出处仍能跳回原页。",
                            "Excerpts in notes are kept and still link to the page.",
                          ),
                        )
                      )
                        save(
                          marksKey,
                          marks.filter((x) => x.id !== m.id),
                        );
                    }}
                  />
                </div>
                <p>{m.text || t("手写笔迹", "Ink")}</p>
                <textarea
                  rows={2}
                  placeholder={t("添加批注", "Add a comment")}
                  value={m.comment || ""}
                  onChange={(e) =>
                    save(
                      marksKey,
                      marks.map((x) =>
                        x.id === m.id ? { ...x, comment: e.target.value } : x,
                      ),
                    )
                  }
                />
              </div>
            ))}
        </section>
      )}
    </>
  );
}
export default function Notebook() {
  const { papers, selected, setCurr, project, pid, open, t } = useDesk(),
    [general, choose] = useState(!selected);
  return (
    <div className="splitnotes">
      <aside className="scroll pad">
        <h2>{t("笔记", "Notes")}</h2>
        <button
          className={general ? "current" : ""}
          onClick={() => choose(true)}
        >
          {project.name} · {t("课题笔记", "Topic notes")}
        </button>
        {papers.map((p) => (
          <button
            key={p.id}
            className={!general && p === selected ? "current" : ""}
            onClick={() => {
              setCurr(p.id);
              choose(false);
            }}
          >
            {p.name}
            <small>{p.year}</small>
          </button>
        ))}
      </aside>
      <div className="scroll grow">
        <div className="writing">
          <div className="row wrap">
            <h2>{general ? project.name : selected?.name}</h2>
            <span className="spacer" />
            {!general && selected?.available && (
              <Button icon={BookOpen} onClick={() => open(selected)}>
                {localize("打开原文")}
              </Button>
            )}
          </div>
          {!general && <p>{selected?.title}</p>}
          {general ? (
            <RichNote key={pid} name={"project_" + pid} />
          ) : (
            <PaperNotes paper={selected} />
          )}
        </div>
      </div>
    </div>
  );
}
