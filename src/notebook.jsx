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
  NotebookText,
  Undo2,
} from "lucide-react";
import {
  useDesk,
  Button,
  Action,
  Modal,
  Select,
  Field,
  Empty,
  api,
  download,
} from "./base";
export function RichNote({
  name,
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
      placeholder={placeholder}
    />
  );
}
function Editor({ name, initial, placeholder }) {
  const [formula, set] = useState(null),
    input = useRef();
  const { save, notify } = useDesk();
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
  if (!editor) return null;
  return (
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
          [List, "列表", () => editor.chain().focus().toggleBulletList().run()],
          [
            Quote,
            "引用",
            () => editor.chain().focus().toggleBlockquote().run(),
          ],
          [Code2, "代码", () => editor.chain().focus().toggleCodeBlock().run()],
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
      <EditorContent editor={editor} />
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
              editor.chain().focus().insertInlineMath({ latex: formula }).run();
              set(null);
            }}
          >
            {localize("插入")}
          </Button>
        </Modal>
      )}
    </div>
  );
}
export default function Notebook() {
  const { papers, selected, setCurr, project, pid, open, ui, t } = useDesk(),
    [general, choose] = useState(!selected);
  const marks = ui["marks_" + selected?.id] || [];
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
          <RichNote name={general ? "project_" + pid : selected.id} />
          {!general && marks.length > 0 && (
            <>
              <h3>{localize("原文批注")}</h3>
              {marks.map((m) => (
                <button
                  className="citation"
                  key={m.id}
                  onClick={() => open(selected, m.page)}
                >
                  <b>P.{m.page} ↗</b> {m.text}
                  <p>{m.comment}</p>
                </button>
              ))}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
