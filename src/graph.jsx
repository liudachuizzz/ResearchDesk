import { tr as localize } from "./labels";
import React, { useEffect, useRef, useState } from "react";
import cy from "cytoscape";
import {
  Maximize,
  PanelRight,
  Plus,
  Link,
  Download,
  Sparkles,
  Trash2,
  RotateCcw,
  Minus,
  Focus,
  Network,
} from "lucide-react";
import {
  useDesk,
  Button,
  Action,
  Modal,
  Field,
  Select,
  uid,
  Header,
  Empty,
  useConfirm,
  api,
} from "./base";
import {
  relations as types,
  colors,
  graphSlice,
  autoPositions,
  validEdges,
  matches,
  yearFor,
} from "./literature";
import { TrailDetails } from "./trail";

export default function Graph() {
  const {
      pid,
      demo,
      ui,
      save,
      papers,
      selected,
      t,
      provider,
      route,
      notify,
      query,
      setQ,
      setCurr,
      focusRecord,
    } = useDesk(),
    key = "graph_" + pid;
  const graph = ui[key] || { nodes: [], edges: [] },
    nodes = [...papers.map((p) => ({ ...p, kind: "文献" })), ...graph.nodes],
    edges = validEdges(nodes, graph.edges),
    items = Object.fromEntries(nodes.map((n) => [n.id, n.name]));
  const [picked, set] = useState(focusRecord || selected?.id || nodes[0]?.id),
    [modal, edit] = useState(null),
    [suggest, propose] = useState([]),
    [filter, show] = useState(""),
    [narrow, fitNarrow] = useState(false),
    [wide, expand] = useState(false),
    [near, focus] = useState(nodes.length > 9),
    [reset, increment] = useState(0);
  const match =
    (query.trim() &&
      nodes.find((n) => n.name.toLowerCase() === query.trim().toLowerCase())) ||
    nodes.find((n) => n.id === picked && matches(n, query)) ||
    nodes.find((n) => matches(n, query));
  const active = match?.id || picked;
  const view = graphSlice(nodes, edges, active, near && !!match, filter, query);
  const current = view.nodes.find((n) => n.id === active) || view.nodes[0];
  const graphRef = useRef(),
    canvas = useRef(),
    latest = useRef(),
    aside = useRef();
  const confirm = useConfirm(),
    dark = ui.theme === "dark";
  const saveGraph = (change) => save(key, { ...graph, ...change });
  const choose = (id) => {
    set(id);
    setQ("");
    if (papers.some((p) => p.id === id)) setCurr(id);
  };
  const layoutKey = near
    ? (narrow ? "compact/" : "") + active
    : filter
      ? "filter/" + filter
      : "";
  const savePosition = (id, pos) => {
    if (layoutKey) {
      const local = graph.localPositions || {};
      saveGraph({
        localPositions: {
          ...local,
          [layoutKey]: { ...local[layoutKey], [id]: pos },
        },
      });
    } else saveGraph({ positions: { ...graph.positions, [id]: pos } });
  };
  const clearPositions = async () => {
    if (
      await confirm(
        "自动排列",
        "将恢复当前视图的自动布局，保留其它视图中拖动的位置。",
        "恢复",
      )
    ) {
      if (layoutKey)
        saveGraph({
          localPositions: { ...graph.localPositions, [layoutKey]: {} },
        });
      else {
        const positions = { ...graph.positions };
        for (const n of view.nodes) delete positions[n.id];
        saveGraph({ positions });
      }
      increment((r) => r + 1);
    }
  };
  latest.current = { savePosition, choose, edit };
  const deps = JSON.stringify([
    view.nodes.map((n) => [n.id, n.name, n.year, n.kind, n.milestone?.early]),
    view.edges,
    near && active,
    near,
    filter,
    dark,
    narrow,
    reset,
  ]);
  useEffect(() => {
    const ink = dark ? "#eaf3ef" : "#193339",
      bg = dark ? "#213532" : "#fff";
    const focused = near && !!match;
    const positions = autoPositions(view.nodes, view.edges, active, focused);
    if (narrow && focused)
      for (const p of Object.values(positions)) p.x *= 0.54;
    const saved = layoutKey
      ? graph.localPositions?.[layoutKey]
      : graph.positions;
    const g = cy({
      container: canvas.current,
      boxSelectionEnabled: false,
      layout: { name: "preset", padding: 31 },
      minZoom: 0.09,
      maxZoom: 3,
      elements: [
        ...view.nodes.map((n) => ({
          data: {
            id: n.id,
            label:
              n.name.slice(0, 25) +
              "\n" +
              (n.year
                ? yearFor(n, true) +
                  (String(n.year) !== yearFor(n, true) ? " → " + n.year : "")
                : n.kind),
            kind: n.kind,
          },
          position: saved?.[n.id] || positions[n.id],
        })),
        ...view.edges.map((e) => ({
          data: { ...e, color: colors[e.kind] || colors.custom },
        })),
      ],
      style: [
        {
          selector: "node",
          style: {
            shape: "round-rectangle",
            width: narrow && focused ? 130 : 172,
            height: 68,
            "background-color": bg,
            "border-color": dark ? "#53736c" : "#bdd2ca",
            "border-width": 1.5,
            "font-family": "Segoe UI,Microsoft Yahei,sans-serif",
            "font-weight": 600,
            "font-size": !near && view.nodes.length > 12 ? 17 : 15,
            label: "data(label)",
            "text-wrap": "wrap",
            "text-max-width": narrow && focused ? 126 : 165,
            "text-valign": "center",
            "text-halign": "center",
            color: ink,
            "line-height": 1.4,
          },
        },
        {
          selector: 'node[kind != "文献"]',
          style: { "border-color": "#bd8a58", "border-style": "dashed" },
        },
        {
          selector: "node.highlight",
          style: {
            "background-color": "#116c5b",
            color: "white",
            "border-color": "#116c5b",
          },
        },
        {
          selector: "edge",
          style: {
            width: 2.2,
            "target-arrow-shape": "triangle",
            "line-color": "data(color)",
            "target-arrow-color": "data(color)",
            "curve-style": "bezier",
            "font-size": 12,
            label:
              !narrow && (focused || view.edges.length < 12)
                ? "data(label)"
                : "",
            color: ink,
            "text-background-color": bg,
            "text-background-opacity": 1,
            "text-background-padding": 4,
            "text-background-shape": "round-rectangle",
          },
        },
        {
          selector: 'edge[kind != "method"]',
          style: { "line-style": "dashed" },
        },
        { selector: ".dimmed", style: { opacity: 0.42 } },
        { selector: 'edge[kind = "method"]', style: { width: 3 } },
      ],
    });

    graphRef.current = g;
    g.on("tap", "node", (e) => latest.current.choose(e.target.id()));
    g.on("tap", "edge", (e) =>
      latest.current.edit({ ...e.target.data(), edge: true }),
    );
    g.on("dragfree", "node", (e) =>
      latest.current.savePosition(e.target.id(), { ...e.target.position() }),
    );
    const fit = () => {
      fitNarrow(canvas.current.clientWidth < 570);
      g.resize();
      if (g.nodes().length) {
        g.fit(undefined, narrow ? 10 : 26);
        if (g.zoom() > 1.22) {
          g.zoom(1.22);
          g.center();
        }
      }
    };
    const observer = new ResizeObserver(fit);
    observer.observe(canvas.current);
    fit();
    return () => {
      observer.disconnect();
      g.destroy();
    };
  }, [deps]);
  useEffect(() => {
    const g = graphRef.current;
    g.elements().removeClass("highlight dimmed");
    if (current) {
      const center = g.getElementById(current.id);
      center.addClass("highlight");
      if (!near && view.nodes.length > 8)
        g.edges().difference(center.closedNeighborhood()).addClass("dimmed");
    }
    if (aside.current) aside.current.scrollTop = 0;
  }, [current?.id, deps]);
  const zoom = (ratio) => {
    const g = graphRef.current;
    g.zoom({
      level: g.zoom() * ratio,
      renderedPosition: { x: g.width() / 2, y: g.height() / 2 },
    });
  };
  const allKinds = Object.fromEntries(
    Object.entries(types).filter(([k]) => edges.some((e) => e.kind === k)),
  );
  const addEdge = (e = {}) =>
    edit({
      edge: true,
      source: current?.id || nodes[0]?.id,
      target: nodes.find((n) => n.id !== (current?.id || nodes[0]?.id))?.id,
      kind: "method",
      label: "",
      ...e,
    });
  const maxEvidencePage =
    papers.find((p) => p.id === modal?.target)?.pages || 600;
  function commit(remove = false) {
    const { edge, color, ...data } = modal;
    const id = data.id || uid(),
      k = edge ? "edges" : "nodes";
    const updated = graph[k].filter((n) => n.id !== id);
    if (!remove) updated.push({ ...data, id });
    saveGraph({
      [k]: updated,
      ...(remove && !edge
        ? {
            edges: graph.edges.filter(
              (e) => e.source !== id && e.target !== id,
            ),
          }
        : {}),
    });
    if (!edge) choose(remove ? updated[0]?.id || papers[0]?.id : id);
    if (!remove && edge) {
      choose(data.source);
      focus(true);
    }
    show("");
    edit(null);
  }
  return (
    <div className="column fill research-graph">
      <Header
        title={t("关系图谱", "Knowledge graph")}
        sub={
          nodes.length +
          " 个节点 · " +
          edges.length +
          " 条关系 · 箭头指向后续工作，实线表示方法扩展"
        }
      >
        <Button
          icon={Plus}
          className="outline"
          onClick={() => edit({ name: "", kind: "方法" })}
        >
          {localize("知识节点")}
        </Button>
        <Button
          disabled={nodes.length < 2}
          className="primary"
          icon={Link}
          onClick={() => addEdge()}
        >
          {localize("添加关系")}
        </Button>
      </Header>
      <div className="graph-filters">
        <div className="view-switch">
          <Button
            className={near ? "active" : ""}
            icon={Focus}
            onClick={() => {
              focus(true);
              show("");
              if (current) choose(current.id);
            }}
          >
            聚焦
          </Button>
          <Button
            className={!near ? "active" : ""}
            icon={Network}
            onClick={() => {
              focus(false);
              setQ("");
              show("");
            }}
          >
            全图
          </Button>
        </div>
        <select
          aria-label="选择图谱节点"
          value={current?.id || ""}
          onChange={(e) => {
            choose(e.target.value);
            show("");
            focus(true);
          }}
        >
          {!current && <option value="">选择节点</option>}
          {nodes.map((n) => (
            <option value={n.id} key={n.id}>
              {n.name}
            </option>
          ))}
        </select>
        <Select
          aria-label="筛选关系类型"
          items={{ "": "全部关系", ...allKinds }}
          onChange={(v) => {
            show(v);
            if (v) {
              focus(false);
              setQ("");
            }
          }}
          value={filter}
        />
        <span className="spacer" />
        <small>
          {view.nodes.length} 个节点 · {view.edges.length} 条关系
        </small>
        <Button
          icon={PanelRight}
          title={wide ? "显示论文详情" : "展开画布"}
          className={wide ? "active" : ""}
          onClick={() => expand(!wide)}
        />
        <Button
          icon={Download}
          title={localize("导出关系图")}
          disabled={!view.nodes.length}
          onClick={() => {
            const a = document.createElement("a");
            const faded = graphRef.current.edges(".dimmed");
            faded.removeClass("dimmed");
            a.href = graphRef.current.png({
              full: true,
              scale: 2,
              bg: dark ? "#132a26" : "#ffffff",
            });
            faded.addClass("dimmed");
            a.download = (near ? current?.name || "focus" : "graph") + ".png";
            a.click();
          }}
        />
      </div>
      <div className="graphwrap grow">
        <div className="diagram">
          <div ref={canvas} className="cy" aria-label="可拖动的研究关系图" />
          {!view.nodes.length && (
            <div className="graph-empty">
              <Empty title="未找到匹配节点">
                <Button
                  onClick={() => {
                    setQ("");
                    show("");
                  }}
                >
                  清空筛选
                </Button>
              </Empty>
            </div>
          )}
          <div className="graph-bottom">
            <div className="graph-key">
              {Object.entries(allKinds)
                .filter(([k]) => view.edges.some((e) => e.kind === k))
                .map(([k, label]) => (
                  <span key={k}>
                    <i
                      style={{
                        borderColor: colors[k],
                        borderTopStyle: k === "method" ? "solid" : "dashed",
                      }}
                    />
                    {label}
                  </span>
                ))}
            </div>
            <div className="view-switch zoomtools">
              <Button icon={Minus} title="缩小图谱" onClick={() => zoom(0.8)} />
              <Button icon={Plus} title="放大图谱" onClick={() => zoom(1.25)} />
              <Button
                icon={Maximize}
                title={localize("适应窗口")}
                onClick={() => graphRef.current.fit(undefined, 32)}
              />
              <Button
                icon={RotateCcw}
                title="恢复自动布局"
                onClick={clearPositions}
              />
            </div>
          </div>
        </div>
        <aside hidden={wide} className="properties scroll" ref={aside}>
          {current ? (
            <TrailDetails
              node={current}
              nodes={nodes}
              edges={edges.filter((e) => !filter || filter === e.kind)}
              choose={(id) => {
                choose(id);
                focus(true);
              }}
              editEdge={edit}
              editNode={edit}
            />
          ) : (
            <Empty title={localize("选择一个节点")} />
          )}
          {!demo && (
            <Action
              icon={Sparkles}
              className="outline full"
              disabled={nodes.length < 2}
              onClick={async () => {
                const context = nodes.map(({ id, name, kind, title }) => ({
                  id,
                  name,
                  kind,
                  title,
                }));
                if (
                  !(await confirm(
                    "建议跨领域关系",
                    "只向 " +
                      provider +
                      " 发送此课题的节点名称、类型及文献题名。候选关系需逐条确认。\n" +
                      context.map((n) => n.name).join("、"),
                  ))
                )
                  return;
                const r = await api("assist", {
                  mode: "chat",
                  message:
                    "从给定节点中提出至多三条有潜力的跨领域迁移或方法关联，标为假设。仅返回 JSON 数组，每项包含 source 和 target（已有 id），label（8字以内），text（短理由和验证方式）。",
                  context: JSON.stringify(context),
                  consent: true,
                  provider: route,
                });
                const rows = JSON.parse(
                  r.text.slice(
                    r.text.indexOf("["),
                    r.text.lastIndexOf("]") + 1,
                  ),
                ).filter(
                  (x) =>
                    items[x.source] && items[x.target] && x.source !== x.target,
                );
                if (!rows.length) notify("没有找到可关联的节点");
                propose(rows);
              }}
            >
              {localize("AI 建议关系")}
            </Action>
          )}
          {suggest.map((s, i) => (
            <button
              key={i}
              className="citation"
              onClick={() =>
                addEdge({
                  source: s.source,
                  target: s.target,
                  label: String(s.label || ""),
                  why: String(s.text || ""),
                  kind: "idea",
                })
              }
            >
              {items[s.source]} → {items[s.target]}
              <p>{s.text}</p>
              {localize("查看建议 ↗")}
            </button>
          ))}
        </aside>
      </div>
      {modal && (
        <Modal
          title={modal.edge ? "编辑关系" : "知识节点"}
          close={() => edit(null)}
        >
          {modal.edge ? (
            <>
              {[
                ["起点", "source"],
                ["终点", "target"],
              ].map(([label, k]) => (
                <Field key={k} name={label}>
                  <Select
                    items={items}
                    value={modal[k]}
                    onChange={(v) => edit({ ...modal, [k]: v })}
                  />
                </Field>
              ))}
              <Field name={localize("关系类型")}>
                <Select
                  items={types}
                  value={modal.kind}
                  onChange={(kind) => edit({ ...modal, kind })}
                />
              </Field>
              <Field name={localize("关系名称")}>
                <input
                  value={modal.label}
                  onChange={(e) => edit({ ...modal, label: e.target.value })}
                  placeholder="例如 引入新损失函数"
                />
              </Field>
            </>
          ) : (
            <>
              <Field name={localize("节点类型")}>
                <Select
                  items={Object.fromEntries(
                    [
                      "方法",
                      "模型",
                      "问题",
                      "数据集",
                      "指标",
                      "领域",
                      "想法",
                    ].map((v) => [v, v]),
                  )}
                  value={modal.kind}
                  onChange={(kind) => edit({ ...modal, kind })}
                />
              </Field>
              <Field name={localize("节点名称")}>
                <input
                  value={modal.name}
                  onChange={(e) => edit({ ...modal, name: e.target.value })}
                />
              </Field>
            </>
          )}
          <Field name={localize("依据、页码或待验证的问题")}>
            <textarea
              rows="4"
              value={
                modal.edge ? (modal.why ?? modal.text ?? "") : modal.text || ""
              }
              onChange={(e) =>
                edit({
                  ...modal,
                  [modal.edge ? "why" : "text"]: e.target.value,
                })
              }
            />
          </Field>
          {modal.edge && (
            <>
              <Field
                name="终点文献的 PDF 页码"
                hint={"可留空，填写时须在 1 到 " + maxEvidencePage + " 之间"}
              >
                <input
                  type="number"
                  min="1"
                  max={maxEvidencePage}
                  value={modal.page ?? ""}
                  onChange={(e) =>
                    edit({
                      ...modal,
                      page: e.target.value ? +e.target.value : null,
                    })
                  }
                />
              </Field>
              <Field name="章节或表号">
                <input
                  value={modal.section || ""}
                  placeholder="例如 表 2 · 主实验"
                  onChange={(e) => edit({ ...modal, section: e.target.value })}
                />
              </Field>
            </>
          )}
          <div className="row end">
            {modal.id && (
              <Action
                icon={Trash2}
                onClick={async () => {
                  if (
                    await confirm(
                      "移除记录",
                      "该操作会同时移除依附在此记录上的关系。",
                    )
                  )
                    commit(true);
                }}
              >
                {localize("移除")}
              </Action>
            )}
            <Button
              className="primary"
              disabled={
                modal.edge
                  ? !modal.label?.trim() ||
                    modal.source === modal.target ||
                    !items[modal.source] ||
                    !items[modal.target] ||
                    (modal.page != null &&
                      modal.page !== "" &&
                      (!Number.isInteger(+modal.page) ||
                        modal.page < 1 ||
                        modal.page > maxEvidencePage))
                  : !modal.name?.trim()
              }
              onClick={() => commit()}
            >
              {localize("确认保存")}
            </Button>
          </div>
        </Modal>
      )}
    </div>
  );
}
