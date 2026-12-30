import React, { useEffect, useRef, useState } from "react";
import {
  ArrowDownToLine,
  ArrowDownUp,
  GitFork,
  CalendarRange,
  ChevronRight,
} from "lucide-react";
import { Button, Empty, Header, Select, useDesk, download } from "./base";
import {
  track,
  yearFor,
  byDate,
  matches,
  timelineText,
  validEdges,
} from "./literature";
import { EvidenceLink, TrailDetails } from "./trail";

export default function Timeline() {
  const {
    ui,
    demo,
    pid,
    papers,
    project,
    go,
    show,
    t,
    query,
    setQ,
    setCurr,
    focusRecord,
  } = useDesk();
  const [direction, chooseTrack] = useState(""),
    [early, mode] = useState(false),
    [desc, sort] = useState(false),
    [active, select] = useState(focusRecord);
  const graph = ui["graph_" + pid] || { nodes: [], edges: [] },
    nodes = [...papers, ...graph.nodes],
    edges = validEdges(nodes, graph.edges);
  const tracks = [...new Set(papers.map(track))];
  const shown = papers
    .filter((p) => (!direction || track(p) === direction) && matches(p, query))
    .sort((a, b) => byDate(a, b, early) * (desc ? -1 : 1));
  const years = [...new Set(shown.map((p) => yearFor(p, early)))];
  const current = shown.find((p) => p.id === active) || shown[0];
  const root = useRef(),
    refs = useRef({}),
    detail = useRef();
  const selectItem = (id, reveal = false) => {
    const node = nodes.find((n) => n.id === id);
    if (!node?.title) {
      go("graph", id);
      return;
    }
    if (!shown.some((p) => p.id === id)) {
      chooseTrack("");
      setQ("");
    }
    setCurr(id);
    select(id);
    if (reveal)
      requestAnimationFrame(() =>
        refs.current[id]?.scrollIntoView({ block: "nearest" }),
      );
  };

  useEffect(() => {
    if (detail.current) detail.current.scrollTop = 0;
  }, [current?.id]);
  useEffect(() => {
    if (root.current) root.current.scrollTop = 0;
  }, [query, direction, early, desc]);
  useEffect(() => {
    if (focusRecord)
      refs.current[focusRecord]?.scrollIntoView({ block: "center" });
  }, [focusRecord]);
  const allYears = shown
    .map((p) => (early ? p.milestone?.early || p.year : p.year))
    .filter(Boolean)
    .sort();
  return (
    <div className="column fill timeline">
      <Header
        title={t("研究时间线", "Timeline")}
        sub={[
          allYears.length ? allYears[0] + "–" + allYears.at(-1) : "",
          shown.length + " 篇文献",
          new Set(shown.map(track)).size + " 个方向",
        ]
          .filter(Boolean)
          .join(" · ")}
      >
        <Button
          icon={ArrowDownToLine}
          disabled={!shown.length}
          onClick={() =>
            download(
              (project.abbr || project.name) + "-timeline.md",
              timelineText(project, shown, nodes, edges, early),
              "text/markdown;charset=utf-8",
            )
          }
        >
          导出梳理
        </Button>
        <Button
          icon={GitFork}
          className="outline"
          onClick={() => {
            if (current) setCurr(current.id);
            go("graph", current?.id);
          }}
        >
          {t("关系图谱", "Graph")}
        </Button>
      </Header>
      <div className="trail-filters">
        <Select
          aria-label="按研究方向筛选"
          items={{
            "": "全部方向",
            ...Object.fromEntries(tracks.map((v) => [v, v])),
          }}
          value={direction}
          onChange={chooseTrack}
        />
        <Select
          aria-label="时间线年份口径"
          items={{ formal: "正式发表年份", early: "首次公开年份" }}
          value={early ? "early" : "formal"}
          onChange={(v) => mode(v === "early")}
        />
        <Button
          icon={ArrowDownUp}
          title="切换时间顺序"
          onClick={() => sort(!desc)}
        >
          {desc ? "从新到旧" : "从早到晚"}
        </Button>
        <div className="spacer" />
        <div className="year-jumps">
          {years.map((year) => (
            <button
              key={year}
              className={
                yearFor(current || {}, early) === year ? "is-active" : ""
              }
              onClick={() => {
                const p = shown.find((p) => yearFor(p, early) === year);
                selectItem(p.id);
                refs.current[p.id]?.scrollIntoView({ block: "start" });
              }}
            >
              {year}
            </button>
          ))}
        </div>
      </div>
      {!current ? (
        <Empty icon={CalendarRange} title="没有符合筛选条件的文献">
          <Button
            onClick={() => {
              chooseTrack("");
              setQ("");
              if (!papers.length) show("import");
            }}
          >
            {papers.length ? "清空筛选" : "导入论文"}
          </Button>
        </Empty>
      ) : (
        <div className="trail-stage grow">
          <div ref={root} className="trail-list scroll">
            {years.map((y) => (
              <section className="trail-year" key={y}>
                <div>
                  <strong>{y}</strong>
                </div>
                <div>
                  {shown
                    .filter((p) => yearFor(p, early) === y)
                    .map((p) => {
                      const m = p.milestone || {},
                        isActive = p.id === current?.id;
                      const parents = edges
                        .filter((e) => e.target === p.id && e.kind === "method")
                        .map((e) => nodes.find((n) => n.id === e.source)?.name);
                      return (
                        <article
                          key={p.id}
                          ref={(el) => {
                            refs.current[p.id] = el;
                          }}
                          className={
                            "trail-paper" + (isActive ? " is-active" : "")
                          }
                        >
                          <button
                            className="trail-select"
                            onClick={() => selectItem(p.id)}
                          >
                            <span className="row wrap">
                              <b>{p.name}</b>
                              <small>{p.venue}</small>
                              <span className="spacer" />
                              <span className="route-tag">{track(p)}</span>
                              <ChevronRight size={15} />
                            </span>
                            <span className="trail-subtitle">
                              {p.zh || p.title}
                            </span>
                            {m.change && (
                              <span className="trail-change">{m.change}</span>
                            )}
                          </button>
                          <div className="row wrap trail-source">
                            {!!parents.length && (
                              <small>直接扩展 · {parents.join(" / ")}</small>
                            )}
                            {m.early && String(m.early) !== String(p.year) ? (
                              <small>
                                {early
                                  ? p.year + " 年发表"
                                  : m.early + " 年首次公开"}
                              </small>
                            ) : null}
                            {!demo && !p.available && (
                              <small>
                                {p.edition === "预印本" ? "网页稿" : "题录"} ·
                                未关联 PDF
                              </small>
                            )}
                            <span className="spacer" />
                            {(m.section || m.page) && (
                              <EvidenceLink
                                compact
                                paper={p}
                                page={m.page}
                                section={m.section}
                              />
                            )}
                            <Button
                              title={"查看 " + p.name + " 的关系图谱"}
                              icon={GitFork}
                              onClick={() => {
                                setCurr(p.id);
                                go("graph", p.id);
                              }}
                            >
                              图谱
                            </Button>
                          </div>
                        </article>
                      );
                    })}
                </div>
              </section>
            ))}
          </div>
          <aside className="scroll trail-aside" ref={detail}>
            <TrailDetails
              node={current}
              nodes={nodes}
              edges={edges}
              choose={(id) => selectItem(id, true)}
            />
          </aside>
        </div>
      )}
    </div>
  );
}
