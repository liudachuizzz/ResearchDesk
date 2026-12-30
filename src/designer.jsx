import { tr as localize } from "./labels";
import React, { useState, useEffect, useRef, useCallback } from "react";
import {
  ReactFlow,
  Handle,
  Position,
  Controls,
  Background,
  MarkerType,
  applyNodeChanges,
  applyEdgeChanges,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import {
  Panel,
  Button,
  Action,
  Empty,
  Field,
  Select,
  Modal,
  Header,
  useLoad,
  useDesk,
  useConfirm,
  api,
  uid,
  Note,
  download,
} from "./base";
import {
  Plus,
  Network,
  FlaskConical,
  CodeXml,
  Sparkles,
  GitFork,
  Trash2,
  History,
  FolderOpen,
  ArrowRight,
  FileCode2,
  Play,
  RotateCcw,
  Download,
  ChevronRight,
  Boxes,
  Check,
} from "lucide-react";
const layers = [
  "Input",
  "Linear",
  "ReLU",
  "GELU",
  "SiLU",
  "LayerNorm",
  "Dropout",
  "Sigmoid",
  "Tanh",
  "Output",
  "Custom",
];
function Layer({ data, selected }) {
  return (
    <div className={"module " + (selected ? "selected" : "")}>
      <Handle type="target" position={Position.Left} />
      <small>{data.op}</small>
      <b>{data.label}</b>
      <span>{data.tensor || data.file || "待绑定"}</span>
      <Handle type="source" position={Position.Right} />
    </div>
  );
}
const nodeTypes = { layer: Layer };
const toFlow = (g) =>
  g.nodes.map((n) => ({
    id: n.id,
    data: n,
    type: "layer",
    position: { x: n.x || 0, y: n.y || 0 },
  }));
const toGraph = (nodes, edges) => ({
  nodes: nodes.map((n) => ({ ...n.data, x: n.position.x, y: n.position.y })),
  edges: edges.map(({ id, source, target }) => ({ id, source, target })),
});
export function useVersions() {
  const { pid, ui, save } = useDesk(),
    [items, set] = useLoad("versions/" + pid),
    key = "version_" + pid;
  const item = items?.find((v) => v.id === ui[key]) || items?.[0];
  return {
    items,
    item,
    change: (id) => save(key, id),
    add: (v) => {
      set((old) => [v, ...(old || [])]);
      save(key, v.id);
    },
  };
}
export default function Designer() {
  const { pid, ui, go, t } = useDesk(),
    { items, item, change, add } = useVersions(),
    [modal, set] = useState(false);
  const idea = (ui["ideas_" + pid] || []).find(
    (i) => i.id === ui["designidea_" + pid],
  );
  const demo = async () =>
    add(await api("snapshot", { project: pid, demo: true, idea: idea?.id }));
  return (
    <div className="column fill">
      <div className="toolbar row wrap">
        <h3>{t("模型设计", "Model design")}</h3>
        {item && (
          <Select
            items={Object.fromEntries(
              items.map((v) => [v.id, v.name + " · " + v.hash.slice(0, 6)]),
            )}
            value={item.id}
            onChange={change}
          />
        )}
        <Action icon={Boxes} onClick={demo}>
          {localize("新建示例")}
        </Action>
        <Button icon={FolderOpen} onClick={() => set(true)}>
          {localize("导入工程")}
        </Button>
        <div className="spacer" />
        <Button
          disabled={!item}
          className="primary"
          icon={FlaskConical}
          onClick={() => go("runs")}
        >
          {localize("实验记录")}
        </Button>
      </div>
      {idea && (
        <div className="toolbar">
          {localize("关联想法 ·")}
          {idea.title}
        </div>
      )}
      {item ? (
        <Workspace
          key={item.id}
          v={item}
          add={add}
          idea={idea}
          items={items}
          change={change}
        />
      ) : (
        <Empty icon={Network} title={localize("从一个模型开始")}>
          <small>
            PairLab 是基于合成数据的 PyTorch
            句对分类示例。可先体验改图、审查代码和实验对比。
          </small>
          <Action icon={Plus} className="primary" onClick={demo}>
            {localize("创建 PairLab")}
          </Action>
        </Empty>
      )}
      {modal && (
        <ProjectImport close={() => set(false)} add={add} idea={idea} />
      )}
    </div>
  );
}
function ProjectImport({ close, add, idea }) {
  const { pid } = useDesk(),
    [path, type] = useState(""),
    [manifest, show] = useState(),
    [entry, choose] = useState(""),
    [modelFile, model] = useState(""),
    [files, set] = useState([]);
  const inspect = async () => {
    const data = await api("inspect", { path });
    show(data);
    const names = Object.keys(data);
    model(names.find((n) => /(^|\/)model\.py$/.test(n)) || "");
    choose(
      names.find((n) => /(^|\/)(train|main)\.py$/.test(n)) ||
        names.find((n) => n.endsWith(".py")) ||
        "",
    );
    set(
      names.filter(
        (n) => /\.(py|sh|toml|yaml|yml)$/.test(n) || n === "requirements.txt",
      ),
    );
  };
  return (
    <Modal title={localize("导入本地工程副本")} close={close} wide>
      <Field
        name={localize("工程目录")}
        hint="仅复制勾选文件，排除隐藏文件、依赖目录与常见敏感文件。导入不执行代码。"
      >
        <div className="row">
          <input
            placeholder={localize("输入工程文件夹绝对路径")}
            value={path}
            onChange={(e) => {
              type(e.target.value);
              show(null);
            }}
          />
          <Action className="outline" onClick={inspect}>
            {localize("扫描目录")}
          </Action>
        </div>
      </Field>
      {manifest && (
        <>
          <Field name={localize("Python 训练入口")}>
            <Select
              value={entry}
              onChange={choose}
              items={Object.fromEntries(
                Object.keys(manifest)
                  .filter((n) => n.endsWith(".py"))
                  .map((n) => [n, n]),
              )}
            />
          </Field>
          <Field
            name={localize("模型定义文件")}
            hint="识别 __init__ 里的模块与 forward 中直接调用的连线。控制流和动态拼接请人工确认。"
          >
            <Select
              value={modelFile}
              onChange={model}
              items={{
                "": "使用训练入口",
                ...Object.fromEntries(
                  files.filter((n) => n.endsWith(".py")).map((n) => [n, n]),
                ),
              }}
            />
          </Field>
          <small>
            将以下 {files.length}{" "}
            个文件复制进本机快照。日志和结果可选，单文件上限 8 MiB。
          </small>
          <div className="filelist scroll">
            {Object.entries(manifest).map(([n, s]) => (
              <label key={n}>
                <input
                  type="checkbox"
                  checked={files.includes(n)}
                  onChange={(e) =>
                    set(
                      e.target.checked
                        ? [...files, n]
                        : files.filter((f) => f !== n),
                    )
                  }
                />
                {n}
                <small>{(s / 1024).toFixed(1)} KB</small>
              </label>
            ))}
          </div>
          <Action
            disabled={!entry || !files.includes(entry)}
            className="primary"
            onClick={async () => {
              add(
                await api("snapshot", {
                  path,
                  project: pid,
                  name: "",
                  entry,
                  modelFile,
                  files,
                  idea: idea?.id,
                }),
              );
              close();
            }}
          >
            {localize("建立本地快照")}
          </Action>
        </>
      )}
    </Modal>
  );
}
function Workspace({ v, add, items, change, idea }) {
  const { save, ui, notify, provider, route, papers, pid } = useDesk(),
    confirm = useConfirm(),
    key = "model_" + v.id,
    start = ui[key] || v.graph;
  const [nodes, setNodes] = useState(() => toFlow(start)),
    [edges, setEdges] = useState(start.edges),
    [active, set] = useState(start.nodes[0]?.id),
    [dialog, show] = useState(""),
    [src, code] = useState(""),
    [file, bind] = useState(v.entry),
    [intent, request] = useState(idea?.title || ""),
    [files, scope] = useState([
      ...new Set([
        v.entry,
        ...start.nodes.map((n) => n.file).filter((n) => n?.endsWith(".py")),
      ]),
    ]),
    [questions, ask] = useState([]),
    [answers, answer] = useState([]),
    [preview, display] = useState(),
    [name, rename] = useState(v.name + " · v" + (items.length + 1)),
    [line, edge] = useState("");
  const graph = toGraph(nodes, edges),
    picked = graph.nodes.find((n) => n.id === active),
    parent = items.find((i) => i.id === v.parent);
  const canvas = useRef();
  const update = (ns, es = edges) => {
    setNodes(ns);
    setEdges(es);
    save(key, toGraph(ns, es));
  };
  const attr = (k, val) =>
    update(
      nodes.map((n) =>
        n.id !== active ? n : { ...n, data: { ...n.data, [k]: val } },
      ),
    );
  const insert = (onEdge = null) => {
    const id = uid(),
      a =
        nodes.find((n) => n.id === (onEdge?.source || active)) || nodes.at(-1);
    const b = nodes.find((n) => n.id === onEdge?.target);
    const x = b ? (a.position.x + b.position.x) / 2 : a?.position.x || 0;
    const y = (a?.position.y || 0) + 145;
    const n = {
      id,
      type: "layer",
      data: { id, label: "新模块", op: "Dropout", param: "0.1", file: v.entry },
      position: { x, y },
    };
    const es = !onEdge
      ? edges
      : [
          ...edges.filter((e) => e !== onEdge),
          { id: uid(), source: onEdge.source, target: id },
          { id: uid(), source: id, target: onEdge.target },
        ];
    update([...nodes, n], es);
    set(id);
    edge("");
    setTimeout(() => canvas.current?.fitView({ padding: 0.2 }), 80);
  };
  const view = async (f) => {
    bind(f);
    const data = await api("source/" + v.id + "?name=" + encodeURIComponent(f));
    code(data.text);
    show("source");
  };
  const body = {
    base: v.id,
    graph,
    files,
    request: intent,
    provider: route,
    answers: questions.map((q, i) => ({
      question: q,
      answer: answers[i] || "采用推荐值",
    })),
  };
  const send = async () =>
    await confirm(
      "发送至 " + provider,
      "将发送原始与修改后的节点信息、修改要求、回答和以下文件的完整源码。请确认其中不含凭据或私密信息。\n\n" +
        files.join("\n") +
        "\n\n" +
        intent,
      "确认发送",
    );
  const generate = async (local = false) => {
    if (!local && !(await send())) return;
    const r = await api("proposal", { ...body, consent: true, local });
    display(r);
    show("diff");
  };
  const demo = v.graph.nodes.some((n) => n.id === "pairs");
  return (
    <div className="graphwrap grow">
      <div className="diagram">
        <div className="floattools row wrap">
          <Button icon={Plus} onClick={() => insert()}>
            {localize("添加模块")}
          </Button>
          <Action
            icon={History}
            onClick={async () => {
              if (await confirm("还原本版结构", "放弃当前图上的未生成改动。"))
                update(toFlow(v.graph), v.graph.edges);
            }}
          >
            {localize("还原")}
          </Action>
          <Action icon={CodeXml} onClick={() => view(v.entry)}>
            {localize("源码")}
          </Action>
          <Button
            className="primary"
            icon={Sparkles}
            onClick={() => {
              ask([]);
              answer([]);
              show("ask");
            }}
          >
            {localize("生成修改")}
          </Button>
        </div>
        <ReactFlow
          nodeTypes={nodeTypes}
          nodes={nodes}
          edges={edges}
          onInit={(instance) => (canvas.current = instance)}
          onNodesChange={(changes) =>
            setNodes((prev) => applyNodeChanges(changes, prev))
          }
          onEdgesChange={(changes) =>
            setEdges((prev) => applyEdgeChanges(changes, prev))
          }
          onNodeClick={(_, n) => {
            set(n.id);
            edge("");
          }}
          onEdgeClick={(_, e) => edge(e.id)}
          onNodeDragStop={(_, n) =>
            update(
              nodes.map((a) =>
                a.id === n.id ? { ...a, position: n.position } : a,
              ),
            )
          }
          onConnect={({ source, target }) => {
            if (
              source !== target &&
              !edges.some((e) => e.source === source && e.target === target)
            )
              update(nodes, [...edges, { id: uid(), source, target }]);
          }}
          deleteKeyCode={null}
          fitView
          fitViewOptions={{ padding: 0.18 }}
          minZoom={0.15}
          colorMode={ui.theme || "light"}
          defaultEdgeOptions={{
            markerEnd: { type: MarkerType.ArrowClosed },
            style: { strokeWidth: 2, stroke: "#39977e" },
          }}
        >
          <Controls showInteractive={false} />
          <Background gap={20} size={1} />
        </ReactFlow>
        <div className="hint">
          {demo ? localize("合成数据示例") : localize("请核对静态解析的数据流")}
          {" · "}
          {localize("拖动端点连线，点击连线插入模块")}
        </div>
      </div>
      <aside className="properties scroll">
        {line ? (
          <>
            <h3>{localize("编辑连线")}</h3>
            <Button
              icon={Plus}
              onClick={() => insert(edges.find((e) => e.id === line))}
            >
              {localize("在此处插入模块")}
            </Button>
            <Button
              icon={Trash2}
              onClick={() => {
                update(
                  nodes,
                  edges.filter((e) => e.id !== line),
                );
                edge("");
              }}
            >
              {localize("删除连线")}
            </Button>
          </>
        ) : picked ? (
          <>
            <small>{localize("模块属性")}</small>
            {Object.entries({
              label: "节点名称",
              op: "操作 / 类型",
              param: "参数或构造表达式",
              tensor: "输入输出形状",
              formula: "数学表达式",
              file: "对应源文件",
              line: "代码行",
              citation: "论文出处与页码",
              text: "修改意图与约束",
            }).map(([k, title]) => (
              <Field key={k} name={title}>
                {k === "op" ? (
                  <Select
                    items={Object.fromEntries(
                      [...layers, picked.op].map((q) => [q, q]),
                    )}
                    value={picked.op}
                    onChange={(v) => attr(k, v)}
                  />
                ) : k === "file" ? (
                  <Select
                    value={picked.file || v.entry}
                    items={Object.fromEntries(
                      Object.keys(v.files)
                        .filter((n) => n.endsWith(".py"))
                        .map((n) => [n, n]),
                    )}
                    onChange={(v) => attr(k, v)}
                  />
                ) : k === "text" ? (
                  <textarea
                    rows={2}
                    value={picked[k] || ""}
                    onChange={(e) => attr(k, e.target.value)}
                  />
                ) : (
                  <input
                    value={picked[k] || ""}
                    onChange={(e) => attr(k, e.target.value)}
                  />
                )}
              </Field>
            ))}
            <div className="row">
              <Action
                icon={FileCode2}
                className="outline"
                onClick={() => view(picked.file || v.entry)}
              >
                {localize("查看代码")}
              </Action>
              <Button
                title={localize("删除节点")}
                icon={Trash2}
                onClick={() => {
                  update(
                    nodes.filter((n) => n.id !== active),
                    edges.filter(
                      (e) => e.source !== active && e.target !== active,
                    ),
                  );
                  set(null);
                }}
              />
            </div>
          </>
        ) : (
          <Empty title={localize("选择一个模块")} />
        )}
        <p>
          <small>
            {localize("版本指纹")}
            {v.hash.slice(0, 12)}
          </small>
        </p>
        {parent && (
          <Button icon={RotateCcw} onClick={() => change(parent.id)}>
            {localize("切回上一个版本")}
          </Button>
        )}
      </aside>
      {dialog === "source" && (
        <Modal title={localize("查看版本源码")} wide close={() => show("")}>
          <div className="row">
            <Select
              value={file}
              onChange={view}
              items={Object.fromEntries(
                Object.keys(v.files).map((n) => [n, n]),
              )}
            />
            <Button icon={Download} onClick={() => download(file, src)}>
              {localize("下载")}
            </Button>
          </div>
          <pre className="sourceview">
            {src.split("\n").map((s, i) => (
              <div
                key={i}
                className={
                  picked?.file === file && +picked?.line === i + 1 ? "plus" : ""
                }
              >
                {String(i + 1).padStart(4)}　{s}
              </div>
            ))}
          </pre>
        </Modal>
      )}
      {dialog === "ask" && (
        <Modal
          title={localize("根据结构图修改代码")}
          wide
          close={() => show("")}
        >
          <Field name={localize("修改要求")}>
            <textarea
              rows="3"
              value={intent}
              onChange={(e) => {
                request(e.target.value);
                ask([]);
              }}
              placeholder="例如 仅替换激活函数，其余设置保持一致"
            />
          </Field>
          <small>{localize("允许发送和修改的源码")}</small>
          <div className="filelist scroll">
            {Object.keys(v.files)
              .filter((n) => n.endsWith(".py"))
              .map((f) => (
                <label key={f}>
                  <input
                    type="checkbox"
                    checked={files.includes(f)}
                    onChange={(e) => {
                      scope(
                        e.target.checked
                          ? [...files, f]
                          : files.filter((n) => n !== f),
                      );
                      ask([]);
                    }}
                  />
                  {f}
                </label>
              ))}
          </div>
          {questions.map((q, i) => (
            <Field name={q} key={i}>
              <input
                value={answers[i] || ""}
                placeholder={localize("采用推荐值")}
                onChange={(e) => {
                  const a = answers.slice();
                  a[i] = e.target.value;
                  answer(a);
                }}
              />
            </Field>
          ))}
          <div className="row end wrap">
            {demo && (
              <Action className="outline" onClick={() => generate(true)}>
                {localize("本地编译单链")}
              </Action>
            )}
            {questions.length === 0 ? (
              <Action
                className="primary"
                disabled={!files.length}
                icon={Sparkles}
                onClick={async () => {
                  if (await send()) {
                    const r = await api("questions", {
                      ...body,
                      consent: true,
                    });
                    ask(
                      r.questions.length
                        ? r.questions
                        : ["补充实验约束或确认按图实现"],
                    );
                  }
                }}
              >
                {localize("请 AI 先提问")}
              </Action>
            ) : (
              <Action
                className="primary"
                icon={CodeXml}
                onClick={() => generate(false)}
              >
                {localize("生成代码差异")}
              </Action>
            )}
          </div>
        </Modal>
      )}
      {dialog === "diff" && (
        <Modal title={localize("审阅代码差异")} wide close={() => show("")}>
          <p>{preview.summary}</p>
          <Note>
            已通过语法解析。运行前还需检查行为、依赖和张量形状。后续执行使用当前系统用户的权限。
          </Note>
          <pre className="sourceview">
            {preview.diff
              ? preview.diff.split("\n").map((s, i) => (
                  <div
                    key={i}
                    className={
                      s.startsWith("+")
                        ? "plus"
                        : s.startsWith("-")
                          ? "minus"
                          : ""
                    }
                  >
                    {s}
                  </div>
                ))
              : "没有文件改动"}
          </pre>
          <Field name={localize("新版本名称")}>
            <input value={name} onChange={(e) => rename(e.target.value)} />
          </Field>
          <Action
            className="primary"
            icon={Check}
            disabled={!preview.diff || !name.trim()}
            onClick={async () => {
              const next = await api("version", {
                base: v.id,
                ...preview,
                reason: intent || preview.summary,
                name,
                confirmed: true,
                idea: idea?.id,
              });
              add(next);
              show("");
              notify("已保存独立版本，尚未执行");
            }}
          >
            {localize("确认保存新版本")}
          </Action>
        </Modal>
      )}
    </div>
  );
}
