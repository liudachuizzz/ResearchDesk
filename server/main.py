import mimetypes
import re
import threading
from contextlib import asynccontextmanager

import httpx
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

from . import (
    accounts,
    assistant,
    bibliography,
    extensions,
    jobs,
    library,
    projects,
    remote,
    translated_pdf,
    translation,
)
from .store import HOME, ROOT, get, init, put, records, require

mimetypes.add_type("application/javascript", ".mjs")
mimetypes.add_type("application/wasm", ".wasm")


@asynccontextmanager
async def lifespan(app):
    init()
    threading.Thread(target=library.warmup, daemon=True).start()
    yield


app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)


@app.middleware("http")
async def local_only(request: Request, call_next):
    host = request.headers.get("host", "")
    origin = request.headers.get("origin")
    if (
        not re.fullmatch(r"(127\.0\.0\.1|localhost)(:\d+)?", host)
        or origin
        and origin != "http://" + host
        or request.headers.get("sec-fetch-site") in ("cross-site", "same-site")
        or (
            request.method not in {"GET", "HEAD"}
            and request.headers.get("x-researchdesk") != "1"
        )
    ):
        return JSONResponse({"detail": "Only same-origin local clients allowed"}, 403)
    if int(request.headers.get("content-length", "0")) > 128 * 1024 * 1024:
        return JSONResponse({"detail": "文件过大"}, 413)
    try:
        response = await call_next(request)
    except httpx.HTTPError as exc:
        return JSONResponse(
            {
                "detail": "外部服务连接失败，请检查来源、网络或服务额度 ("
                + type(exc).__name__
                + ")"
            },
            502,
        )
    except Exception as exc:
        return JSONResponse(
            {"detail": "操作未完成，请检查输入或环境 (" + type(exc).__name__ + ")"}, 400
        )
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Referrer-Policy"] = "no-referrer"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Content-Security-Policy"] = (
        "default-src 'self'; connect-src 'self' data: blob:; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; font-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"
    )
    if request.url.path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-store"
    return response


@app.get("/api/health")
def health():
    return {"application": "ResearchDesk"}


@app.get("/api/state")
def state():
    return {
        "papers": library.paper_list(),
        "ui": {
            k[3:]: v
            for k, v in records("ui:").items()
            if not k.startswith(("ui:board_", "ui:note_", "ui:ink_"))
        },
        "home": str(HOME),
        "profiles": accounts.listing(),
        "codex": bool(accounts.cli()),
    }


@app.get("/api/state/{key}")
def item(key: str):
    return get("ui:" + key)


@app.put("/api/state/{key}")
def update(key: str, body: dict):
    require(re.fullmatch("[a-zA-Z0-9_-]{1,128}", key), "名称无效")
    return put("ui:" + key, body["value"])


app.include_router(library.router)
app.include_router(bibliography.router)
app.include_router(translation.router)
app.include_router(translated_pdf.router)
app.include_router(assistant.router)
app.include_router(accounts.router)

app.include_router(extensions.router)
app.include_router(projects.router)
app.include_router(remote.router)
app.include_router(jobs.router)
app.mount(
    "/", StaticFiles(directory=ROOT / "dist", html=True, check_dir=False), name="ui"
)
