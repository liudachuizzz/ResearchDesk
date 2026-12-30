import React, { useEffect, useRef, useState } from "react";
import { ArrowLeft, CalendarRange, GitFork, Search } from "lucide-react";
import { Desk, Button, AskConfirm } from "./base";
import { EditPaper } from "./library";
import Timeline from "./timeline";
import Graph from "./graph";
import { sampleData } from "./sampleData";

// No reference to the real workspace, its persistence queue, or its AI route.
export default function Demo({ close, t }) {
  const [{ project, papers, graph }, update] = useState(sampleData);
  const [view, setView] = useState("timeline"),
    [curr, setCurr] = useState("daylight"),
    [focus, setFocus] = useState("daylight"),
    [query, setQ] = useState(""),
    [modal, show] = useState(null),
    [confirm, setConfirm] = useState(null);
  const dialog = useRef(null),
    search = useRef(null);
  useEffect(() => {
    const el = dialog.current;
    el.showModal();
    return () => el.close();
  }, []);
  const go = (name, id = curr) => {
    setView(name);
    setQ("");
    setFocus(id);
  };
  const key = "graph_" + project.id;
  const context = {
    demo: true,
    project,
    pid: project.id,
    papers,
    query,
    setQ,
    t,
    show,
    go,
    ui: { topics: [project], [key]: graph, theme: "light" },
    selected: papers.find((p) => p.id === curr),
    setCurr,
    focusRecord: focus,
    setConfirm,
    save(name, value) {
      if (name === key) update((s) => ({ ...s, graph: value }));
    },
    edit(id, fields) {
      update((s) => ({
        ...s,
        papers: s.papers.map((p) => (p.id === id ? { ...p, ...fields } : p)),
      }));
      return true;
    },
  };
  const View = view === "timeline" ? Timeline : Graph;
  return (
    <dialog
      ref={dialog}
      className="demo-window"
      aria-labelledby="demo-title"
      onCancel={close}
      onKeyDown={(e) => {
        if ((e.ctrlKey || e.metaKey) && e.key === "k") {
          e.preventDefault();
          e.stopPropagation();
          search.current?.focus();
        }
      }}
    >
      <Desk.Provider value={context}>
        <div className="shell demo-shell" data-theme="light">
          <div className="demo-bar">
            <img src="/logo.svg" width="32" alt="ResearchDesk" />
            <div className="demo-id">
              <b id="demo-title">
                {t("自适应阅读灯", "Adaptive reading lamps")}
              </b>
              <small>
                {t(
                  "虚构示例 · 修改会在退出时清空",
                  "Fictional demo · Changes reset on exit",
                )}
              </small>
            </div>
            <div className="view-switch">
              {[
                ["timeline", CalendarRange, t("时间线", "Timeline")],
                ["graph", GitFork, t("关系图谱", "Graph")],
              ].map(([name, Icon, label]) => (
                <Button
                  key={name}
                  className={view === name ? "active" : ""}
                  aria-pressed={view === name}
                  icon={Icon}
                  onClick={() => go(name)}
                >
                  {label}
                </Button>
              ))}
            </div>
            <label className="search">
              <Search size={16} />
              <input
                ref={search}
                value={query}
                onChange={(e) => setQ(e.target.value)}
                placeholder={t("搜索示例", "Search demo")}
                aria-label={t("搜索示例", "Search demo")}
              />
            </label>
            <Button className="outline" icon={ArrowLeft} onClick={close}>
              {t("退出示例", "Exit demo")}
            </Button>
          </div>
          <div className="stage">
            <View key={view + focus} />
          </div>
          {modal?.paper && (
            <EditPaper paper={modal.paper} close={() => show(null)} />
          )}
          {confirm && (
            <AskConfirm data={confirm} close={() => setConfirm(null)} />
          )}
        </div>
      </Desk.Provider>
    </dialog>
  );
}
