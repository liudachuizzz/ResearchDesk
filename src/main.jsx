import { createWrites } from "./writes";
import { translationTasks } from "./translationTasks";
import { tr as localize } from "./labels";
import React, { useState, useEffect, useRef, lazy, Suspense } from "react";
import { createRoot } from "react-dom/client";
import {
  LibraryBig,
  Search,
  Settings2,
  ChevronRight,
  ChevronDown,
  Plus,
  BookOpen,
  CalendarRange,
  GitFork,
  Lightbulb,
  PenTool,
  FlaskConical,
  Server,
  Network,
  Check,
  PanelLeft,
  X,
  Sparkles,
  FolderOpen,
  Loader2,
  NotebookText,
  CloudCheck,
  Sun,
  Moon,
  ArrowUp,
  FileText,
  CircleAlert,
  History,
} from "lucide-react";
import {
  Desk,
  inTopic,
  Button,
  Action,
  Modal,
  AskConfirm,
  Field,
  Select,
  Empty,
  api,
  hasPendingRequests,
  useDesk,
  uid,
  useConfirm,
} from "./base";
import Library, { Import, EditPaper } from "./library";
import Citations from "./citations";
import Timeline from "./timeline";
import "./style.css";
import "./review.css";
import "./collections.css";
import { ModelSettings, ModelButton } from "./models";
import { currentAI } from "./modelRoute";

const Demo = lazy(() => import("./demo"));
const Reader = lazy(() => import("./reader"));
const MapView = lazy(() => import("./graph"));
const Notebook = lazy(() => import("./notebook"));
const Board = lazy(() => import("./board"));
const Ideas = lazy(() => import("./ideas"));
const Designer = lazy(() => import("./designer"));
const Runs = lazy(() => import("./runs"));
const Servers = lazy(() => import("./servers"));
const views = {
  library: Library,
  timeline: Timeline,
  graph: MapView,
  reader: Reader,
  notebook: Notebook,
  board: Board,
  ideas: Ideas,
  design: Designer,
  runs: Runs,
  servers: Servers,
};
const nav = [
  ["library", "文献库", "Library", LibraryBig],
  ["timeline", "时间线", "Timeline", CalendarRange],
  ["graph", "关系图谱", "Knowledge graph", GitFork],
  ["reader", "阅读器", "Reader", BookOpen],
  ["notebook", "笔记", "Notes", NotebookText],
  ["board", "白板", "Whiteboard", PenTool],
  ["ideas", "想法库", "Ideas", Lightbulb],
  ["design", "模型设计", "Model designer", Network],
  ["runs", "实验记录", "Experiments", FlaskConical],
  ["servers", "计算中心", "Compute", Server],
];
function App() {
  const [state, setState] = useState(),
    [view, setView] = useState("library"),
    [curr, setCurr] = useState(""),
    [focusRecord, setFocusRecord] = useState(""),
    [topic, setTopic] = useState(""),
    [tabs, setTabs] = useState([]),
    [modal, show] = useState(null),
    [msg, setMsg] = useState(""),
    [confirm, setConfirm] = useState(null),
    [query, setQ] = useState(""),
    [chat, setChat] = useState(false),
    [context, setContext] = useState(""),
    [collapsed, toggle] = useState(false),
    [focus, focusMode] = useState(false),
    [{ pending, failed: fail }, setStatus] = useState({
      pending: 0,
      failed: 0,
    });
  const timer = useRef(),
    librarySession = useRef({}),
    search = useRef();
  const notify = (m) => {
    setMsg(String(m));
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setMsg(""), 5200);
  };
  const [writes] = useState(() =>
    createWrites(
      (key, value, partial) =>
        partial
          ? api("paper/" + key.slice(6), value)
          : api("state/" + key, { value }, "PUT"),
      setStatus,
      (e) => notify("未保存 · " + e.message),
    ),
  );
  const loadDocument = (key) => writes.read(key, () => api("state/" + key));
  const refresh = () =>
    api("state")
      .then((d) => setState(d))
      .catch((e) => notify(e.message));
  useEffect(() => {
    refresh();
    const key = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "k") {
        e.preventDefault();
        search.current?.focus();
      }
      if (e.key === "Escape") focusMode(false);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  useEffect(() => {
    if (state?.papers.some((p) => p.available && !p.pages)) {
      let t = setTimeout(refresh, 2300);
      return () => clearTimeout(t);
    }
  }, [state]);
  useEffect(() => {
    const before = (e) => {
      if (pending || fail || translationTasks.snapshot().length) {
        writes.flush();
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", before);
    return () => window.removeEventListener("beforeunload", before);
  }, [pending, fail]);
  const [address, changeAddress] = useState(() => window.location.hash);
  useEffect(() => {
    const changed = () => changeAddress(window.location.hash);
    window.addEventListener("hashchange", changed);
    return () => window.removeEventListener("hashchange", changed);
  }, []);
  const loaded = !!state;
  useEffect(() => {
    const desktop = window.chrome?.webview;
    if (!desktop || !loaded) return;
    const onClose = async (event) => {
      if (event.data !== "prepare-close") return;
      const saved = await writes.drain();
      desktop.postMessage(
        !saved
          ? "unsaved"
          : hasPendingRequests() || translationTasks.snapshot().length
            ? "busy"
            : "saved",
      );
    };
    desktop.addEventListener("message", onClose);
    desktop.postMessage("ready");
    return () => desktop.removeEventListener("message", onClose);
  }, [loaded, writes]);
  useEffect(() => {
    if (!loaded || !address) return;
    if (address === "#demo") {
      show("demo");
      return;
    }
    const match =
      /^#(timeline|graph|reader|models)(?:\/([a-z0-9_-]{1,80}))?(?:\/([1-9]\d{0,2})(?:\/([a-z0-9_-]{1,80}))?)?$/.exec(
        address,
      );
    if (!match) return;
    const [, target, slug, num, mark] = match;
    if (target === "models") {
      show("models");
      return;
    }
    const p = state.papers.find((x) => x.id === slug && !x.archived);
    if (slug && !p) {
      notify("本地资料库中未找到该论文");
      return;
    }
    if (p) {
      setCurr(p.id);
      setTopic(p.project);
      if (target === "reader") {
        setTabs((old) => (old.includes(p.id) ? old : [...old, p.id]));
        if (num && +num <= p.pages)
          setState((old) => ({
            ...old,
            papers: old.papers.map((x) =>
              x.id === p.id ? { ...x, page: +num } : x,
            ),
          }));
      }
    }
    setFocusRecord(target === "reader" ? mark || "" : p?.id || "");
    setView(target);
    setQ("");
    show(null);
    focusMode(false);
  }, [loaded, address]);
  if (!state)
    return (
      <div className="splash">
        <img width="46" src="/logo.svg" />
        <h2>ResearchDesk</h2>
        {msg ? (
          <>
            <p>{msg}</p>
            <Button onClick={refresh}>重试连接</Button>
          </>
        ) : (
          <Loader2 className="spin" />
        )}
      </div>
    );
  const { ui } = state,
    topics = ui.topics,
    project =
      topics.find((t) => t.id === topic) ||
      topics.find((t) => t.id === ui.current) ||
      topics[0],
    pid = project.id;
  document.documentElement.lang = ui.lang === "en" ? "en" : "zh-CN";
  const en = ui.lang === "en",
    t = (cn, english) => (en ? english : cn);
  const all = state.papers.filter((p) => !p.archived),
    papers = all.filter((p) => inTopic(p, pid)),
    selected = papers.find((p) => p.id === curr) || papers[0];
  const save = (key, value, background = false) => {
    if (!background)
      setState((prev) => ({ ...prev, ui: { ...prev.ui, [key]: value } }));
    return writes.put(key, value, { delayed: background });
  };
  const edit = (id, fields) => {
    setState((prev) => ({
      ...prev,
      papers: prev.papers.map((p) => (p.id === id ? { ...p, ...fields } : p)),
    }));
    return writes.put("paper:" + id, fields, { partial: true });
  };
  const addPaper = (p) => {
    setState((prev) => ({
      ...prev,
      papers: [p, ...prev.papers.filter((i) => i.id !== p.id)],
    }));
    setCurr(p.id);
    if (!inTopic(p, pid) || p.archived) {
      edit(p.id, {
        archived: false,
        ...(!inTopic(p, pid) ? { alsoIn: [...(p.alsoIn || []), pid] } : {}),
      });
    }
  };
  const go = (v, id = "") => {
    if (window.location.hash) {
      window.history.replaceState(
        null,
        "",
        window.location.pathname + window.location.search,
      );
      changeAddress("");
    }
    setFocusRecord(id);
    setView(v);
    setQ("");
    focusMode(false);
    show(null);
    if (window.innerWidth <= 920) toggle(false);
  };
  const open = (p, page, mark = "") => {
    if (!p) return;
    setCurr(p.id);
    if (!inTopic(p, pid)) setTopic(p.project);
    setTabs((old) => (old.includes(p.id) ? old : [...old, p.id]));
    if (p.available)
      edit(p.id, {
        ...(page && page <= p.pages ? { page } : {}),
        ...(p.status === "unread" ? { status: "reading" } : {}),
      });
    go("reader", mark);
  };
  const choose = (id) => {
    setTabs([]);
    setTopic(id);
    save("current", id);
    go("library");
    setContext("");
  };
  const ask = (ctx) => {
    setContext(ctx || "");
    setChat(true);
  };
  const opts = {
    state,
    ui,
    all,
    papers,
    selected,
    project,
    pid,
    go,
    notify,
    open,
    edit,
    save,
    addPaper,
    loadDocument,
    drain: writes.drain,
    librarySession,
    setCurr,
    show,
    refresh,
    setConfirm,
    query,
    focusRecord,
    setQ,
    ask,
    focus,
    focusMode,
    t,
    en,
    ...currentAI(ui, state.profiles),
    setProfiles: (profiles) => setState((old) => ({ ...old, profiles })),
  };
  const View = views[view],
    close = () => {
      if (["#models", "#demo"].includes(window.location.hash)) {
        window.history.replaceState(
          null,
          "",
          window.location.pathname + window.location.search,
        );
        changeAddress("");
      }
      show(null);
    },
    active = nav.find((e) => e[0] === view);
  return (
    <Desk.Provider value={opts}>
      <div
        data-theme={ui.theme || "light"}
        className={
          "shell " +
          (collapsed ? "compact " : "") +
          (focus ? "focus " : "") +
          (chat ? "withchat" : "")
        }
      >
        <aside className="side">
          <div className="brand">
            <img src="/logo.svg" />
            <b>ResearchDesk</b>
          </div>
          <button
            className="project"
            title={project.name}
            onClick={() => show("topics")}
          >
            <span className="projecticon">
              <FolderOpen size={17} />
            </span>
            <span>{project.abbr || project.name}</span>
            <ChevronDown size={15} />
          </button>
          <nav>
            {nav.map(([v, cn, eng, Icon], i) => (
              <React.Fragment key={v}>
                {[0, 3, 7].includes(i) && (
                  <div className="navtitle">
                    {i === 0
                      ? t("文献管理", "DISCOVER")
                      : i === 3
                        ? t("阅读与思考", "RESEARCH")
                        : t("实验室", "LAB")}
                  </div>
                )}
                <button
                  className={view === v ? "chosen" : ""}
                  onClick={() => go(v)}
                  title={t(cn, eng)}
                >
                  <Icon size={18} strokeWidth={1.75} />
                  <span>{t(cn, eng)}</span>
                  {i === 0 && <em>{papers.length}</em>}
                </button>
              </React.Fragment>
            ))}
          </nav>
          <div className="sidefoot">
            <button onClick={() => show("settings")} title={localize("设置")}>
              <Settings2 size={18} />
              <span>{t("偏好设置", "Preferences")}</span>
            </button>
            <div className="local">
              <i />
              <span>{t("本地工作区", "Local workspace")}</span>
            </div>
          </div>
        </aside>
        <main>
          <header>
            <Button
              icon={PanelLeft}
              title={localize("折叠导航")}
              onClick={() => toggle(!collapsed)}
            />
            <span className="crumb">{project.abbr || project.name}</span>
            <ChevronRight size={13} />
            <b>{active[en ? 2 : 1]}</b>
            <label className="search">
              <Search size={16} />
              <input
                ref={search}
                maxLength={200}
                placeholder={
                  ["timeline", "graph"].includes(view)
                    ? t("查模型、任务、研究改进", "Find models, tasks, changes")
                    : t(
                        "搜论文、标签、批注、笔记或全文",
                        "Papers, tags, notes or text",
                      )
                }
                value={query}
                onChange={(e) => {
                  setQ(e.target.value);
                  if (!["library", "timeline", "graph"].includes(view))
                    setView("library");
                }}
              />
              <kbd>Ctrl K</kbd>
            </label>
            <Button
              icon={ui.theme === "dark" ? Sun : Moon}
              title={localize("切换主题")}
              onClick={() =>
                save("theme", ui.theme === "dark" ? "light" : "dark")
              }
            />
            <ModelButton compact />
            <Button
              className={"assistantbtn " + (chat ? "on" : "")}
              icon={Sparkles}
              onClick={() => {
                setChat(!chat);
                setContext("");
              }}
            >
              AI {t("助手", "Assistant")}
            </Button>
          </header>
          {tabs.length > 0 && (
            <div className="tabs">
              {tabs
                .map((id) => all.find((p) => p.id === id))
                .filter(Boolean)
                .map((p) => (
                  <div
                    key={p.id}
                    className={
                      view === "reader" && selected?.id === p.id
                        ? "current"
                        : ""
                    }
                  >
                    <button onClick={() => open(p)}>
                      <FileText size={13} />
                      {p.name}
                    </button>
                    <Button
                      icon={X}
                      title={localize("关闭标签")}
                      onClick={() => {
                        setTabs(tabs.filter((i) => i !== p.id));
                        if (view === "reader" && selected?.id === p.id)
                          go("library");
                      }}
                    />
                  </div>
                ))}
            </div>
          )}
          <div className="stage">
            <Suspense
              fallback={
                <div className="splash">
                  <Loader2 className="spin" />
                </div>
              }
            >
              <View
                key={
                  pid +
                  (["timeline", "graph"].includes(view) ? focusRecord : "") +
                  (["reader", "notebook"].includes(view) ? selected?.id : "")
                }
              />
            </Suspense>
          </div>
          <footer>
            <span className="dot" /> {project.name}
            <span className="spacer" />
            <TranslationStatus />
            {fail ? <CircleAlert size={12} /> : <CloudCheck size={13} />}
            {fail ? (
              <button className="retry" onClick={writes.retry}>
                {t(
                  fail + " 项未保存，点击重试",
                  "Retry unsaved changes (" + fail + ")",
                )}
              </button>
            ) : pending ? (
              t("正在保存", "Saving")
            ) : (
              t("已保存到本机", "Saved locally")
            )}
          </footer>
        </main>
        {chat && (
          <Chat
            key={pid}
            context={context}
            clear={() => setContext("")}
            close={() => setChat(false)}
          />
        )}
        {modal === "demo" && (
          <Suspense
            fallback={
              <div className="toast">{t("正在打开示例", "Loading demo…")}</div>
            }
          >
            <Demo close={close} t={t} />
          </Suspense>
        )}
        {(modal === "import" ||
          modal === "references" ||
          modal?.pdfFiles ||
          modal?.importTab ||
          modal === "import-search" ||
          modal?.related) && (
          <Import
            references={modal === "references" || modal?.importTab === "refs"}
            collection={modal?.collection}
            picked={modal?.pdfFiles}
            related={modal?.related}
            discover={modal === "import-search" || !!modal?.related}
            close={close}
          />
        )}
        {modal?.cite && (
          <Citations
            papers={modal.cite}
            initial={modal.tab}
            page={modal.page}
            close={close}
          />
        )}
        {modal?.paper && <EditPaper paper={modal.paper} close={close} />}
        {modal === "topics" && <Topics choose={choose} close={close} />}
        {modal === "models" && <ModelSettings close={close} />}
        {modal === "settings" && <Settings close={close} />}
        {confirm && (
          <AskConfirm data={confirm} close={() => setConfirm(null)} />
        )}
        {msg && (
          <div className="toast" onClick={() => setMsg("")}>
            {msg}
          </div>
        )}
      </div>
    </Desk.Provider>
  );
}
function TranslationStatus() {
  const { all, open, t } = useDesk();
  const jobs = React.useSyncExternalStore(
    translationTasks.subscribe,
    translationTasks.snapshot,
  );
  if (!jobs.length) return null;
  return (
    <div className="translation-status">
      {jobs.map(({ id, page, current, total, stopping }) => {
        const paper = all.find((p) => p.id === id);
        const name = paper?.name || id;
        return (
          <span key={id}>
            <Loader2 className="spin" size={13} />
            <button
              disabled={!paper}
              title={name}
              onClick={() => open(paper, page)}
            >
              {name} ·{" "}
              {stopping ? t("即将停止", "Stopping") : t("翻译", "Translating")}{" "}
              {current}/{total}
            </button>
            <button
              disabled={stopping}
              title={t("本页译完后停止", "Stop after this page") + " · " + name}
              onClick={() => translationTasks.stop(id)}
            >
              <X size={13} />
            </button>
          </span>
        );
      })}
    </div>
  );
}
function Topics({ choose, close }) {
  const { ui, save, pid } = useDesk(),
    [name, set] = useState("");
  return (
    <Modal title={localize("切换课题")} close={close}>
      {ui.topics.map((t) => (
        <Button
          key={t.id}
          className="outline"
          icon={t.id === pid ? Check : FolderOpen}
          onClick={() => choose(t.id)}
        >
          {t.name}
        </Button>
      ))}
      <div className="row">
        <input
          placeholder={localize("新课题名称")}
          value={name}
          onChange={(e) => set(e.target.value)}
        />
        <Action
          icon={Plus}
          className="primary"
          disabled={!name.trim()}
          onClick={async () => {
            const id = uid();
            await save("topics", [...ui.topics, { name, id }]);
            choose(id);
          }}
        >
          {localize("新建")}
        </Action>
      </div>
    </Modal>
  );
}
function Settings({ close }) {
  const { ui, state, save, edit, show, t } = useDesk();
  return (
    <Modal title={localize("偏好设置 · Preferences")} close={close}>
      <Field name="界面语言 / Language">
        <Select
          items={{ zh: "简体中文", en: "English" }}
          value={ui.lang || "zh"}
          onChange={(v) => save("lang", v)}
        />
      </Field>
      <Button icon={GitFork} className="outline" onClick={() => show("demo")}>
        {t(
          "体验文献库、时间线与图谱示例",
          "Try the library, timeline and graph demo",
        )}
      </Button>
      <b>{localize("AI 服务")}</b>
      <ModelButton />
      <label className="row option-check">
        <input
          type="checkbox"
          checked={ui.figureCrops !== false}
          onChange={(e) => save("figureCrops", e.target.checked)}
        />
        翻译时允许所选模型辅助识别复杂插图
      </label>
      <small>
        优先在本机识别。开启后只在翻译确认范围内发送必要的插图裁片。关闭后仅发送文字。
      </small>
      <Field
        name={localize("术语表 · 每行一条")}
        hint="翻译时会随原文发给所选模型"
      >
        <textarea
          rows="5"
          maxLength={5000}
          defaultValue={ui.glossary || ""}
          placeholder="learning rate = 学习率"
          onBlur={(e) => save("glossary", e.target.value)}
        />
      </Field>
      <Field
        name={localize("本地 Python 解释器")}
        hint="用于运行实验，留空使用系统 python"
      >
        <input
          defaultValue={ui.python || ""}
          onBlur={(e) => save("python", e.target.value)}
        />
      </Field>
      <Field name={localize("资料目录")}>
        <code>{state.home}</code>
      </Field>
      {state.papers
        .filter((p) => p.archived)
        .map((p) => (
          <Button
            key={p.id}
            icon={History}
            onClick={() => edit(p.id, { archived: false })}
          >
            恢复 {p.name}
          </Button>
        ))}
      <Button onClick={close} className="primary">
        {localize("完成")}
      </Button>
    </Modal>
  );
}
function Chat({ close, context, clear }) {
  const { ui, save, pid, provider, route, usesCodex } = useDesk(),
    confirm = useConfirm(),
    key = "chat_" + pid,
    history = ui[key] || [];
  const [msg, set] = useState(""),
    bottom = useRef();
  useEffect(() => {
    bottom.current?.scrollIntoView();
  }, [history.length]);
  return (
    <aside className="chat">
      <div className="row panelhead">
        <Sparkles size={17} />
        <h3>{localize("AI 助手")}</h3>
        <Button icon={X} title={localize("收起助手")} onClick={close} />
      </div>
      <div className="grow scroll pad">
        {!history.length && (
          <Empty title={localize("从一个问题开始")} icon={Sparkles}>
            <small>
              在阅读器中选中文本，或直接提问。对话随课题保存。
              {usesCodex ? "Codex 使用临时会话。" : ""}
            </small>
          </Empty>
        )}
        {history.map((h, i) => (
          <div key={i} className={"bubble " + h.role}>
            <small>{h.role === "user" ? "你" : h.provider}</small>
            {h.text}
          </div>
        ))}
        <span ref={bottom} />
      </div>
      {context && (
        <div className="context">
          <Button icon={X} onClick={clear} title={localize("移除引文")} />
          {context.slice(0, 185)}…
        </div>
      )}
      <div className="pad">
        <textarea
          rows="4"
          placeholder={localize("提问、比较方法或梳理想法…")}
          value={msg}
          onChange={(e) => set(e.target.value)}
        />
        <div className="row">
          <ModelButton />
          <div className="spacer" />
          <Action
            disabled={!msg.trim()}
            icon={ArrowUp}
            className="primary"
            onClick={async () => {
              if (
                !(await confirm(
                  "发送至 " + provider,
                  "将发送问题、最近 6 条对话及下列引用资料。\n" +
                    (context || "无引用") +
                    "\n\n" +
                    msg,
                  "发送",
                ))
              )
                return;
              const result = await api("assist", {
                mode: "chat",
                provider: route,
                message: msg,
                history: history.map(({ role, text }) => ({ role, text })),
                context,
                consent: true,
              });
              await save(key, [
                ...history,
                { role: "user", text: msg },
                { role: "assistant", provider, text: result.text },
              ]);
              set("");
              clear();
            }}
          >
            {localize("发送")}
          </Action>
        </div>
      </div>
    </aside>
  );
}
createRoot(document.getElementById("root")).render(<App />);

import "./work.css";
import "./welcome.css";
