import CSL from "citeproc";
import { toCsl } from "./references.js";
const styles = {
  gb: "china-national-standard-gb-t-7714-2015-numeric",
  ieee: "ieee",
  apa: "apa",
};
const cache = new Map();
async function local(name) {
  if (cache.has(name)) return cache.get(name);
  const r = await fetch("/csl/" + name);
  if (!r.ok) throw Error("未能读取本地引文样式");
  const text = await r.text();
  cache.set(name, text);
  return text;
}
export async function formatCitations(
  papers,
  style = "gb",
  locale = "en-US",
  page,
  load = local,
) {
  if (!papers.length || !Object.hasOwn(styles, style))
    throw Error("请选择文献和引用样式");
  const [xml, en, zh] = await Promise.all([
    load(styles[style] + ".csl"),
    load("locales-en-US.xml"),
    load("locales-zh-CN.xml"),
  ]);
  const values = papers.map(toCsl);
  const data = new Map(values.map((x) => [x.id, x]));
  const engine = new CSL.Engine(
    {
      retrieveItem: (id) => data.get(id),
      retrieveLocale: (lang) => (lang.startsWith("zh") ? zh : en),
    },
    xml,
    style === "gb" ? "zh-CN" : locale,
    style !== "gb",
  );
  engine.setOutputFormat("text");
  engine.updateItems([...data.keys()]);
  const cite = values.map(({ id }) => ({ id }));
  const base = engine.makeCitationCluster(cite);
  let inline = base;
  if (page && values.length === 1) {
    inline = engine.makeCitationCluster([
      { id: values[0].id, label: "page", locator: String(page) },
    ]);
    // Some numeric styles omit locators. Keep an explicit source-page reference instead.
    if (inline === base) inline += " (PDF p. " + page + ")";
  }
  const entries = engine.makeBibliography()?.[1]?.map((x) => x.trim()) || [];
  if (!entries.length) throw Error("无法生成参考文献，请检查题录。");
  return { inline, entries };
}
