import { matches } from "./literature.js";
export const emptyFilter = { mode: "all", progress: "", shelf: "", tags: [] };

export function folderTree(shelves) {
  const nodes = new Map(
    shelves.map((s) => [
      s.id,
      { ...s, children: [], included: new Set(s.ids) },
    ]),
  );
  const result = [];
  for (const node of nodes.values())
    nodes.get(node.parent)?.children.push(node);
  const visit = (node, depth) => {
    node.depth = depth;
    result.push(node);
    for (const child of node.children) {
      visit(child, depth + 1);
      for (const id of child.included) node.included.add(id);
    }
  };
  for (const node of nodes.values())
    if (!nodes.has(node.parent)) visit(node, 0);
  return result;
}
export function setMembership(shelves, id, ids, adding) {
  const selection = new Set(ids);
  return shelves.map((s) =>
    s.id !== id
      ? s
      : {
          ...s,
          ids: adding
            ? [...new Set([...s.ids, ...ids])]
            : s.ids.filter((p) => !selection.has(p)),
        },
  );
}
export function removeFolder(shelves, id) {
  const parent = shelves.find((x) => x.id === id)?.parent || "";
  return shelves
    .filter((x) => x.id !== id)
    .map((x) => (x.parent === id ? { ...x, parent } : x));
}
export function facets(papers, folders, ui) {
  const tagged = new Map(),
    filed = new Set(folders.flatMap((f) => f.ids)),
    groups = Object.create(null);
  for (const p of papers) {
    for (const k of new Set(p.tags || []))
      tagged.set(k, (tagged.get(k) || 0) + 1);
    const modes = [
      "all",
      p.status || "unread",
      p.available ? "pdf" : "missing",
    ];
    if (!filed.has(p.id)) modes.push("loose");
    if (p.starred) modes.push("star");
    if (ui["marks_" + p.id]?.length) modes.push("marked");
    for (const key of modes) (groups[key] ??= new Set()).add(p.id);
  }
  return {
    groups,
    tags: [...tagged].sort(([a, c], [b, d]) => d - c || a.localeCompare(b)),
  };
}

export function filterPapers(
  papers,
  filter,
  groups,
  folders,
  q,
  fullText = new Map(),
) {
  const folder = folders.find((s) => s.id === filter.shelf);
  return papers.filter(
    (p) =>
      groups[filter.mode]?.has(p.id) &&
      (!filter.progress || groups[filter.progress]?.has(p.id)) &&
      (!filter.shelf || folder?.included.has(p.id)) &&
      filter.tags.every((tag) => p.tags?.includes(tag)) &&
      (!q || matches(p, q) || fullText.has(p.id)),
  );
}
export function findAnnotations(papers, ui, q) {
  const found = new Map(),
    term = q.trim().toLowerCase();
  if (!term) return found;
  for (const p of papers) {
    const mark = ui["marks_" + p.id]?.find((m) =>
      [m.text, m.comment].some((x) => x?.toLowerCase().includes(term)),
    );
    if (mark) found.set(p.id, mark);
  }
  return found;
}
export function comparePapers({ column, direction }) {
  const cmp = new Intl.Collator(undefined, {
    numeric: true,
    sensitivity: "base",
  });
  return (a, b) => {
    if (!a[column] || !b[column])
      return (
        Number(!!b[column]) - Number(!!a[column]) ||
        cmp.compare(a.title, b.title)
      );
    return (
      direction * cmp.compare(a[column], b[column]) ||
      cmp.compare(a.title, b.title)
    );
  };
}
export function selectItems(selected, shown, id, anchor, range) {
  const next = new Set(selected),
    from = shown.findIndex((p) => p.id === anchor),
    to = shown.findIndex((p) => p.id === id);
  const ids =
    range && from !== -1 && to !== -1
      ? shown.slice(Math.min(from, to), Math.max(from, to) + 1).map((p) => p.id)
      : [id];
  const adding = !selected.has(id);
  for (const key of ids) adding ? next.add(key) : next.delete(key);
  return next;
}
