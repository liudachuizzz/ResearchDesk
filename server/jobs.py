"""Submission and recovery of supervised, per-run experiment directories."""

import csv
import io
import json
import math
import os
import re
import shlex
import shutil
import subprocess
import threading
import time
import zipfile
from pathlib import Path

from fastapi import APIRouter, File, UploadFile
from fastapi.responses import FileResponse, Response

from .projects import copy_snapshot, directory, verify, version
from .remote import at, channel, checked, remote, shell
from .store import ROOT, RUNS, get, inside, put, records, require, safe_id, uid

router = APIRouter(prefix="/api")
LIMIT = 160000


def parse_rows(raw):
    try:
        data = json.loads(raw)
        if isinstance(data, dict):
            data = data.get("metrics", [data])
    except ValueError:
        data = []
        for line in raw.splitlines():
            try:
                data.append(json.loads(line))
            except ValueError:
                pairs = re.findall(
                    r"(?i)\b(epoch|step|train_loss|val_loss|accuracy|loss|precision|recall|f1)\s*[=:]\s*([-+.0-9eE]+)",
                    line,
                )
                if pairs:
                    data.append(dict(pairs))
        if not data:
            data = list(csv.DictReader(io.StringIO(raw)))
    rows = []
    for entry in data if isinstance(data, list) else []:
        if not isinstance(entry, dict):
            continue
        row = {}
        for k, v in entry.items():
            try:
                if k and math.isfinite(float(v)):
                    row[str(k).lower()] = float(v)
            except (TypeError, ValueError):
                pass
        if row and not ("seed" in row and "parameters" in row):
            rows.append(row)
    return rows[-2000:]


def upload_run(client, cfg, folder):
    target = at(cfg["root"], "runs/" + folder.name)
    with channel(client) as s:
        s.mkdir(checked(s, cfg, "runs/" + folder.name), 0o700)
        for p in sorted(folder.rglob("*")):
            name = at(target, p.relative_to(folder).as_posix())
            if p.is_dir():
                s.mkdir(name, 0o700)
            else:
                s.put(str(p), name)
    command = (
        "cd "
        + shlex.quote(target)
        + " && command -v python3 >/dev/null && (nohup python3 worker.py </dev/null >worker.log 2>&1 & echo $!)"
    )
    pid = shell(client, command).strip()
    require(pid.isdigit(), "未确认远程进程，请在实例目录检查 worker.log")
    return target


def serialize(v, body):
    args = shlex.split(body.get("args", ""), posix=True)
    require(
        len(args) < 250 and all(len(a) < 4096 and "\0" not in a for a in args),
        "参数无效",
    )
    require(
        not re.search(r"(?i)(api[_-]?key|password|token|secret)", body.get("args", "")),
        "不要把密钥写入训练参数",
    )
    seconds = int(body.get("seconds", 3600))
    require(5 <= seconds <= 7 * 86400, "训练时限应为 5 秒至 7 天")
    remote_job = body.get("host", "local") != "local"
    python = body.get("python") or (
        "python3" if remote_job else get("ui:python") or "python"
    )
    if remote_job:
        require(
            re.fullmatch(r"(/[\w./-]+/)?python[0-9.]*", python) and ".." not in python,
            "请指定服务器 Python 解释器",
        )
    else:
        python = shutil.which(python)
        require(
            python and re.fullmatch(r"python[0-9.]*(\.exe)?", Path(python).name, re.I),
            "请在偏好设置中指定 Python 解释器",
        )
    shutdown = body.get("shutdown") is True
    require(
        not shutdown or (remote_job and body.get("confirmShutdown") == "SHUTDOWN"),
        "未确认远程关机",
    )
    return {
        "entry": v["entry"],
        "args": args,
        "python": python,
        "seconds": seconds,
        "shutdown": shutdown,
    }


@router.post("/run")
def submit(body: dict):
    require(body.get("confirmed") is True, "请先审阅命令与传输清单")
    v = version(body["version"])
    spec = serialize(v, body)
    host = body.get("host", "local")
    if host != "local":
        client, cfg = remote(host)
        require(
            set(body.get("transfer", [])) == set(v["files"]), "待上传文件清单有变化"
        )
    key = uid()
    folder = RUNS / key
    folder.mkdir()
    # Only the reviewed manifest can leave the machine.
    copy_snapshot(v, folder / "src")
    shutil.copyfile(ROOT / "server/worker.py", folder / "worker.py")
    (folder / "spec.json").write_text(json.dumps(spec), encoding="utf-8")
    meta = {
        "id": key,
        "name": body.get("name") or v["name"],
        "host": host,
        "project": v["project"],
        "version": v["id"],
        "hash": v["hash"],
        "created": time.time(),
        "state": "queued",
        "spec": spec,
        "rate": 0,
        "dataset": body.get("dataset", ""),
        "split": body.get("split", ""),
        "note": body.get("note", ""),
    }
    if host == "local":
        with (folder / "worker.log").open("wb") as log:
            import sys

            process = subprocess.Popen(
                [sys.executable, str(folder / "worker.py")],
                cwd=folder,
                stdin=subprocess.DEVNULL,
                stdout=log,
                stderr=log,
                start_new_session=(os.name != "nt"),
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
            meta["supervisor"] = process.pid
            threading.Thread(target=process.wait, daemon=True).start()
    else:
        meta["rate"] = cfg["rate"]
        meta["target"] = upload_run(client, cfg, folder)
    return put("run:" + key, meta)


def tail(path):
    if not path.is_file():
        return ""
    with path.open("rb") as f:
        f.seek(max(0, path.stat().st_size - LIMIT))
        return f.read().decode(errors="replace")


def pull(client, cfg, job, file):
    with channel(client) as s:
        src = checked(s, cfg, "runs/" + job["id"] + "/" + file)
        try:
            with s.open(src, "rb") as remote_file:
                remote_file.seek(max(0, s.stat(src).st_size - LIMIT))
                return remote_file.read(LIMIT).decode(errors="replace")
        except FileNotFoundError:
            return ""


def update(job, full=False):
    key = job["id"]
    if job.get("imported"):
        return job
    folder = RUNS / key
    offline = False
    if job["state"] in ("running", "queued") or full:
        if job["host"] != "local":
            try:
                client, cfg = remote(job["host"])
                for file in (
                    ["console.log", "environment.json", "state.json"]
                    if full
                    else ["state.json"]
                ):
                    value = pull(client, cfg, job, file)
                    if value:
                        (folder / file).write_text(value, encoding="utf-8")
            except Exception:
                offline = True
        raw = tail(folder / "state.json")
        if raw:
            try:
                job.update(
                    {
                        k: v
                        for k, v in json.loads(raw).items()
                        if k
                        in {
                            "state",
                            "start",
                            "end",
                            "updated",
                            "code",
                            "pid",
                            "supervisor",
                        }
                    }
                )
            except ValueError:
                pass
        if not offline:
            put("run:" + key, job)
    if full:
        job["log"] = tail(folder / "console.log") or tail(folder / "worker.log")
        job["metrics"] = parse_rows(job["log"])
        job["environment"] = tail(folder / "environment.json")
    return {**job, "offline": offline}


@router.get("/runs/{topic}")
def runs(topic: str):
    return sorted(
        [update(v) for v in records("run:").values() if v["project"] == topic],
        key=lambda r: -r["created"],
    )


def job_by_id(key):
    job = get("run:" + safe_id(key))
    require(job, "实验不存在", 404)
    return job


@router.get("/run/{key}")
def detail(key: str):
    return update(job_by_id(key), True)


@router.post("/run/{key}/stop")
def stop(key: str):
    job = job_by_id(key)
    require(job["state"] in ("running", "queued"), "任务不在运行")
    if job["host"] == "local":
        (RUNS / key / "stop").touch()
    else:
        client, cfg = remote(job["host"])
        with channel(client) as s:
            s.open(checked(s, cfg, "runs/" + key + "/stop"), "w").close()
    return True


@router.get("/run/{key}/bundle")
def bundle(key: str):
    job = update(job_by_id(key), True)
    folder = RUNS / key
    # The local archive contains source, metadata and logs. Large weights are linked separately.
    data = io.BytesIO()
    with zipfile.ZipFile(data, "w", compression=zipfile.ZIP_DEFLATED) as z:
        z.writestr("record.json", json.dumps(job, ensure_ascii=False, indent=2))
        for name in (
            "console.log",
            "environment.json",
            "spec.json",
            "src/metrics.json",
        ):
            if (
                (folder / name).is_file()
                and not (folder / name).is_symlink()
                and (folder / name).resolve().is_relative_to(folder)
            ):
                z.write(folder / name, name)
        if job.get("version"):
            v = version(job["version"])
            verify(v)
            z.writestr("version.json", json.dumps(v, ensure_ascii=False, indent=2))
            for name in v["files"]:
                z.write(inside(directory(v["id"]), name), "src/" + name)
    return Response(
        data.getvalue(),
        media_type="application/zip",
        headers={"Content-Disposition": f'attachment; filename="run-{key}.zip"'},
    )


@router.get("/run/{key}/artifacts")
def list_artifacts(key: str):
    job = job_by_id(key)
    require(job["host"] == "local" and not job.get("imported"), "仅用于本地执行")
    root = RUNS / key / "src"
    known = version(job["version"])["files"]
    return [
        f.relative_to(root).as_posix()
        for f in root.rglob("*")
        if f.is_file()
        and f.resolve().is_relative_to(root)
        and f.relative_to(root).as_posix() not in known
    ][:500]


@router.get("/run/{key}/artifact")
def artifact(key: str, name: str):
    require(name in list_artifacts(key), "无此输出")
    f = inside(RUNS / key / "src", name)
    return FileResponse(f, media_type="application/octet-stream", filename=f.name)


@router.post("/history/{topic}")
def import_history(topic: str, file: UploadFile = File()):
    data = file.file.read(8 * 1024 * 1024 + 1)
    require(len(data) <= 8 * 1024 * 1024, "文件需在 8 MiB 内")
    rows = parse_rows(data.decode("utf-8-sig", errors="replace"))
    require(rows, "没有可解析的数值，请使用 CSV、JSON 或逐行日志")
    key = uid()
    job = {
        "id": key,
        "project": safe_id(topic),
        "created": time.time(),
        "name": file.filename,
        "imported": True,
        "state": "imported",
        "host": "local",
        "spec": {},
        "metrics": rows,
        "rate": 0,
    }
    return put("run:" + key, job)
