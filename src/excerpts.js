import { shortSource } from "./references.js";
const sourceId =
  /^#reader\/([a-z0-9_-]{1,80})\/([1-9]\d{0,2})\/([a-z0-9_-]{1,80})$/;
export function noteTarget(href) {
  const m = sourceId.exec(href);
  return m ? { id: m[1], page: Number(m[2]), mark: m[3] } : null;
}
export function noteBlocks(doc, marks, paper) {
  const taken = new Set();
  const walk = (node) => {
    for (const mark of node?.marks || [])
      if (mark.type === "link") taken.add(mark.attrs?.href);
    node?.content?.forEach(walk);
  };
  walk(doc);
  const out = [];
  for (const m of [...marks].sort((a, b) => a.page - b.page)) {
    const href = ["#reader", paper.id, m.page, m.id].join("/");
    if (taken.has(href) || !noteTarget(href)) continue;
    taken.add(href);
    const content = [{ type: "text", text: m.text || "✎" }];
    content.push(
      { type: "text", text: " " },
      {
        type: "text",
        text: "(" + shortSource(paper, m.page) + ")",
        marks: [{ type: "link", attrs: { href, target: null } }],
      },
    );
    out.push({ type: "blockquote", content: [{ type: "paragraph", content }] });
    if (m.comment?.trim())
      out.push({
        type: "paragraph",
        content: [{ type: "text", text: m.comment.trim() }],
      });
  }
  return out;
}

export function markPosition(mark) {
  if (!mark) return null;
  const rect = mark.rects?.[0];
  if (rect) return { id: mark.id, box: rect.map((x) => x / 1000) };
  const pt = mark.points?.[0];
  if (pt) return { id: mark.id, box: [pt[0] / 1000, pt[1] / 1000, 0.02, 0.02] };
  return null;
}
