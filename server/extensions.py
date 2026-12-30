"""Independent optional PDF CLI and on-demand public scholarly lookups."""

import os
import shutil
import subprocess
import threading
import time
from urllib.parse import quote

import httpx
from fastapi import APIRouter
from fastapi.responses import FileResponse

from .library import headers
from .store import HOME, PDF, get, paper, put, require, uid

router = APIRouter(prefix="/api")


def converter():
    binary = os.getenv("RESEARCHDESK_PDF2ZH") or shutil.which("pdf2zh")
    service = os.getenv("RESEARCHDESK_PDF2ZH_SERVICE", "")
    return binary, service


def convert(ident, program, service, doc):
    folder = HOME / "layouts" / ident
    folder.mkdir(parents=True, exist_ok=True)
    meta = {
        "id": ident,
        "paper": doc,
        "service": service,
        "state": "running",
        "created": time.time(),
    }
    put("layout:" + doc, meta)
    try:
        shutil.copyfile(PDF / (doc + ".pdf"), folder / "input.pdf")
        p = subprocess.run(
            [program, "input.pdf", "-li", "en", "-lo", "zh", "-s", service],
            cwd=folder,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            env={
                **os.environ,
                "HF_HOME": str(HOME / "cache/hf"),
                "XDG_CACHE_HOME": str(HOME / "cache"),
            },
            timeout=7200,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        meta["outputs"] = [
            m for m in ["dual", "mono"] if (folder / f"input-{m}.pdf").is_file()
        ]
        meta["state"] = "success" if p.returncode == 0 and meta["outputs"] else "failed"
    except (OSError, subprocess.SubprocessError):
        meta["state"] = "failed"
    finally:
        (folder / "input.pdf").unlink(missing_ok=True)
        put("layout:" + doc, meta)


@router.get("/layout/{key}")
def layout(key: str):
    paper(key)
    binary, service = converter()
    return {
        "installed": bool(binary and service),
        "service": service,
        "job": get("layout:" + key),
    }


@router.post("/layout/{key}")
def layout_start(key: str, body: dict):
    paper(key)
    program, service = converter()
    require(
        body.get("consent") is True and body.get("service") == service, "请确认翻译服务"
    )
    require(
        program and service and not service.startswith("-"),
        "请先配置独立的 pdf2zh 命令及服务",
    )
    require((PDF / (key + ".pdf")).exists(), "先关联 PDF")
    last = get("layout:" + key, {})
    require(
        last.get("state") != "running" or time.time() - last.get("created", 0) > 7300,
        "正在执行版式翻译",
    )
    ident = uid()
    threading.Thread(
        target=convert, args=(ident, program, service, key), daemon=True
    ).start()
    return {"id": ident}


@router.get("/layout/{key}/{mode}")
def layout_file(key: str, mode: str):
    paper(key)
    job = get("layout:" + key, {})
    require(mode in job.get("outputs", []), "版式输出不存在", 404)
    return FileResponse(
        HOME / "layouts" / job["id"] / f"input-{mode}.pdf",
        media_type="application/pdf",
        filename=f"{key}-{mode}.pdf",
    )


def work(row):
    return {
        "title": row.get("title") or "Untitled",
        "year": row.get("publication_year"),
        "doi": (row.get("doi") or "").removeprefix("https://doi.org/"),
        "authors": ", ".join(
            i["author"]["display_name"] for i in row.get("authorships", [])[:6]
        ),
        "url": ((row.get("best_oa_location") or {}).get("pdf_url") or ""),
        "venue": ((row.get("primary_location") or {}).get("source") or {}).get(
            "display_name", ""
        ),
    }


@router.get("/related/{key}")
def related(key: str, kind: str = "cites"):
    p = paper(key)
    doi = p.get("doi", "").strip()
    require(doi.startswith("10."), "请补充 DOI")
    require(kind in ("cites", "refs", "similar"), "未知查询类型")
    base = "https://api.openalex.org/works"
    params = {}
    if os.getenv("OPENALEX_API_KEY"):
        params["api_key"] = os.environ["OPENALEX_API_KEY"]
    with httpx.Client(headers=headers, timeout=25) as client:
        first = (
            client.get(base + "/https://doi.org/" + quote(doi, safe="/"), params=params)
            .raise_for_status()
            .json()
        )
        ident = first["id"].split("/")[-1]
        if kind == "cites":
            params.update(filter="cites:" + ident, sort="publication_date:desc")
        else:
            ids = first.get(
                "referenced_works" if kind == "refs" else "related_works", []
            )[:40]
            if not ids:
                return []
            params["filter"] = "openalex_id:" + "|".join(i.split("/")[-1] for i in ids)
        response = (
            client.get(base, params={**params, "per_page": 24})
            .raise_for_status()
            .json()
        )
        return [work(row) for row in response["results"]]
