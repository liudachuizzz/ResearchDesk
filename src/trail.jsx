import React from "react";
import {
  ArrowUpRight,
  BookOpen,
  CalendarRange,
  GitFork,
  Pencil,
  ExternalLink,
  ChevronRight,
} from "lucide-react";
import { Button, useDesk, link } from "./base";
import {
  track,
  citations,
  homepage,
  colors,
  relations,
  publication,
} from "./literature";

export function EvidenceLink({ paper: p, page, section, compact = false }) {
  const { open } = useDesk();
  if (!p) return null;
  let label = section || "来源";
  if (p.available && page && page <= p.pages)
    return (
      <Button
        className={compact ? "evidence-jump" : "outline"}
        icon={BookOpen}
        title={p.name + " · " + label + " · PDF 第 " + page + " 页"}
        onClick={() => open(p, Number(page))}
      >
        {compact ? "P." + page : "第 " + page + " 页 · " + label}
      </Button>
    );
  const evidence =
    /预印本/.test(label) && p.preprint ? link(p.preprint) : homepage(p);
  return evidence ? (
    <a
      className={compact ? "evidence-jump" : "btn outline"}
      href={evidence}
      target="_blank"
      rel="noreferrer"
      title={label}
    >
      {compact ? "出处" : label}
      <ArrowUpRight size={14} />
    </a>
  ) : null;
}

export function TrailDetails({
  node: n,
  nodes,
  edges,
  choose,
  editEdge,
  editNode,
}) {
  const { show, go, open, setCurr } = useDesk();
  const paper = !!n.title;
  const m = n.milestone || {},
    connected = citations(n.id, edges);
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const jump = () => {
    setCurr(n.id);
    go(editEdge ? "timeline" : "graph", n.id);
  };
  return (
    <div className="trail-details">
      <div className="row">
        <small>{paper ? publication(n) : n.kind}</small>
        <span className="spacer" />
        <Button
          icon={Pencil}
          title={paper ? "编辑文献与研究进展" : "编辑知识节点"}
          onClick={() => (paper ? show({ paper: n }) : editNode(n))}
        />
      </div>
      <h2>{n.name}</h2>
      {paper ? (
        <>
          <span className="route-tag">{track(n)}</span>
          <p className="trail-title">{n.zh || n.title}</p>
          <div className="row wrap trail-actions">
            <Button
              icon={editEdge ? CalendarRange : GitFork}
              onClick={jump}
              className="primary"
            >
              {editEdge ? "时间线" : "关系图谱"}
            </Button>
            {n.available ? (
              <Button
                icon={BookOpen}
                className="outline"
                onClick={() => open(n)}
              >
                阅读
              </Button>
            ) : (
              <Button
                icon={BookOpen}
                className="outline"
                onClick={() => open(n)}
              >
                关联 PDF
              </Button>
            )}
            {homepage(n) && (
              <a
                className="btn icon"
                title="打开论文来源"
                href={homepage(n)}
                target="_blank"
                rel="noreferrer"
              >
                <ExternalLink size={16} />
              </a>
            )}
          </div>
          {n.preprint && (
            <a
              href={link(n.preprint)}
              className="subtlelink"
              target="_blank"
              rel="noreferrer"
            >
              查看早期公开稿 <ArrowUpRight size={14} />
            </a>
          )}
          {!!m.task && (
            <>
              <h4>任务与输出</h4>
              <p>{m.task}</p>
            </>
          )}
          {!!m.change && (
            <>
              <h4>方法与改进</h4>
              <p>{m.change}</p>
            </>
          )}
          {!!m.metrics && <div className="metric-note">{m.metrics}</div>}
          {!!m.limits && (
            <>
              <h4>比较时注意</h4>
              <p>{m.limits}</p>
            </>
          )}
          {!!m.version && <p className="trail-version">{m.version}</p>}
          {(m.section || m.page) && (
            <div className="trail-proof">
              <EvidenceLink paper={n} page={m.page} section={m.section} />
            </div>
          )}
          {n.repo && (
            <a
              className="subtlelink"
              target="_blank"
              rel="noreferrer"
              href={link(n.repo)}
            >
              代码 · {n.repo.split("/").pop()} <ArrowUpRight size={13} />
            </a>
          )}
        </>
      ) : (
        <p>{n.text}</p>
      )}
      <h4>关联记录 · {connected.length}</h4>
      {!connected.length && <small>还没有符合条件的连线。</small>}
      {connected.map((e) => {
        const source = byId.get(e.source),
          target = byId.get(e.target);
        const other = n.id === e.source ? target : source;
        if (!other) return null;
        return (
          <div key={e.id} className="trail-edge">
            <div className="row">
              <i className="edge-dot" style={{ background: colors[e.kind] }} />
              <small>
                {relations[e.kind] || e.kind} · {e.label}
              </small>
              <span className="spacer" />
              {editEdge && (
                <Button
                  icon={Pencil}
                  title={"编辑关系 " + e.label}
                  onClick={() => editEdge({ ...e, edge: true })}
                />
              )}
            </div>
            <button className="trail-next" onClick={() => choose(other.id)}>
              {source.name} → {target.name}
              <ChevronRight size={14} />
            </button>
            {!!(e.why || e.text) && <p>{e.why || e.text}</p>}
            {(e.page || e.section) && (
              <div className="row wrap">
                <small>
                  {target.name} · {e.section}
                </small>
                <EvidenceLink
                  paper={target}
                  page={e.page}
                  section={e.section}
                  compact
                />
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
