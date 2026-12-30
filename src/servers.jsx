import { tr as localize } from "./labels";
import React, { useState, useEffect, useRef } from "react";
import {
  Server,
  Plus,
  RefreshCw,
  Terminal,
  Folder,
  ArrowLeft,
  Upload,
  File,
  Download,
  Power,
  Monitor,
  PlugZap,
  Cpu,
  Activity,
  HardDrive,
  MemoryStick,
  ShieldCheck,
} from "lucide-react";
import {
  Action,
  Button,
  Modal,
  Header,
  Field,
  Empty,
  Note,
  Panel,
  useDesk,
  useConfirm,
  api,
  Select,
} from "./base";
export function useHosts() {
  const [hosts, set] = useState([]);
  const refresh = async () => set(await api("ssh"));
  useEffect(() => {
    refresh();
  }, []);
  return [hosts, refresh];
}
const num = (n) => (n == null ? "—" : Number(n).toFixed(1));
export function Hardware({ host }) {
  const [info, set] = useState(null),
    [error, warn] = useState(""),
    [idle, since] = useState(0);
  useEffect(() => {
    let ok = true,
      timer;
    const poll = async () => {
      try {
        const s = await api("stats/" + host);
        if (!ok) return;
        set(s);
        warn("");
        const isIdle =
          s.gpu.trim() &&
          s.gpu
            .trim()
            .split("\n")
            .every((l) => +l.split(",")[1] < 4);
        since((v) => (isIdle ? v || Date.now() : 0));
      } catch (e) {
        if (ok) warn(e.message);
      }
      if (ok) timer = setTimeout(poll, 6000);
    };
    poll();
    return () => {
      ok = false;
      clearTimeout(timer);
    };
  }, [host]);
  if (error) return <Note>{error}</Note>;
  if (!info) return <small>{localize("读取设备信息…")}</small>;
  const bar = (name, value, Icon) => (
    <div className="gauge">
      <div className="row">
        <Icon size={16} />
        {name}
        <span className="spacer" />
        <b>{num(value)}%</b>
      </div>
      <progress value={Number(value) || 0} max="100" />
    </div>
  );
  return (
    <div className="hardware">
      {info.gpu.trim() ? (
        info.gpu
          .trim()
          .split("\n")
          .map((l, i) => {
            const [name, u, m, total, temp] = l.split(",").map((s) => s.trim());
            return (
              <div key={i}>
                <div className="row">
                  <Cpu size={18} />
                  <h3>{name}</h3>
                  <span className="spacer" />
                  {temp} °C
                </div>
                <div className="gauges">
                  {bar("GPU", u, Activity)}
                  {bar(
                    "显存 " + m + " / " + total + " MiB",
                    (100 * m) / total,
                    MemoryStick,
                  )}
                </div>
              </div>
            );
          })
      ) : (
        <p>当前未检测到可查询的 NVIDIA GPU</p>
      )}
      <div className="gauges">
        {bar("CPU", info.cpu, Cpu)}
        {bar("内存", info.mem, MemoryStick)}
      </div>
      <small>
        <HardDrive size={14} />
        {localize("工作盘剩余")}
        {num(info.free)} GiB · 每 6 秒更新
      </small>
      {idle > 0 && Date.now() - idle > 300000 && (
        <Note>
          GPU 已连续 5 分钟低于 4% 利用率，请检查排队、数据加载和计费状态。
        </Note>
      )}
    </div>
  );
}
function NewHost({ saved, close, done }) {
  const confirm = useConfirm();
  const [cfg, set] = useState(
      saved || {
        name: "AutoDL",
        host: "",
        port: 22,
        user: "root",
        rate: "",
        root: "/root/autodl-tmp/ResearchDesk",
      },
    ),
    [command, type] = useState(""),
    [pass, password] = useState(""),
    [identity, privateKey] = useState(""),
    [auth, choose] = useState("password");
  const field = (key, label, kind = "text") => (
    <Field key={key} name={label}>
      <input
        type={kind}
        value={cfg[key]}
        disabled={!!saved && !["name", "rate"].includes(key)}
        onChange={(e) =>
          set({
            ...cfg,
            [key]: e.target.value,
            fingerprint: !["name", "rate"].includes(key) ? "" : cfg.fingerprint,
          })
        }
      />
    </Field>
  );
  const parse = (s) => {
    type(s);
    const host = s.match(/([\w.-]+)@([\w.-]+)/),
      port = s.match(/-p\s*(\d+)/);
    if (host)
      set({
        ...cfg,
        user: host[1],
        host: host[2],
        port: port ? Number(port[1]) : 22,
        fingerprint: "",
      });
  };
  return (
    <Modal
      title={saved ? "重新连接 · " + saved.name : "连接 AutoDL / Linux GPU"}
      close={close}
    >
      {!saved && (
        <Field
          name={localize("粘贴 SSH 登录命令自动填写")}
          hint="只解析用户名、主机和端口，不执行粘贴的命令"
        >
          <input
            placeholder="ssh -p 12345 root@your-instance"
            value={command}
            onChange={(e) => parse(e.target.value)}
          />
        </Field>
      )}
      <div className="grid2">
        {field("name", "名称")}
        {field("rate", "参考单价（元/小时）", "number")}
      </div>
      {field("host", "主机名")}
      <div className="grid2">
        {field("user", "用户")}
        {field("port", "端口", "number")}
      </div>
      {field("root", "远程工作目录")}
      {!cfg.fingerprint ? (
        <Action
          className="primary"
          disabled={!cfg.host}
          icon={ShieldCheck}
          onClick={async () => {
            const r = await api("ssh/probe", cfg);
            set({ ...cfg, fingerprint: r.fingerprint });
          }}
        >
          {localize("读取主机指纹")}
        </Action>
      ) : (
        <>
          <Field
            name={localize("主机指纹")}
            hint="请通过可信渠道核对后再登录。已保存的连接会拒绝指纹变更。"
          >
            <code>{cfg.fingerprint}</code>
          </Field>
          <Select
            items={{
              password: "临时密码",
              identity: "本地私钥路径",
              agent: "SSH Agent",
            }}
            value={auth}
            onChange={choose}
          />
          {auth === "identity" && (
            <Field name={localize("本地私钥文件")}>
              <input
                value={identity}
                onChange={(e) => privateKey(e.target.value)}
              />
            </Field>
          )}
          {auth !== "agent" && (
            <Field
              name={auth === "password" ? "临时密码（不保存）" : "可选密钥口令"}
            >
              <input
                autoComplete="off"
                type="password"
                value={pass}
                onChange={(e) => password(e.target.value)}
              />
            </Field>
          )}
          <Action
            className="primary"
            icon={PlugZap}
            onClick={async () => {
              if (
                await confirm(
                  "确认指纹并连接",
                  cfg.host +
                    ":" +
                    cfg.port +
                    "\n" +
                    cfg.fingerprint +
                    "\n\n使用所选凭据认证，并在 " +
                    cfg.root +
                    " 建立 runs 和 data 子目录。不会自动租用实例或发送工程文件。",
                  "连接",
                )
              ) {
                const r = await api("ssh/connect", {
                  ...cfg,
                  confirm: true,
                  identity: auth === "identity" ? identity : "",
                  password: auth === "agent" ? "" : pass,
                });
                password("");
                await done(r.id);
                close();
              }
            }}
          >
            {localize("核对后连接")}
          </Action>
        </>
      )}
    </Modal>
  );
}
function Browser({ host }) {
  const [path, go] = useState(""),
    [files, set] = useState([]),
    [busy, loading] = useState(false),
    { notify } = useDesk(),
    confirm = useConfirm();
  const list = async (p) => {
    set(await api("ssh/" + host + "/files?path=" + encodeURIComponent(p)));
  };
  useEffect(() => {
    list(path).catch((e) => notify(e.message));
  }, [path, host]);
  const upload = async (f) => {
    if (
      !f ||
      !(await confirm(
        "上传到远程 data 目录",
        f.name +
          " · " +
          (f.size / 1048576).toFixed(2) +
          " MiB，已有同名文件不会被覆盖。",
        "上传",
      ))
    )
      return;
    loading("上传中…");
    try {
      let part = "",
        offset = 0,
        r;
      do {
        const end = Math.min(f.size, offset + 16 * 1024 * 1024),
          form = new FormData();
        form.append("file", f.slice(offset, end), f.name);
        r = await api(
          "ssh/" +
            host +
            "/upload?part=" +
            part +
            "&offset=" +
            offset +
            "&final=" +
            (end === f.size),
          form,
        );
        part = r.part;
        offset = r.offset;
        loading(Math.floor((offset / Math.max(1, f.size)) * 100) + "%");
      } while (offset < f.size);
      notify(r.path);
      go("data");
      await list("data");
    } catch (e) {
      notify(e.message);
    } finally {
      loading(false);
    }
  };
  return (
    <Panel
      title={localize("远程文件")}
      actions={
        <>
          <Action
            icon={RefreshCw}
            onClick={() => list(path)}
            title={localize("刷新文件")}
          />
          <label className="btn outline">
            <Upload size={15} />
            {busy || "上传数据"}
            <input
              hidden
              type="file"
              disabled={busy}
              onChange={(e) => upload(e.target.files[0])}
            />
          </label>
        </>
      }
    >
      <div className="pad">
        <div className="row">
          <Button
            icon={ArrowLeft}
            disabled={!path}
            title={localize("上级")}
            onClick={() => go(path.split("/").slice(0, -1).join("/"))}
          />
          <code>/{path}</code>
        </div>
        <small>
          大文件按 16 MiB 分块传输，完成后保存到 data 目录。同名文件不会被覆盖。
        </small>
        {files.map((f) => {
          const sub = [path, f.name].filter(Boolean).join("/");
          return (
            <div key={sub} className="row filerow">
              {f.dir ? (
                <Button icon={Folder} onClick={() => go(sub)}>
                  {f.name}
                </Button>
              ) : (
                <>
                  <File size={15} />
                  <span className="cut">{f.name}</span>
                  <span className="spacer" />
                  <small>{(f.size / 1024).toFixed(1)} KiB</small>
                  <a
                    className="btn"
                    href={
                      "/api/ssh/" +
                      host +
                      "/download?path=" +
                      encodeURIComponent(sub)
                    }
                  >
                    <Download size={15} />
                  </a>
                </>
              )}
            </div>
          );
        })}
      </div>
    </Panel>
  );
}
function Envs({ host }) {
  const { save, ui, notify } = useDesk(),
    key = "python_" + host,
    [name, set] = useState(""),
    [envs, show] = useState(""),
    confirm = useConfirm();
  return (
    <Panel
      title={localize("远程 Python 环境")}
      actions={
        <Action
          icon={Terminal}
          onClick={async () => show(await api("ssh/" + host + "/envs"))}
        >
          {localize("查看 Conda 环境")}
        </Action>
      }
    >
      <div className="pad">
        {envs && <pre>{envs}</pre>}
        <Field name={localize("默认解释器路径")}>
          <input
            defaultValue={ui[key] || "python3"}
            key={ui[key]}
            onBlur={(e) => save(key, e.target.value)}
          />
        </Field>
        <div className="row toolbar">
          <input
            value={name}
            placeholder={localize("新虚拟环境名称")}
            onChange={(e) => set(e.target.value)}
          />
          <Action
            className="outline"
            disabled={!name}
            onClick={async () => {
              if (
                await confirm(
                  "创建虚拟环境",
                  "使用远端 python3 -m venv 创建 " +
                    name +
                    "，不会额外安装依赖。",
                )
              ) {
                const r = await api("ssh/" + host + "/venv", {
                  name,
                  confirm: true,
                });
                save(key, r.path);
                notify("已设置为默认环境");
              }
            }}
          >
            {localize("创建 venv")}
          </Action>
        </div>
      </div>
    </Panel>
  );
}
export default function Servers() {
  const [hosts, refresh] = useHosts(),
    [key, choose] = useState("local"),
    [modal, show] = useState(false),
    h = hosts.find((v) => v.id === key),
    { ui, state, go, t } = useDesk();
  return (
    <div className="page scroll">
      <Header
        title={t("计算中心", "Compute")}
        sub="管理本机和已开机的 AutoDL / Linux 实例"
      >
        <Button className="primary" icon={Plus} onClick={() => show(true)}>
          {localize("添加 SSH 连接")}
        </Button>
      </Header>
      <div className="row wrap machinebar">
        <Button
          icon={Monitor}
          onClick={() => choose("local")}
          className={key === "local" ? "active" : "outline"}
        >
          {localize("本机")}
        </Button>
        {hosts.map((m) => (
          <Button
            key={m.id}
            icon={Server}
            onClick={() => choose(m.id)}
            className={m.id === key ? "active" : "outline"}
          >
            {m.name} · {m.connected ? "已连接" : "离线"}
          </Button>
        ))}
      </div>
      <Panel
        title={h ? h.name + " · " + h.host : "本地计算机"}
        actions={
          h?.connected ? (
            <Action
              icon={Power}
              onClick={async () => {
                await api("ssh/" + key + "/disconnect", {});
                refresh();
              }}
            >
              {localize("断开会话")}
            </Action>
          ) : h ? (
            <Button icon={PlugZap} onClick={() => show(h)}>
              {localize("重新连接")}
            </Button>
          ) : (
            <Button onClick={() => go("runs")}>{localize("实验记录 ↗")}</Button>
          )
        }
      >
        <div className="pad">
          {h && !h.connected ? (
            <p>重新登录可继续查看已提交的实验。</p>
          ) : (
            <Hardware host={key} key={key} />
          )}
          <p>
            <code>{h ? h.root : ui.python || state.home}</code>
          </p>
          {h && (
            <small>单价参考 ¥{h.rate}/小时。断开 SSH 不会停止实例计费。</small>
          )}
        </div>
      </Panel>
      {!h && (
        <Panel title={localize("AutoDL 接入")}>
          <div className="pad">
            <p>
              在 AutoDL 控制台手动启动实例，复制 SSH 登录命令，点击上方「添加
              SSH 连接」。连接后可查看显存、传输文件、指定环境和后台提交实验。
            </p>
            <a
              target="_blank"
              rel="noreferrer"
              href="https://www.autodl.com/console/homepage/personal"
            >
              {localize("打开 AutoDL 控制台 ↗")}
            </a>
          </div>
        </Panel>
      )}
      {h?.connected && (
        <>
          <Envs key={key + "env"} host={key} />
          <Browser key={key} host={key} />
        </>
      )}
      {modal && (
        <NewHost
          saved={modal === true ? null : modal}
          close={() => show(false)}
          done={async (id) => {
            await refresh();
            choose(id);
          }}
        />
      )}
    </div>
  );
}
