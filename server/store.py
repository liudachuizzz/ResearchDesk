"""Local user data lives outside the source tree."""

import json
import os
import re
import sqlite3
import tempfile
import uuid
from contextlib import contextmanager
from pathlib import Path

from fastapi import HTTPException

ROOT = Path(__file__).resolve().parents[1]
HOME = Path(
    os.environ.get("RESEARCHDESK_HOME") or ROOT.parent / "ResearchDeskData"
).resolve()
if HOME.is_relative_to(ROOT):
    raise RuntimeError("Keep RESEARCHDESK_HOME outside the source tree")
PDF = HOME / "pdf"
RUNS = HOME / "runs"
PROJECTS = HOME / "projects"
CACHE = HOME / "cache"
for directory in (PDF, RUNS, CACHE, PROJECTS, HOME / "tmp"):
    directory.mkdir(exist_ok=True, parents=True)
os.environ["TMP"] = os.environ["TEMP"] = os.environ["TMPDIR"] = str(HOME / "tmp")
tempfile.tempdir = str(HOME / "tmp")


def require(check, message, status=400):
    if not check:
        raise HTTPException(status, message)


def safe_id(key):
    require(isinstance(key, str) and re.fullmatch(r"[a-z0-9_-]{1,80}", key), "标识无效")
    return key


def uid():
    return uuid.uuid4().hex[:16]


def inside(base, name, *, allow_root=False):
    path = (base / name).resolve()
    require(
        path.is_relative_to(base.resolve()) and (allow_root or path != base.resolve()),
        "超出工作目录",
    )
    return path


@contextmanager
def db():
    cx = sqlite3.connect(HOME / "desk.sqlite3", timeout=15)
    try:
        with cx:
            yield cx
    finally:
        cx.close()


def get(key, default=None):
    with db() as c:
        row = c.execute("SELECT value FROM records WHERE key=?", (key,)).fetchone()
        return json.loads(row[0]) if row else default


def put(key, data):
    with db() as c:
        c.execute(
            "INSERT OR REPLACE INTO records VALUES (?,?)",
            (key, json.dumps(data, ensure_ascii=False)),
        )
    return data


def records(prefix):
    with db() as c:
        return {
            k: json.loads(v)
            for k, v in c.execute(
                "SELECT * FROM records WHERE key LIKE ?", (prefix + "%",)
            )
        }


def init():
    with db() as c:
        c.execute("PRAGMA journal_mode=WAL")
        c.execute(
            "CREATE TABLE IF NOT EXISTS records (key TEXT PRIMARY KEY, value TEXT NOT NULL)"
        )
        c.execute(
            "CREATE TABLE IF NOT EXISTS pages (paper TEXT, number INTEGER, body TEXT, PRIMARY KEY(paper, number))"
        )
        # Keep every existing topic, including older libraries and customized graphs.
        c.execute(
            "INSERT OR IGNORE INTO records VALUES ('ui:topics', ?)",
            (json.dumps([{"id": "inbox", "name": "我的文献"}], ensure_ascii=False),),
        )
        c.execute("INSERT OR IGNORE INTO records VALUES ('initialized', 'true')")


def import_topic(requested=""):
    """Resolve an omitted target against the user's active or first topic."""
    topics = [t["id"] for t in get("ui:topics", [])]
    require(topics, "请先新建课题")
    if requested:
        require(safe_id(requested) in topics, "课题不存在")
        return requested
    current = get("ui:current")
    return current if current in topics else topics[0]


def paper(key):
    p = get("paper:" + safe_id(key))
    require(p, "文献不存在", 404)
    return p


def page_text(key, num=None):
    with db() as c:
        rows = c.execute(
            "SELECT number,body FROM pages WHERE paper=? AND (? IS NULL OR number=?) ORDER BY number",
            (key, num, num),
        )
        return [{"page": n, "text": t} for n, t in rows]
