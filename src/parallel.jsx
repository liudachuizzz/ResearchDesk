import React, { useEffect, useRef, useState } from "react";
import { getDocument, TextLayer } from "pdfjs-dist";
import { BookOpenText, Loader2, Languages } from "lucide-react";
import { Action, Button } from "./base";

// Reuse the original PDF.js raster. Only the Chinese PDF layer crosses localhost.
// This also keeps selection on the right free of the hidden English text.
function TranslatedSheet({ id, num, original, value }) {
  const root = useRef();
  const [status, setStatus] = useState("loading");
  const [retry, setRetry] = useState(0);
  const [extra, setExtra] = useState([]);
  useEffect(() => {
    if (!original) return;
    const abort = new AbortController();
    let loading, task, selection;
    const paper = root.current;
    setStatus("loading");
    setExtra([]);
    const paint = async () => {
      const response = await fetch("/api/layout-layer/" + id + "/" + num, {
        signal: abort.signal,
      });
      if (!response.ok) throw Error("暂时无法读取本页译文");
      const skipped = (
        response.headers.get("X-ResearchDesk-Supplement") || ""
      ).split(",");
      const bytes = await response.arrayBuffer();
      if (abort.signal.aborted) return;
      loading = getDocument({
        data: bytes,
        cMapUrl: "/cmaps/",
        cMapPacked: true,
        standardFontDataUrl: "/standard_fonts/",
        wasmUrl: "/wasm/",
        isEvalSupported: false,
      });
      const pdf = await loading.promise;
      const page = await pdf.getPage(1);
      if (abort.signal.aborted) return;
      const rect = original.getBoundingClientRect();
      const scale = rect.width / page.getViewport({ scale: 1 }).width;
      const viewport = page.getViewport({ scale });
      const canvas = document.createElement("canvas");
      canvas.width = original.width;
      canvas.height = original.height;
      const ctx = canvas.getContext("2d", { alpha: true });
      const text = document.createElement("div");
      text.className = "textLayer";
      paper.style.width = rect.width + "px";
      paper.style.height = rect.height + "px";
      paper.style.setProperty("--scale-factor", scale);
      paper.style.setProperty("--total-scale-factor", scale);
      task = page.render({
        canvas,
        viewport,
        transform: [
          canvas.width / viewport.width,
          0,
          0,
          canvas.height / viewport.height,
          0,
          0,
        ],
        background: "rgba(0,0,0,0)",
      });
      await task.promise;
      if (abort.signal.aborted) return;
      ctx.save();
      ctx.globalCompositeOperation = "destination-over";
      ctx.drawImage(original, 0, 0);
      ctx.restore();
      paper.replaceChildren(canvas, text);
      selection = new TextLayer({
        container: text,
        viewport,
        textContentSource: page.streamTextContent(),
      });
      await selection.render().catch(() => {});
      if (abort.signal.aborted) return;
      setExtra(value.parts.filter((part) => skipped.includes(part.id)));
      setStatus("ready");
    };
    paint().catch(() => {
      if (!abort.signal.aborted) setStatus("error");
    });
    return () => {
      abort.abort();
      task?.cancel();
      selection?.cancel();
      loading?.destroy().catch(() => {});
    };
  }, [id, num, original, value, retry]);
  return (
    <>
      {status === "error" ? (
        <div className="layout-wait">
          <p>中文版面暂时无法显示，已保存的译文仍可在逐段校订中查看。</p>
          <Button onClick={() => setRetry((v) => v + 1)}>重新加载</Button>
        </div>
      ) : (
        (!original || status === "loading") && (
          <div className="layout-progress">
            <Loader2 size={17} className="spin" />
            正在排版本页
          </div>
        )
      )}
      <div
        className="pdfpaper"
        ref={root}
        hidden={!original || status === "error"}
        aria-label={"中文版第 " + num + " 页"}
        lang="zh-CN"
      />
      {extra.length > 0 && (
        <div className="layout-extra">
          <b>本页补充译文</b>
          {extra.map((part) => (
            <p key={part.id}>{part.target || part.source}</p>
          ))}
        </div>
      )}
    </>
  );
}

export default function ParallelPage({
  id,
  num,
  original,
  value,
  translate,
  busy,
  progress,
  total,
  hasRemaining,
}) {
  if (value?.parts?.length)
    return (
      <TranslatedSheet key={id + "/" + num} {...{ id, num, original, value }} />
    );
  return (
    <div className="layout-wait">
      {busy ? (
        <Loader2 className="spin" size={23} />
      ) : (
        <BookOpenText size={27} />
      )}
      <h3>{busy || (value ? "本页已有纯文字译文" : "原文与中文对照")}</h3>
      {busy ? (
        <small>
          翻译完成后自动显示。已译 {progress} / {total} 页
        </small>
      ) : (
        <>
          <p>译文会显示在右侧，沿用原页分栏、图片和图中标注的位置。</p>
          <div className="row wrap">
            {hasRemaining && (
              <Action
                className="primary"
                icon={Languages}
                onClick={() => translate(true)}
              >
                {progress ? "继续翻译全文" : "一键翻译全文"}
              </Action>
            )}
            <Action className="outline" onClick={() => translate()}>
              {value ? "按原版重译" : "仅译本页"}
            </Action>
          </div>
        </>
      )}
      {value?.text && <article>{value.text}</article>}
    </div>
  );
}
