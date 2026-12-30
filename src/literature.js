export const relations = {
  method: "方法扩展",
  task: "任务关联",
  data: "数据沿用",
  compare: "对比基线",
  context: "研究背景",
  reference: "引用",
  idea: "待验证假设",
  custom: "自定义",
};
export const colors = {
  method: "#118463",
  task: "#7461bd",
  data: "#317abe",
  compare: "#c37528",
  context: "#71828c",
  reference: "#71828c",
  idea: "#b35590",
  custom: "#99703e",
};
export const publication = (p) =>
  p.year && String(p.venue || "").includes(String(p.year))
    ? p.venue
    : [p.venue, p.year].filter(Boolean).join(" · ");
export const track = (p) => p?.milestone?.track || "未分方向";
export const yearFor = (p, early) =>
  String((early && p.milestone?.early) || p.year || "未标年");
export function matches(node, q) {
  const needle = q.trim().toLowerCase();
  return (
    !needle ||
    [
      node.name,
      node.zh,
      node.title,
      node.year,
      node.doi,
      node.venue,
      node.authors,
      node.kind,
      node.text,
      ...(node.tags || []),
      ...Object.values(node.milestone || {}),
    ]
      .join(" ")
      .toLowerCase()
      .includes(needle)
  );
}
export const byDate = (a, b, early = false) =>
  Number(yearFor(a, early).replace("未标年", "9999")) -
  Number(yearFor(b, early).replace("未标年", "9999"));
export function validEdges(nodes, edges) {
  const ids = new Set(nodes.map((n) => n.id));
  return edges.filter((e) => ids.has(e.source) && ids.has(e.target));
}
export function citations(node, edges) {
  return edges
    .filter((e) => e.source === node || e.target === node)
    .sort(
      (a, b) =>
        Object.keys(relations).indexOf(a.kind) -
        Object.keys(relations).indexOf(b.kind),
    );
}
export function homepage(p) {
  return [
    p.source,
    p.doi &&
      "https://doi.org/" + p.doi.replace(/^https?:\/\/(?:dx\.)?doi.org\//i, ""),
    p.url,
  ].find((x) => /^https?:\/\//.test(x || ""));
}

export function timelineText(project, papers, all, edges, early) {
  const title = project.abbr || project.name;
  const output = [
    "# " + title + " · 研究时间线",
    "按" +
      (early ? "首次公开年份" : "发表年份") +
      "排列。页码从 PDF 首页开始计数。只有明确沿用模型或机制的关系标为方法扩展。不同任务、数据划分和指标分开解读。",
  ];
  const nodes = new Map(all.map((p) => [p.id, p]));
  for (const p of papers) {
    const m = p.milestone || {};
    output.push(
      [
        "## " + yearFor(p, early) + " · " + p.name + " · " + track(p),
        homepage(p) ? "[" + p.title + "](" + homepage(p) + ")" : p.title,
        [p.authors, publication(p)].filter(Boolean).join(" · "),
        m.task,
        m.change,
        m.limits,
        m.metrics,
        m.version,
        [m.page && "PDF 第 " + m.page + " 页", m.section]
          .filter(Boolean)
          .join(" · "),
        p.preprint && "[早期公开稿](" + p.preprint + ")",
        p.repo && "[代码](" + p.repo + ")",
        ...edges
          .filter((e) => e.target === p.id && nodes.has(e.source))
          .map(
            (e) =>
              "- " +
              nodes.get(e.source).name +
              " → " +
              p.name +
              " · " +
              (relations[e.kind] || e.kind) +
              " · " +
              e.label +
              "。" +
              (e.why || e.text || "") +
              (e.section || e.page
                ? "（" +
                  [e.page && "PDF 第 " + e.page + " 页", e.section]
                    .filter(Boolean)
                    .join(" · ") +
                  "）"
                : ""),
          ),
      ]
        .filter(Boolean)
        .join("\n\n"),
    );
  }
  return output.join("\n\n") + "\n";
}

export function graphSlice(nodes, edges, focus, near, kind, q) {
  let base = validEdges(nodes, edges).filter((e) => !kind || e.kind === kind);
  if (near) base = base.filter((e) => e.source === focus || e.target === focus);
  const term = q.trim().toLowerCase();
  const hits = new Set(nodes.filter((n) => matches(n, q)).map((n) => n.id));
  if (term)
    base = base.filter(
      (e) =>
        hits.has(e.source) ||
        hits.has(e.target) ||
        [e.label, e.why, e.section, e.text]
          .join(" ")
          .toLowerCase()
          .includes(term),
    );
  const ids = new Set(base.flatMap((e) => [e.source, e.target]));
  if (near) ids.add(focus);
  return {
    edges: base,
    nodes: nodes.filter(
      (n) => ids.has(n.id) || (!near && !kind && hits.has(n.id)),
    ),
  };
}

export function autoPositions(nodes, edges, focus, near) {
  const pos = {};
  if (near) {
    const before = new Set(
      edges.filter((e) => e.target === focus).map((e) => e.source),
    );
    const left = nodes.filter((n) => n.id !== focus && before.has(n.id));
    const right = nodes.filter((n) => n.id !== focus && !before.has(n.id));
    // Limit crowding on papers with many baselines. Arrows carry the direction.
    while (left.length - right.length > 2) right.unshift(left.pop());
    while (right.length - left.length > 2) left.push(right.shift());
    pos[focus] = { x: 0, y: 0 };
    for (const [arr, sign] of [
      [left, -1],
      [right, 1],
    ]) {
      arr.sort((a, b) => byDate(a, b, true));
      arr.forEach((n, i) => {
        pos[n.id] = {
          x: sign * 335,
          y: Math.round((i - (arr.length - 1) / 2) * 90),
        };
      });
    }
    return pos;
  }
  // Rank directed dependencies instead of dates: parallel extensions of the same
  // model can be published in one year. Break a manual cycle in publication order.
  const sorted = [...nodes].sort((a, b) => byDate(a, b, true));
  const parents = new Map(nodes.map((n) => [n.id, []]));
  const children = new Map(nodes.map((n) => [n.id, []]));
  for (const e of edges) {
    parents.get(e.target)?.push(e.source);
    children.get(e.source)?.push(e.target);
  }
  const levels = new Map(),
    groups = [];
  const pending = new Set(sorted.map((n) => n.id));
  while (pending.size) {
    let ready = sorted.filter(
      (n) =>
        pending.has(n.id) && parents.get(n.id).every((id) => !pending.has(id)),
    );
    if (!ready.length) ready = [sorted.find((n) => pending.has(n.id))];
    for (const n of ready) {
      const rank =
        1 +
        Math.max(-1, ...parents.get(n.id).map((id) => levels.get(id) ?? -1));
      levels.set(n.id, rank);
      pending.delete(n.id);
      (groups[rank] ??= []).push(n);
    }
  }
  // Barycentric ordering shortens crossings. Keep independent branches separate.
  const ordinate = new Map();
  const order = (group, neighbours) => {
    const weight = (n) => {
      const ys = neighbours
        .get(n.id)
        .filter((id) => ordinate.has(id))
        .map((id) => ordinate.get(id));
      return ys.length
        ? ys.reduce((s, v) => s + v, 0) / ys.length
        : ordinate.get(n.id) || 0;
    };
    group.sort((a, b) => weight(a) - weight(b));
    group.forEach((n, i) => ordinate.set(n.id, i - (group.length - 1) / 2));
  };
  for (let pass = 0; pass < 3; pass++) {
    for (const group of groups) order(group, parents);
    for (const group of [...groups].reverse()) order(group, children);
  }
  const dense = nodes.length > 12;
  groups.forEach((group, x) => {
    const gap = dense ? 94 : 107;
    const center = group.length === 1 ? 0 : (gap * (group.length - 1)) / 2;
    group.forEach((n, i) => {
      const ys = parents
        .get(n.id)
        .map((id) => pos[id]?.y)
        .filter((y) => y !== undefined);
      const desired = ys.length ? ys.reduce((a, b) => a + b, 0) / ys.length : 0;
      const y = group.length === 1 ? desired : gap * i - center;
      pos[n.id] = { x: x * (dense ? 222 : 377), y: Math.round(y) };
    });
  });
  return pos;
}
