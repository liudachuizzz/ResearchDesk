import React, { useEffect, useRef, useState } from "react";
import { getDocument, GlobalWorkerOptions, TextLayer } from "pdfjs-dist";
import worker from "pdfjs-dist/build/pdf.worker.min.mjs?worker&url";
import { useDesk, api, uid } from "./base";
GlobalWorkerOptions.workerSrc = worker;
const load = (id) =>
  getDocument({
    url: "/api/pdf/" + id,
    cMapUrl: "/cmaps/",
    cMapPacked: true,
    standardFontDataUrl: "/standard_fonts/",
    wasmUrl: "/wasm/",
    isEvalSupported: false,
  });
function useDoc(id) {
  const [pdf, set] = useState(null);
  const { notify } = useDesk();
  useEffect(() => {
    const loading = load(id);
    let live = true;
    loading.promise
      .then((d) => live && set(d))
      .catch((e) => live && notify("PDF 加载失败 · " + e.message));
    return () => {
      live = false;
      loading.destroy().catch(() => {});
    };
  }, [id]);
  return pdf;
}
export function Preview({ id }) {
  const doc = useDoc(id),
    ref = useRef();
  useEffect(() => {
    if (!doc) return;
    let ok = true;
    doc
      .getPage(1)
      .then((page) => {
        if (!ok) return;
        const v = page.getViewport({ scale: 0.95 }),
          canvas = ref.current;
        canvas.width = v.width;
        canvas.height = v.height;
        page.render({ canvas, viewport: v }).promise.catch(() => {});
      })
      .catch(() => {});
    return () => {
      ok = false;
    };
  }, [doc]);
  return <canvas ref={ref} aria-label="原文首页预览" />;
}
export default function Pdf({
  id,
  num,
  zoom,
  mode,
  color,
  marks,
  change,
  onSelect,
  anchor,
  highlighted,
  onRendered,
}) {
  const doc = useDoc(id),
    el = useRef(),
    paper = useRef(),
    area = useRef(),
    stroke = useRef(),
    [draft, draw] = useState(),
    [width, size] = useState(0),
    { notify } = useDesk();
  useEffect(() => {
    let ob = new ResizeObserver(([e]) => size(e.contentRect.width));
    ob.observe(area.current);
    return () => ob.disconnect();
  }, []);
  useEffect(() => {
    if (!doc || !width) return;
    let live = true,
      render,
      layer;
    doc
      .getPage(num)
      .then(async (page) => {
        if (!live) return;
        const scale =
            (Math.max(1, width - 10) * zoom) /
            page.getViewport({ scale: 1 }).width,
          viewport = page.getViewport({ scale });
        const root = paper.current,
          canvas = document.createElement("canvas"),
          text = document.createElement("div");
        text.className = "textLayer";
        root.style.setProperty("--scale-factor", scale);
        root.style.setProperty("--total-scale-factor", scale);
        root.style.width = viewport.width + "px";
        root.style.height = viewport.height + "px";
        const px = Math.min(2, Math.max(1.4, window.devicePixelRatio));
        canvas.width = Math.floor(viewport.width * px);
        canvas.height = Math.floor(viewport.height * px);
        el.current.replaceChildren(canvas, text);
        render = page.render({
          canvas,
          viewport,
          transform: [px, 0, 0, px, 0, 0],
        });
        layer = new TextLayer({
          container: text,
          viewport,
          textContentSource: page.streamTextContent(),
        });
        await Promise.all([render.promise, layer.render()]);
        if (live) onRendered?.({ id, num, canvas });
      })
      .catch((e) => live && notify("页面渲染失败 · " + e.message));
    return () => {
      live = false;
      layer?.cancel();
      render?.cancel();
    };
  }, [doc, id, num, zoom, width, onRendered]);
  useEffect(() => {
    area.current.scrollTop = 0;
    area.current.scrollLeft = 0;
    draw(null);
  }, [num]);
  useEffect(() => {
    if (!highlighted?.box || !area.current || !paper.current) return;
    const [x, y, w, h] = highlighted.box;
    const a = area.current,
      p = paper.current;
    const rect = p.getBoundingClientRect(),
      container = a.getBoundingClientRect();
    a.scrollTop +=
      rect.top -
      container.top +
      rect.height * (y + Math.min(0.08, h / 2)) -
      a.clientHeight * 0.25;
    if (rect.width > a.clientWidth)
      a.scrollLeft +=
        rect.left -
        container.left +
        rect.width * (x + w / 2) -
        a.clientWidth / 2;
  }, [highlighted]);
  const position = (e) => {
    let b = paper.current.getBoundingClientRect();
    return [
      +((1000 * (e.clientX - b.left)) / b.width).toFixed(2),
      +((1000 * (e.clientY - b.top)) / b.height).toFixed(2),
    ];
  };
  const select = () => {
    const s = window.getSelection(),
      text = s.toString().trim();
    if (
      !s.rangeCount ||
      !text ||
      !el.current.contains(s.anchorNode) ||
      !el.current.contains(s.focusNode)
    )
      return;
    const b = paper.current.getBoundingClientRect();
    const rects = Array.from(s.getRangeAt(0).getClientRects())
      .filter((r) => r.width > 0 && r.height > 0)
      .slice(0, 500)
      .map((r) => [
        ((r.left - b.left) * 1000) / b.width,
        ((r.top - b.top) * 1000) / b.height,
        (r.width * 1000) / b.width,
        (r.height * 1000) / b.height,
      ]);
    onSelect({ id: uid(), text, rects, page: num, color: "#fbd454" });
  };
  return (
    <div
      className="pdfscroll scroll"
      ref={(n) => {
        area.current = n;
        anchor.current = n;
      }}
    >
      <div className="pdfpaper" ref={paper}>
        <div
          className="pdf-render"
          ref={el}
          onMouseUp={select}
          onTouchEnd={select}
        />
        <svg
          viewBox="0 0 1000 1000"
          preserveAspectRatio="none"
          style={{
            pointerEvents: mode === "pen" ? "auto" : "none",
            touchAction: "none",
            cursor: "crosshair",
          }}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            stroke.current = {
              points: [position(e)],
              color,
              id: uid(),
              page: num,
            };
          }}
          onPointerMove={(e) => {
            if (stroke.current) {
              stroke.current.points.push(position(e));
              draw({ ...stroke.current });
            }
          }}
          onPointerUp={() => {
            if (stroke.current?.points.length > 1)
              change([...marks, stroke.current]);
            stroke.current = null;
            draw(null);
          }}
          onPointerCancel={() => {
            stroke.current = null;
            draw(null);
          }}
        >
          {highlighted?.box && (
            <rect
              x={highlighted.box[0] * 1000}
              y={highlighted.box[1] * 1000}
              width={highlighted.box[2] * 1000}
              height={highlighted.box[3] * 1000}
              fill="#68d4b8"
              fillOpacity=".28"
              stroke="#0d7564"
              strokeWidth={1.3}
              vectorEffect="non-scaling-stroke"
            />
          )}
          {[...marks, draft].filter(Boolean).map((m) =>
            m.points ? (
              <polyline
                key={m.id}
                points={m.points.map((x) => x.join(",")).join(" ")}
                stroke={m.color}
                vectorEffect="non-scaling-stroke"
                strokeWidth="2.2"
                fill="none"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            ) : (
              <g key={m.id} opacity=".45" fill={m.color}>
                {m.rects?.map(([x, y, w, h], i) => (
                  <rect key={i} x={x} y={y} width={w} height={h} />
                ))}
              </g>
            ),
          )}
        </svg>
      </div>
    </div>
  );
}
