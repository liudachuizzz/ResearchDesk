import { tr as localize } from "./labels";
import React, { useState, useEffect, useRef } from "react";
import {
  useDesk,
  useConfirm,
  Button,
  Action,
  Empty,
  Panel,
  Header,
  Select,
  Field,
  Modal,
  Note,
  api,
  useLoad,
  download,
} from "./base";
import {
  History,
  Download,
  Plus,
  Square,
  Play,
  Upload,
  Activity,
  Server,
  Monitor,
  FlaskConical,
  RefreshCw,
  CheckCircle2,
  GitCompare,
  Check,
  Clock3,
} from "lucide-react";
import { useVersions } from "./designer";
import { useHosts } from "./servers";
const states = {
  queued: "排队中",
  running: "运行中",
  success: "已完成",
  failed: "失败",
  timeout: "已超时",
  stopped: "已停止",
  imported: "外部记录",
};
const active = (r) => ["queued", "running"].includes(r?.state);
const price = (r) =>
  r.start && r.rate
    ? "¥" +
      (
        (r.rate * Math.max(0, (r.end || Date.now() / 1000) - r.start)) /
        3600
      ).toFixed(3)
    : "—";
function Launch({ close, items, item, hosts, done }) {
  const { ui, go } = useDesk(),
    confirm = useConfirm();
  const [id, version] = useState(item.id),
    [host, machine] = useState("local"),
    [py, interpreter] = useState(""),
    [args, type] = useState(""),
    [name, rename] = useState(""),
    [duration, limit] = useState(30),
    [auto, power] = useState(false),
    [agree, sign] = useState(""),
    [dataset, data] = useState(""),
    [split, divide] = useState(""),
    [note, comment] = useState("");
  const v = items.find((x) => x.id === id),
    h = hosts.find((x) => x.id === host);
  const executable =
    py || (h ? ui["python_" + host] || "python3" : ui.python || "python");
  const submit = async () => {
    const transfer = Object.keys(v.files);
    const body = {
      confirmed: true,
      host,
      version: id,
      name: name.trim() || v.name,
      python: executable,
      args,
      seconds: Math.round(duration * 60),
      shutdown: auto,
      confirmShutdown: agree,
      dataset,
      split,
      note,
      transfer,
    };
    if (
      await confirm(
        "确认执行可信代码",
        (h ? "发送到 " + h.host + " 的独立任务目录" : "在本机隔离副本运行") +
          "。代码将以该系统用户权限执行，目录隔离不能限制系统访问。\n\n" +
          executable +
          " -u " +
          v.entry +
          " " +
          args +
          "\n\n文件清单\n" +
          transfer.join("\n") +
          "\n\n还将写入任务管理脚本与运行参数。时限 " +
          duration +
          " 分钟。" +
          (h
            ? "参考训练费 ¥" +
              ((h.rate * duration) / 60).toFixed(2) +
              "，实例空闲也可能计费。"
            : "") +
          (auto ? "\n已选择成功后关闭整台实例，其他程序也会中断。" : ""),
        "提交实验",
      )
    ) {
      const job = await api("run", body);
      done(job);
      close();
    }
  };
  return (
    <Modal title={localize("提交实验")} close={close} wide>
      <div className="grid2">
        <Field name={localize("模型版本")}>
          <Select
            value={id}
            onChange={version}
            items={Object.fromEntries(
              items.map((v) => [v.id, v.name + " · " + v.hash.slice(0, 6)]),
            )}
          />
        </Field>
        <Field name={localize("计算设备")}>
          <Select
            value={host}
            onChange={(v) => {
              machine(v);
              interpreter("");
              power(false);
              sign("");
            }}
            items={{
              local: "本地计算机",
              ...Object.fromEntries(
                hosts.filter((h) => h.connected).map((h) => [h.id, h.name]),
              ),
            }}
          />
        </Field>
      </div>
      {!h && (
        <small>
          {localize("需要远程 GPU？")}
          <button onClick={() => go("servers")}>
            {localize("前往计算中心连接 AutoDL ↗")}
          </button>
        </small>
      )}
      <Field name={localize("实验名称")}>
        <input
          placeholder={v.name}
          value={name}
          onChange={(e) => rename(e.target.value)}
        />
      </Field>
      <Field
        name={localize("Python 解释器")}
        hint="请事先配置训练所需的环境。PairLab 需要 PyTorch。"
      >
        <input
          value={py}
          placeholder={executable}
          onChange={(e) => interpreter(e.target.value)}
        />
      </Field>
      <Field
        name={"运行参数 · " + v.entry}
        hint="使用双引号包住含空格或反斜杠的路径。参数会保存在任务记录中。"
      >
        <input
          value={args}
          onChange={(e) => type(e.target.value)}
          placeholder={
            v.graph.nodes.some((n) => n.id === "pairs")
              ? "--epochs 5 --seed 17 --device auto"
              : "输入脚本参数"
          }
        />
      </Field>
      <div className="grid2">
        <Field name={localize("数据集 / 版本")}>
          <input value={dataset} onChange={(e) => data(e.target.value)} />
        </Field>
        <Field name={localize("训练 / 验证 / 测试划分")}>
          <input value={split} onChange={(e) => divide(e.target.value)} />
        </Field>
      </div>
      <Field name={localize("实验假设 / 控制变量")}>
        <input value={note} onChange={(e) => comment(e.target.value)} />
      </Field>
      <Field name={localize("运行时限（分钟）")}>
        <input
          type="number"
          min="1"
          max="10080"
          value={duration}
          onChange={(e) => limit(e.target.value)}
        />
      </Field>
      {h && (
        <>
          <Note>
            按时限估算训练费 ¥{((+h.rate * duration) / 60).toFixed(2)}
            。实际费用以服务商账单为准，超时终止进程不会自动停止计费。
          </Note>
          <label>
            <input
              type="checkbox"
              checked={auto}
              onChange={(e) => power(e.target.checked)}
            />
            {localize("训练成功且队列为空时关闭整台远程实例")}
          </label>
          {auto && (
            <input
              value={agree}
              onChange={(e) => sign(e.target.value)}
              placeholder="仅限自己的独占 AutoDL 实例，输入 SHUTDOWN 确认"
            />
          )}
        </>
      )}
      <Action
        icon={Play}
        disabled={!(duration > 0) || (auto && agree !== "SHUTDOWN")}
        className="primary"
        onClick={submit}
      >
        {localize("检查执行清单")}
      </Action>
    </Modal>
  );
}
function Chart({ rows, other }) {
  const [metric, choose] = useState(""),
    keys = [...new Set(rows.flatMap((r) => Object.keys(r)))].filter(
      (i) => !["epoch", "step"].includes(i),
    );
  const key = keys.includes(metric)
    ? metric
    : keys.includes("f1")
      ? "f1"
      : keys[0];
  const values = [rows, other || []].map((rs) =>
    rs.filter((r) => r[key] != null).map((r) => r[key]),
  );
  const all = values.flat(),
    min = Math.min(...all),
    max = Math.max(...all);
  if (!all.length) return <small>运行日志中尚无可绘制数值。</small>;
  const x = (i, n) => 40 + (i * 530) / Math.max(1, n - 1),
    y = (v) => 130 - ((v - min) * 108) / (max - min || 1);
  return (
    <div>
      <div className="row wrap">
        <Select
          items={Object.fromEntries(keys.map((k) => [k, k]))}
          value={key || ""}
          onChange={choose}
        />
        <span className="legendA">
          {localize("当前")}
          {values[0].at(-1)}
        </span>
        {values[1].length > 0 && (
          <span className="legendB">
            {localize("对照")}
            {values[1].at(-1)}
          </span>
        )}
        <small>{localize("按记录顺序")}</small>
      </div>
      <svg viewBox="0 0 600 158" className="curve">
        {[min, (min + max) / 2, max]
          .filter((v, i, a) => a.indexOf(v) === i)
          .map((v) => (
            <g key={v}>
              <line x1={40} x2={579} y1={y(v)} y2={y(v)} stroke="var(--line)" />
              <text x={0} y={y(v) + 3}>
                {v.toFixed(3)}
              </text>
            </g>
          ))}
        {values.map((series, k) => (
          <g key={k} stroke={k ? "#d38b37" : "#1caa88"}>
            <polyline
              points={series
                .map(
                  (v, i) =>
                    x(i, Math.max(...values.map((v) => v.length))) + "," + y(v),
                )
                .join(" ")}
              strokeWidth={2.5}
              fill="none"
            />
            {series.length < 60 &&
              series.map((v, i) => (
                <circle
                  key={i}
                  r={3}
                  cx={x(i, Math.max(...values.map((v) => v.length)))}
                  cy={y(v)}
                  fill="var(--paper)"
                  strokeWidth={2}
                >
                  <title>
                    {i + 1} · {v}
                  </title>
                </circle>
              ))}
          </g>
        ))}
      </svg>
    </div>
  );
}
function Detail({ job: r, jobs, compare, select, refresh, versions }) {
  const [other] = useLoad(compare ? "run/" + compare : null),
    [files] = useLoad(
      r.host === "local" && !r.imported && !active(r)
        ? "run/" + r.id + "/artifacts"
        : null,
    ),
    { go, ui, save } = useDesk(),
    confirm = useConfirm();
  const key = "audit_" + r.id,
    v = versions?.find((x) => x.id === r.version),
    last = r.metrics?.at(-1) || {};
  const issues = [];
  if (other)
    for (const [name, a, b] of [
      ["数据集", r.dataset, other.dataset],
      ["数据划分", r.split, other.split],
      ["运行参数", r.spec?.args?.join(" "), other.spec?.args?.join(" ")],
    ])
      if (!a || !b) issues.push(name + "信息不全");
      else if (a !== b) issues.push(name + "不同");
  const { precision: p, recall: q, f1: f } = last;
  if (
    p + q > 0 &&
    Math.abs((2 * p * q) / (p + q) - f) > Math.max(0.001, 0.001 * Math.abs(f))
  )
    issues.push("F1 与 P、R 的调和平均不符，请检查宏平均等口径");
  return (
    <div className="detailsrun">
      <Panel
        title={r.name}
        actions={
          <>
            {active(r) && (
              <Action
                icon={Square}
                className="danger"
                onClick={async () => {
                  if (
                    await confirm(
                      "停止此任务",
                      "停止训练进程，不会关闭实例，未写入的结果可能丢失。",
                      "停止",
                    )
                  ) {
                    await api("run/" + r.id + "/stop", {});
                    refresh();
                  }
                }}
              >
                {localize("停止")}
              </Action>
            )}
            <a className="btn outline" href={"/api/run/" + r.id + "/bundle"}>
              <Download size={15} />
              {localize("导出记录")}
            </a>
          </>
        }
      >
        <div className="pad">
          <div className="row wrap">
            <span
              className={"chip " + (r.state === "failed" ? "col3" : "col1")}
            >
              {localize(states[r.state])}
            </span>
            <small>
              {r.id} · {r.host === "local" ? "本机" : "SSH"} ·{" "}
              {new Date(r.created * 1000).toLocaleString()}
            </small>
          </div>
          {r.offline && (
            <Note>远端已断开，展示上次获取的状态。请前往计算中心重连。</Note>
          )}
          {r.dataset && (
            <p>
              {r.dataset} · {r.split || "未记录划分"}
            </p>
          )}
          {r.note && <p>{r.note}</p>}
          {r.spec?.entry && (
            <p>
              <code>
                {r.spec.python} {r.spec.entry} {r.spec.args.join(" ")}
              </code>
            </p>
          )}
          {r.target && (
            <p>
              <code>{r.target}</code> 运行估价 {price(r)} · 不含排队和闲置
            </p>
          )}
          {v && (
            <p>
              <small>
                {v.name} · {v.hash.slice(0, 12)} {v.reason}
              </small>
            </p>
          )}
          <div className="row wrap">
            <h3>{localize("训练指标")}</h3>
            <span className="spacer" />
            <Select
              value={compare}
              onChange={select}
              items={{
                "": "选择对照实验",
                ...Object.fromEntries(
                  jobs
                    .filter((j) => j.id !== r.id)
                    .map((j) => [j.id, j.name + " · " + j.id.slice(0, 5)]),
                ),
              }}
            />
          </div>
          <Chart rows={r.metrics || []} other={other?.metrics} />
          {other && (
            <div className="scroll">
              <table>
                <thead>
                  <tr>
                    <th>{localize("末次记录")}</th>
                    <th>{localize("当前")}</th>
                    <th>{localize("对照")}</th>
                    <th>{localize("差值")}</th>
                  </tr>
                </thead>
                <tbody>
                  {Object.keys(last).map((k) => {
                    const a = other.metrics?.at(-1)?.[k];
                    return (
                      <tr key={k}>
                        <td>{k}</td>
                        <td>{last[k]}</td>
                        <td>{a ?? "—"}</td>
                        <td>{a != null ? (last[k] - a).toFixed(5) : "—"}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {issues.length > 0 && (
            <Note>{issues.join("。")}。请核实后再比较。</Note>
          )}
          <details className="evidence">
            <summary>{localize("实验严谨性核查")}</summary>
            <Overlap />
            <p>逐项人工核验，未勾选的项目仍需确认。</p>
            {[
              "训练与评估数据无不当重叠",
              "对比参数和数据划分一致",
              "指标定义及平均方法一致",
              "论文参数与代码一致",
              "消融实验仅修改目标变量",
              "种子、重复次数和标准差已记录",
              "原文证据已定位",
              "已查找类似工作",
            ].map((s, i) => (
              <label className="audit" key={s}>
                <input
                  type="checkbox"
                  checked={!!ui[key]?.[i]}
                  onChange={(e) =>
                    save(key, { ...ui[key], [i]: e.target.checked })
                  }
                />
                {s}
              </label>
            ))}
          </details>
        </div>
      </Panel>
      {!r.imported && (
        <Panel title={localize("日志与产物")}>
          <div className="pad">
            <pre className="logs">{r.log || "等待进程输出…"}</pre>
            {files?.map((n) => (
              <a
                className="btn"
                key={n}
                href={
                  "/api/run/" + r.id + "/artifact?name=" + encodeURIComponent(n)
                }
              >
                <Download size={15} />
                {n}
              </a>
            ))}
            {r.host !== "local" && (
              <Button icon={Server} onClick={() => go("servers")}>
                {localize("到计算中心下载远程文件")}
              </Button>
            )}
            {r.environment && (
              <details>
                <summary>{localize("运行环境")}</summary>
                <pre className="sourceview">
                  {r.environment.replaceAll("\\n", "\n")}
                </pre>
              </details>
            )}
          </div>
        </Panel>
      )}
    </div>
  );
}
export default function Runs() {
  const { pid, notify, go, t } = useDesk(),
    { items, item } = useVersions(),
    [hosts] = useHosts();
  const [jobs, list] = useState([]),
    [id, choose] = useState(""),
    [compare, select] = useState(""),
    [launch, show] = useState(false),
    [tick, inc] = useState(0),
    [job, set] = useState();
  const previous = useRef([]),
    refresh = () => inc((x) => x + 1);
  useEffect(() => {
    let live = true,
      timer;
    const read = async () => {
      try {
        const data = await api("runs/" + pid);
        if (!live) return;
        for (const j of data)
          if (
            !active(j) &&
            previous.current.some((o) => o.id === j.id && active(o))
          ) {
            notify(j.name + " · " + states[j.state]);
            if (window.Notification?.permission === "granted")
              new Notification("ResearchDesk", {
                body: j.name + " · " + states[j.state],
              });
          }
        previous.current = data;
        list(data);
        const k = id || data[0]?.id;
        if (k) {
          const detail = await api("run/" + k);
          if (live) set(detail);
        }
        if (live && data.some(active)) timer = setTimeout(read, 4000);
      } catch (e) {
        notify(e.message);
      }
    };
    read();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [pid, id, tick]);
  const pick = (id) => {
    choose(id);
    select("");
    set(null);
  };
  return (
    <div className="page scroll">
      <Header
        title={t("实验记录", "Experiments")}
        sub={localize("查看版本、训练日志和指标对照")}
      >
        <Button icon={RefreshCw} title={localize("刷新")} onClick={refresh} />
        <label className="btn outline">
          <Upload size={15} />
          {localize("导入日志")}
          <input
            hidden
            type="file"
            accept=".csv,.json,.jsonl,.log,.txt"
            onChange={async (e) => {
              try {
                if (!e.target.files[0]) return;
                const f = new FormData();
                f.append("file", e.target.files[0]);
                const v = await api("history/" + pid, f);
                pick(v.id);
                refresh();
              } catch (err) {
                notify(err.message);
              }
            }}
          />
        </label>
        <Button
          className="primary"
          icon={Plus}
          onClick={() => (item ? show(true) : go("design"))}
        >
          {localize(item ? "新建实验" : "创建模型")}
        </Button>
      </Header>
      {jobs.length ? (
        <div className="runlayout">
          <div>
            <div className="panel runlist">
              {jobs.map((r) => (
                <button
                  className={job?.id === r.id ? "picked" : ""}
                  key={r.id}
                  onClick={() => pick(r.id)}
                >
                  <div className="row">
                    {r.host === "local" ? (
                      <Monitor size={15} />
                    ) : (
                      <Server size={15} />
                    )}
                    <small>{localize(states[r.state])}</small>
                  </div>
                  <h3>{r.name}</h3>
                  <small>{new Date(r.created * 1000).toLocaleString()}</small>
                </button>
              ))}
            </div>
            {window.Notification?.permission === "default" && (
              <Button onClick={() => Notification.requestPermission()}>
                {localize("启用完成通知")}
              </Button>
            )}
          </div>
          {job && (
            <Detail
              key={job.id}
              job={job}
              compare={compare}
              select={select}
              jobs={jobs}
              versions={items}
              refresh={refresh}
            />
          )}
        </div>
      ) : (
        <Empty icon={FlaskConical} title={localize("还没有实验记录")}>
          <small>先建立一个模型版本，或导入 CSV、JSON、日志文件。</small>
        </Empty>
      )}
      {launch && (
        <Launch
          item={item}
          items={items}
          hosts={hosts}
          close={() => show(false)}
          done={(j) => {
            pick(j.id);
            refresh();
          }}
        />
      )}
    </div>
  );
}

function Overlap() {
  const [lists, set] = useState(["", "", ""]),
    names = ["训练集", "验证集", "测试集"];
  const groups = lists.map((s) => new Set(s.split(/[\s,，]+/).filter(Boolean)));
  const pairs = [
    [0, 1],
    [0, 2],
    [1, 2],
  ];
  return (
    <div className="pad">
      <h3>{localize("数据划分重叠检查")}</h3>
      <p>
        粘贴各划分的样本
        ID（空格、逗号或换行分隔）。仅在此页面做相等比较，不保存 ID。
      </p>
      <div className="row wrap">
        {names.map((n, i) => (
          <Field key={n} name={n + " · " + groups[i].size}>
            <textarea
              rows={2}
              value={lists[i]}
              onChange={(e) =>
                set(lists.map((s, k) => (i === k ? e.target.value : s)))
              }
            />
          </Field>
        ))}
      </div>
      {pairs.map(([i, j]) => {
        if (!groups[i].size || !groups[j].size) return null;
        const common = [...groups[i]].filter((x) => groups[j].has(x));
        return (
          <p key={i + "-" + j} className={common.length ? "error" : ""}>
            {names[i]} ∩ {names[j]}　{common.length} 个重复 ID{" "}
            {common.slice(0, 6).join(" ")}
          </p>
        );
      })}
    </div>
  );
}
