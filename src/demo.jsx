import React, { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  CalendarRange,
  GitFork,
  Search,
  LibraryBig,
} from "lucide-react";
import { Desk, Button, AskConfirm } from "./base";
import Library, { EditPaper } from "./library";
import Citations from "./citations";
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
  const [docs, store] = useState(() => ({
    ["shelves_" + project.id]: [
      {
        id: "methods",
        name: t("调光方法", "Dimming methods"),
        parent: "",
        ids: ["timer", "daylight", "smooth", "zones"],
      },
      {
        id: "tests",
        name: t("对照实验", "Comparisons"),
        parent: "",
        ids: ["timer", "window"],
      },
    ],
    note_daylight: {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            {
              type: "text",
              text: t(
                "试着从时间线打开两条分支，对比它们各自改进了什么。",
                "Compare the two branches in the timeline.",
              ),
            },
          ],
        },
      ],
    },
  }));
  const [message, notify] = useState("");
  const librarySession = useRef({}),
    documents = useRef(docs);
  const dialog = useRef(null),
    search = useRef(null);
  useEffect(() => {
    const el = dialog.current;
    el.showModal();
    return () => el.close();
  }, []);
  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => notify(""), 3000);
    return () => clearTimeout(timer);
  }, [message]);
  const go = (name, id = curr) => {
    setView(name === "notebook" ? "library" : name);
    setQ("");
    setFocus(id);
  };
  const key = "graph_" + project.id;
  const context = {
    demo: true,
    en: t(false, true),
    librarySession,
    notify,
    all: papers,
    loadDocument: async (key) => documents.current[key] ?? null,
    open: (paper) => show({ paper }),
    project,
    pid: project.id,
    papers,
    query,
    setQ,
    t,
    show,
    go,
    ui: { ...docs, topics: [project], [key]: graph, theme: "light" },
    selected: papers.find((p) => p.id === curr),
    setCurr,
    focusRecord: focus,
    setConfirm,
    save(name, value) {
      if (name === key) update((s) => ({ ...s, graph: value }));
      else {
        documents.current = { ...documents.current, [name]: value };
        store(documents.current);
      }
      return Promise.resolve(true);
    },
    edit(id, fields) {
      update((s) => ({
        ...s,
        papers: s.papers.map((p) => (p.id === id ? { ...p, ...fields } : p)),
      }));
      return true;
    },
  };
  const View =
    view === "timeline" ? Timeline : view === "library" ? Library : Graph;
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
                ["library", LibraryBig, t("文献库", "Library")],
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
          {message && (
            <div role="status" className="toast">
              {message}
            </div>
          )}
          {modal?.cite && (
            <Citations
              papers={modal.cite}
              initial={modal.tab}
              close={() => show(null)}
            />
          )}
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
