"""Immutable source snapshots, visual graphs, reviewed patches and isolated versions."""

import ast
import difflib
import hashlib
import json
import os
import re
import shutil
from pathlib import Path

from fastapi import APIRouter

from .assistant import PREFIX, as_json, model
from .store import PROJECTS, ROOT, get, inside, put, records, require, safe_id, uid

router = APIRouter(prefix="/api")
EXT = {
    ".py",
    ".sh",
    ".ps1",
    ".txt",
    ".toml",
    ".yaml",
    ".yml",
    ".md",
    ".cfg",
    ".ini",
    ".json",
    ".csv",
    ".log",
    ".jsonl",
}
SKIP = {
    "venv",
    "node_modules",
    "site-packages",
    "__pycache__",
    "dist",
    "build",
    "wandb",
    "secrets",
}
DEMO_GRAPH = {
    "nodes": [
        {
            "id": k,
            "label": label,
            "op": op,
            "param": param,
            "file": "train.py",
            "tensor": shape,
            "x": x,
            "y": y,
        }
        for k, label, op, param, shape, x, y in [
            ("pairs", "句对特征", "Input", "", "B × 8", 30, 170),
            ("proj", "特征投影", "Linear", "16", "B × 16", 252, 170),
            ("act", "激活函数", "ReLU", "", "B × 16", 474, 170),
            ("head", "二分类", "Output", "2", "B × 2", 696, 170),
        ]
    ],
    "edges": [
        {"id": a + b, "source": a, "target": b}
        for a, b in (("pairs", "proj"), ("proj", "act"), ("act", "head"))
    ],
}


def allowed(file):
    return (
        file.suffix.lower() in EXT
        and not any(i.startswith(".") or i.lower() in SKIP for i in file.parts)
        and not re.search(
            r"password|secret|private.key|credentials?|token[s]?\.|\.env|auth\.json",
            file.name,
            re.I,
        )
    )


def inventory(src):
    require(
        src.is_dir() and src.resolve() != Path(src.anchor), "请选择明确的项目子目录"
    )
    manifest = {}
    for parent, dirs, files in os.walk(src):
        root = Path(parent)
        dirs[:] = [
            d
            for d in dirs
            if not d.startswith(".")
            and d.lower() not in SKIP
            and not (root / d).is_symlink()
            and not getattr(root / d, "is_junction", lambda: False)()
        ]
        for file in sorted(files):
            path = root / file
            rel = path.relative_to(src)
            if (
                not allowed(rel)
                or path.is_symlink()
                or not path.resolve().is_relative_to(src)
            ):
                continue
            size = path.stat().st_size
            if size <= 8 * 1024**2:
                manifest[rel.as_posix()] = size
            require(len(manifest) < 5000, "文件太多，请指定源码子目录")
    return manifest


def location(raw):
    require(
        raw
        and str(raw).strip()
        and Path(raw).is_absolute()
        and not raw.startswith(("\\\\", "//")),
        "请输入本地绝对目录",
    )
    return Path(raw).resolve()


def version(key):
    value = get("version:" + safe_id(key))
    require(value, "版本不存在", 404)
    return value


def directory(key):
    version(key)
    return PROJECTS / key


def read(key, name):
    path = inside(directory(key), name)
    require(
        path.is_file() and path.stat().st_size < 2 * 1024**2, "文件不可用或超过 2 MiB"
    )
    return path.read_text("utf-8-sig", errors="replace")


def fingerprint(folder, files):
    digest = hashlib.sha256()
    for name in sorted(files):
        path = inside(folder, name)
        require(
            path == folder.resolve() / name
            and path.is_file()
            and path.stat().st_size == files[name],
            "源文件已变化，请重新导入并审阅",
            409,
        )
        digest.update(name.encode())
        digest.update(hashlib.sha256(path.read_bytes()).digest())
    return digest.hexdigest()


def verify(v, folder=None):
    folder = folder or directory(v["id"])
    require(
        fingerprint(folder, v["files"]) == v["hash"],
        "版本文件与审阅时不一致，请重新导入并审阅",
        409,
    )


def copy_snapshot(v, target):
    """Only copy files present in the original reviewed manifest."""
    source = directory(v["id"])
    verify(v, source)
    for name in v["files"]:
        dst = inside(target, name)
        dst.parent.mkdir(exist_ok=True, parents=True)
        shutil.copyfile(inside(source, name), dst)
    verify(v, target)


def write_version(name, topic, folder, entry, graph, parent=None, reason="", idea=None):
    files = inventory(folder)
    require(entry in files and entry.endswith(".py"), "请选择 Python 入口")
    row = {
        "id": folder.name,
        "project": safe_id(topic),
        "name": name,
        "files": files,
        "entry": entry,
        "graph": graph,
        "parent": parent,
        "reason": reason,
        "idea": idea,
        "hash": fingerprint(folder, files),
    }
    return put("version:" + folder.name, row)


def infer(key, entry):
    """Map declared modules and direct calls in straight-line forward statements without importing code."""
    text = inside(PROJECTS / key, entry).read_text("utf-8-sig", errors="replace")
    nodes = []
    edges = []
    try:
        tree = ast.parse(text)
    except SyntaxError:
        tree = ast.Module(body=[], type_ignores=[])
    for cls in (x for x in tree.body if isinstance(x, ast.ClassDef)):
        funcs = {m.name: m for m in cls.body if isinstance(m, ast.FunctionDef)}
        if "__init__" not in funcs:
            continue
        mapping = {}
        for stmt in funcs["__init__"].body:
            if not isinstance(stmt, ast.Assign) or not isinstance(stmt.value, ast.Call):
                continue
            name = ast.unparse(stmt.targets[0])
            if not name.startswith("self.") or len(nodes) >= 48:
                continue
            ident = uid()
            nodes.append(
                {
                    "id": ident,
                    "file": entry,
                    "label": name,
                    "op": ast.unparse(stmt.value.func),
                    "line": stmt.lineno,
                    "param": ast.unparse(stmt.value)[:240],
                    "text": cls.name + " · 静态解析，连接待确认",
                }
            )
            mapping[name] = ident
        if "forward" not in funcs:
            continue
        flow = {}

        def visit(expr):
            if isinstance(expr, ast.Name):
                return flow.get(expr.id, set())
            if isinstance(expr, ast.Call):
                called = ast.unparse(expr.func)
                args = [*expr.args, *[kw.value for kw in expr.keywords]]
                prev = set().union(*(visit(arg) for arg in args))
                if called in mapping:
                    ident = mapping[called]
                    for parent in sorted(prev):
                        if parent != ident and not any(
                            e["source"] == parent and e["target"] == ident
                            for e in edges
                        ):
                            edges.append(
                                {"id": uid(), "source": parent, "target": ident}
                            )
                    return {ident}
                return prev
            return set().union(*(visit(arg) for arg in ast.iter_child_nodes(expr)))

        for statement in funcs["forward"].body:
            if isinstance(statement, ast.Assign):
                inputs = visit(statement.value)
                for target in statement.targets:
                    if isinstance(target, ast.Name):
                        flow[target.id] = inputs
            elif isinstance(statement, ast.Return) and statement.value:
                visit(statement.value)
            else:
                flow.clear()
    if not nodes:
        nodes = [
            {
                "id": uid(),
                "label": entry,
                "file": entry,
                "op": "Custom",
                "text": "手动绑定实际代码位置",
            }
        ]
    for i, n in enumerate(nodes):
        n.update(x=40 + (i % 3) * 245, y=40 + (i // 3) * 160)
    return {"nodes": nodes, "edges": edges}


@router.get("/versions/{topic}")
def versions(topic: str):
    return [v for v in records("version:").values() if v["project"] == topic]


@router.post("/inspect")
def inspect(body: dict):
    return inventory(location(body["path"]))


@router.post("/snapshot")
def snapshot(body: dict):
    folder = PROJECTS / uid()
    if body.get("demo"):
        folder.mkdir()
        shutil.copyfile(ROOT / "server/example.py", folder / "train.py")
        return write_version(
            "PairLab · 基线",
            body["project"],
            folder,
            "train.py",
            DEMO_GRAPH,
            idea=body.get("idea"),
        )
    src = location(body["path"])
    manifest = inventory(src)
    names = body["files"]
    require(
        all(n in manifest for n in names)
        and sum(manifest[n] for n in names) <= 256 * 1024**2,
        "文件已变化或超过 256 MiB",
    )
    require(body["entry"] in names, "未勾选训练入口")
    model_file = body.get("modelFile") or body["entry"]
    require(model_file in names and model_file.endswith(".py"), "请选择模型源文件")
    folder.mkdir()
    for n in names:
        dst = inside(folder, n)
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(inside(src, n), dst)
    return write_version(
        body["name"] or src.name,
        body["project"],
        folder,
        body["entry"],
        infer(folder.name, model_file),
        idea=body.get("idea"),
    )


@router.get("/source/{key}")
def source(key: str, name: str):
    return {"text": read(key, name)}


def compile_graph(graph, original):
    """Compile a sequential, dimension-checked PairLab network."""
    nodes = graph["nodes"]
    edges = graph["edges"]
    require(
        2 <= len(nodes) <= 30 and len(edges) == len(nodes) - 1,
        "本地编译要求单链，分支结构请使用 Codex",
    )
    start = [n for n in nodes if n.get("op") == "Input"]
    require(len(start) == 1, "必须有一个 Input 节点")
    cur = start[0]
    visited = set()
    dim = 8
    lines = []
    while True:
        require(cur["id"] not in visited, "存在循环连接")
        visited.add(cur["id"])
        outs = [e["target"] for e in edges if e["source"] == cur["id"]]
        if not outs:
            break
        require(
            len(outs) == 1 and cur["op"] != "Output",
            "Output 应在最后，分支请使用 Codex",
        )
        cur = next((n for n in nodes if n["id"] == outs[0]), None)
        require(cur, "连线目标无效")
        op = cur["op"]
        if op in {"Linear", "Output"}:
            width = 2 if op == "Output" else int(cur["param"])
            require(1 <= width <= 4096, "隐藏层宽度应为 1–4096")
            lines.append(f"nn.Linear({dim}, {width})")
            dim = width
        elif op in {"ReLU", "GELU", "Tanh", "SiLU", "Sigmoid"}:
            lines.append(f"nn.{op}()")
        elif op == "LayerNorm":
            lines.append(f"nn.LayerNorm({dim})")
        elif op == "Dropout":
            rate = float(cur.get("param") or 0.1)
            require(0 <= rate < 1, "Dropout 应在 [0,1) 内")
            lines.append(f"nn.Dropout(p={rate})")
        else:
            require(False, "自定义层需要 Codex 生成")
        cur["tensor"] = f"B × {dim}"
    require(
        cur["op"] == "Output" and len(visited) == len(nodes),
        "必须形成从 Input 到 Output 的完整链路",
    )
    require(
        "# BEGIN MODEL" in original and "# END MODEL" in original,
        "仅内置 PairLab 支持本地编译",
    )
    model_text = "\nclass PairClassifier(nn.Module):\n    def __init__(self):\n        super().__init__()\n"
    model_text += (
        "        self.net = nn.Sequential(\n            "
        + ",\n            ".join(lines)
        + "\n        )\n\n"
    )
    model_text += "    def forward(self, pairs):\n        return self.net(pairs)\n"
    return (
        original.split("# BEGIN MODEL")[0]
        + "# BEGIN MODEL"
        + model_text
        + "# END MODEL"
        + original.split("# END MODEL")[-1]
    )


def prompt_input(body):
    v = version(body["base"])
    require(body.get("consent") is True, "未确认模型授权")
    verify(v)
    require(
        body.get("files")
        and all(n in v["files"] and n.endswith(".py") for n in body["files"]),
        "仅发送勾选的 Python 源码",
    )
    files = {n: read(v["id"], n) for n in body["files"]}
    return json.dumps(
        {
            "files": files,
            "original_graph": v["graph"],
            "target_graph": body["graph"],
            "request": body.get("request", ""),
            "answers": body.get("answers", []),
        },
        ensure_ascii=False,
    )


@router.post("/questions")
def questions(body: dict):
    data = prompt_input(body)
    result = as_json(
        model(
            PREFIX
            + "分析原实现、模型图变化及用户意图，提出最多三个对实现有实际影响的具体问题，包括合理默认值。只返回 JSON 字符串数组，不写代码。\n"
            + data,
            body.get("provider"),
        )
    )
    require(
        isinstance(result, list) and all(isinstance(x, str) for x in result),
        "问题格式错误",
    )
    return {"questions": result[:3]}


def preview(base, files):
    diffs = []
    verify(version(base))
    require(isinstance(files, dict) and len(files) <= 15, "文件列表无效")
    for name, content in files.items():
        require(
            name.endswith(".py")
            and name in version(base)["files"]
            and isinstance(content, str),
            "仅可修改版本中已有的 Python 文件",
        )
        old = read(base, name)
        require(len(content) < 500000, "代码过长")
        try:
            compile(content, name, "exec")
        except SyntaxError as e:
            require(False, f"{name} L{e.lineno} 语法检查未通过：{e.msg}")
        diffs.extend(
            difflib.unified_diff(
                old.splitlines(),
                content.splitlines(),
                fromfile="a/" + name,
                tofile="b/" + name,
                lineterm="",
            )
        )
    return "\n".join(diffs)


@router.post("/proposal")
def proposal(body: dict):
    v = version(body["base"])
    if body.get("local"):
        files = {v["entry"]: compile_graph(body["graph"], read(v["id"], v["entry"]))}
        summary = "按连接顺序生成 PyTorch 模块，已检查各层宽度。"
    else:
        data = prompt_input(body)
        result = as_json(
            model(
                PREFIX
                + "在用户勾选的 Python 文件内实现图中修改。保持原始训练入口、数据划分及指标，不引入额外下载或命令执行。"
                '只返回 JSON 对象 {"summary":"具体修改与尚未验证的假设","files":{"原相对路径":"修改后的完整源码"}}，不得省略文件中未改的行。'
                "只返回改动过的文件。不能确定时 files 留空并在 summary 解释。\n" + data,
                body.get("provider"),
            )
        )
        files = result["files"]
        require(all(name in body["files"] for name in files), "模型改动了未授权文件")
        summary = str(result["summary"])
    return {
        "files": files,
        "summary": summary,
        "diff": preview(v["id"], files),
        "graph": body["graph"],
    }


@router.post("/version")
def create_version(body: dict):
    v = version(body["base"])
    require(body.get("confirmed") is True, "请先审阅改动")
    diff = preview(v["id"], body["files"])
    require(diff == body["diff"], "差异已变化，请重新预览")
    folder = PROJECTS / uid()
    copy_snapshot(v, folder)
    for name, text in body["files"].items():
        inside(folder, name).write_text(text, encoding="utf-8")
    return write_version(
        body["name"],
        v["project"],
        folder,
        v["entry"],
        body["graph"],
        v["id"],
        body.get("reason", ""),
        body.get("idea"),
    )
