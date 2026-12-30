import { tr as localize } from "./labels";
import React, {
  createContext,
  useContext,
  useState,
  useEffect,
  useRef,
} from "react";
import {
  X,
  Loader2,
  ArrowRight,
  Check,
  ChevronDown,
  AlertTriangle,
} from "lucide-react";
export const Desk = createContext(null);
export const useDesk = () => useContext(Desk);
export const uid = () => crypto.randomUUID().replaceAll("-", "").slice(0, 14);
export const inTopic = (paper, id) =>
  paper.project === id || !!paper.alsoIn?.includes(id);
export const split = (s) =>
  s
    .split(/[,，、\n]/)
    .map((x) => x.trim())
    .filter(Boolean);
export const link = (url) => (/^https?:\/\//.test(url) ? url : undefined);
export const statuses = { unread: "未读", reading: "在读", done: "已读" };
export const openDoi = (p) =>
  link(p.source) ||
  (p.doi
    ? "https://doi.org/" + p.doi.replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "")
    : link(p.url));
export function download(name, content, type = "text/plain") {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
let mutations = 0;
export const hasPendingRequests = () => mutations > 0;
export async function api(path, data, method) {
  const updating = data !== undefined || (method && method !== "GET");
  if (updating) mutations++;
  try {
    return await request(path, data, method);
  } finally {
    if (updating) mutations--;
  }
}
async function request(path, data, method) {
  const form = data instanceof FormData;
  const r = await fetch("/api/" + path, {
    method: method || (data === undefined ? "GET" : "POST"),
    headers: {
      "X-ResearchDesk": "1",
      ...(!form && data !== undefined
        ? { "Content-Type": "application/json" }
        : {}),
    },
    body: form ? data : JSON.stringify(data),
  });
  const result = await r.json().catch(() => null);
  if (!r.ok) {
    const error = new Error(
      typeof result?.detail === "string"
        ? result.detail
        : "请求未完成 (" + r.status + ")",
    );
    error.status = r.status;
    throw error;
  }
  return result;
}
export function useLoad(path, dep = "", watch = null) {
  const [data, set] = useState(null);
  const { notify } = useDesk();
  useEffect(() => {
    let ok = true;
    set(null);
    if (!path) return;
    // A page can finish translating while its paper is being reopened.
    let pending = [];
    const unsubscribe = watch?.((apply) => {
      if (pending) pending.push(apply);
      else set(apply);
    });
    api(path)
      .then((d) => {
        if (!ok) return;
        set(pending.reduce((value, apply) => apply(value), d));
        pending = null;
      })
      .catch((e) => ok && notify(e.message));
    return () => {
      ok = false;
      unsubscribe?.();
    };
  }, [path, dep, watch]);
  return [data, set];
}
export function Button({
  icon: Icon,
  children,
  className = "",
  busy,
  ...props
}) {
  return (
    <button
      type="button"
      {...props}
      disabled={props.disabled || busy}
      className={"btn " + className + (!children ? " icon" : "")}
      aria-label={
        props["aria-label"] ||
        props.title ||
        (typeof children === "string" ? children : undefined)
      }
    >
      {busy ? (
        <Loader2 className="spin" size={16} />
      ) : (
        Icon && <Icon size={16} />
      )}
      {children}
    </button>
  );
}
export function Action({ onClick, ...props }) {
  const [busy, set] = useState(false);
  const { notify } = useDesk();
  return (
    <Button
      {...props}
      busy={busy}
      onClick={async (e) => {
        if (busy) return;
        set(true);
        try {
          await onClick(e);
        } catch (err) {
          notify(err.message);
        } finally {
          set(false);
        }
      }}
    />
  );
}
export function Modal({
  title,
  close,
  children,
  wide = false,
  locked = false,
}) {
  const ref = useRef();
  useEffect(() => {
    const d = ref.current;
    d.showModal();
    return () => d.close();
  }, []);
  return (
    <dialog
      ref={ref}
      onCancel={(e) => (locked ? e.preventDefault() : close())}
      onClick={(e) => {
        if (!locked && e.target === ref.current) close();
      }}
      className={wide ? "wide" : ""}
    >
      <section>
        <div className="row modalhead">
          <h2>{title}</h2>
          <Button
            icon={X}
            title={localize("关闭")}
            onClick={close}
            disabled={locked}
          />
        </div>
        <div className="form">{children}</div>
      </section>
    </dialog>
  );
}
export function Field({ name, children, hint }) {
  return (
    <label className="field">
      <span>{localize(name)}</span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  );
}
export function Empty({ icon: Icon = ArrowRight, title, children }) {
  return (
    <div className="empty">
      <Icon size={28} />
      <b>{localize(title)}</b>
      {children}
    </div>
  );
}
export function Header({ title, sub, children }) {
  return (
    <div className="row sectionhead">
      <div>
        <h1>{title}</h1>
        {sub && <small>{sub}</small>}
      </div>
      <div className="row wrap">{children}</div>
    </div>
  );
}
export function Chips({ tags = [] }) {
  return (
    <div className="chips">
      {tags.map((t, i) => (
        <span
          key={i}
          className={
            "chip col" + ([...t].reduce((n, c) => n + c.charCodeAt(0), 0) % 5)
          }
        >
          {t}
        </span>
      ))}
    </div>
  );
}
export function Note({ children }) {
  return (
    <div className="notice">
      <AlertTriangle size={16} />
      <div>{children}</div>
    </div>
  );
}
export function useConfirm() {
  const { setConfirm } = useDesk();
  return (title, description, action = "确认") =>
    new Promise((resolve) =>
      setConfirm({ title, description, action, resolve }),
    );
}
export function Status({ value }) {
  return (
    <span className={"status " + value}>
      <i />
      {localize(statuses[value] || value)}
    </span>
  );
}
export function Panel({ title, children, actions }) {
  return (
    <section className="panel">
      <div className="row panelhead">
        <h3>{title}</h3>
        {actions}
      </div>
      {children}
    </section>
  );
}
export function Select({ items, value, onChange, ...props }) {
  return (
    <select {...props} value={value} onChange={(e) => onChange(e.target.value)}>
      {Object.entries(items).map(([id, name]) => (
        <option key={id} value={id}>
          {localize(name)}
        </option>
      ))}
    </select>
  );
}
export function AskConfirm({ data, close }) {
  const decide = (v) => {
    data.resolve(v);
    close();
  };
  return (
    <Modal title={data.title} close={() => decide(false)}>
      <div className="confirmtext">{data.description}</div>
      <div className="row end">
        <Button onClick={() => decide(false)}>{localize("取消")}</Button>
        <Button className="primary" icon={Check} onClick={() => decide(true)}>
          {data.action}
        </Button>
      </div>
    </Modal>
  );
}
