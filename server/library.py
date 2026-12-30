import hashlib
import io
import json
import os
import re
import threading
from pathlib import Path
from urllib.parse import quote, urlsplit

import httpx
from defusedxml import ElementTree
from fastapi import APIRouter, File, UploadFile
from fastapi.responses import FileResponse, Response
from pypdf import PdfReader, PdfWriter

from .bibliography import doi_key, extras, title_key
from .mathpdf import draw_paragraph
from .reading import clean_text
from .store import (
    PDF,
    db,
    get,
    import_topic,
    page_text,
    paper,
    put,
    records,
    require,
    uid,
)

router = APIRouter(prefix="/api")
pending = set()
locks = threading.Lock()
MAX = 96 * 1024**2
headers = {
    "User-Agent": "ResearchDesk/0.2 (https://github.com/liudachuizzz/ResearchDesk)"
}
HOSTS = {
    "aclanthology.org",
    "www.aclanthology.org",
    "arxiv.org",
    "www.arxiv.org",
    "export.arxiv.org",
    "openreview.net",
    "proceedings.mlr.press",
    "papers.nips.cc",
    "proceedings.neurips.cc",
    "openaccess.thecvf.com",
    "www.techrxiv.org",
    "d197for5662m48.cloudfront.net",
    "www.jmlr.org",
    "w.sentic.net",
    "www.sentic.net",
    "www.colips.org",
    "pmc-oa-opendata.s3.amazonaws.com",
    "jmlr.org",
}


def identity(p):
    return doi_key(p.get("doi")) or (p.get("url") or "").rstrip("/")


def acl_pdf(value):
    matched = re.fullmatch(
        r"(?:10\.18653/(?:v1/)?|https://(?:www\.)?aclanthology\.org/)([\w-]+(?:\.[\w-]+)*?)(?:\.pdf|/)?",
        value.strip(),
        flags=re.I,
    )
    if not matched:
        return ""
    item = matched[1]
    if re.fullmatch(r"[a-z][0-9]{2}-[0-9]+", item, re.I):
        item = item.upper()
    return f"https://aclanthology.org/{item}.pdf"


def doi_hint(text):
    """Only suggest an explicitly labelled DOI from the front of a document."""
    header = re.split(
        r"(?im)^\s*(?:references|bibliography|参考文献)\s*$", text[:5000]
    )[0]
    # PDF text layers often join "UniversityDOI:" and wrap a DOI after a dot.
    header = re.sub(r"(?<=[./])\s*\n\s*(?=[0-9][\w.-]{2,})", "", header)
    candidates = {
        doi_key(value.rstrip(".,;:，。；"))
        for value in re.findall(
            r"(?:doi\s*[:：]\s*|https?://(?:dx\.)?doi\.org/)(10\.\d{4,9}/[^\s<>\"?#]+)",
            header,
            flags=re.I,
        )
    }
    return candidates.pop() if len(candidates) == 1 else ""


def unattached_reference(data, entries, project):
    """Reuse a local reference only if DOI, title and topic all agree."""
    possible = [
        e
        for e in entries
        if e.get("doi")
        and not e.get("archived")
        and (project == e["project"] or project in e.get("alsoIn", []))
        and not (PDF / (e["id"] + ".pdf")).exists()
    ]
    if not possible:
        return None
    try:
        reader = PdfReader(io.BytesIO(data))
        if reader.is_encrypted or not 0 < len(reader.pages) <= 600:
            return None
        front = reader.pages[0].extract_text() or ""
        hint = doi_hint(front)
        text = title_key({"title": front[:5000]})
    except Exception:
        return None  # The full import handles PDF validation and OCR.
    matches = [
        e
        for e in possible
        if hint == doi_key(e["doi"])
        and len(title_key(e)) >= 10
        and title_key(e) in text
    ]
    return matches[0]["id"] if len(matches) == 1 else None


@router.get("/paper/{key}/identifier")
def identifier(key: str):
    paper(key)
    pages = page_text(key, 1)
    return {"doi": doi_hint(pages[0]["text"]) if pages else ""}


def index_pdf(key, path):
    with locks:
        if key in pending:
            return
        pending.add(key)
    try:
        with path.open("rb") as f:
            pdf = PdfReader(f)
            require(not pdf.is_encrypted or pdf.decrypt(""), "请先解锁 PDF")
            require(0 < len(pdf.pages) <= 600, "仅支持 1–600 页的 PDF")
            pages = []
            for i, page in enumerate(pdf.pages):
                try:
                    text = clean_text(page.extract_text() or "")[:80000]
                except Exception:
                    text = ""
                pages.append((key, i + 1, text))
            meta = pdf.metadata or {}
            title = str(meta.get("/Title") or "").strip()
            authors = str(meta.get("/Author") or "").strip()
        missing = [num for _, num, body in pages if not body]
        if missing:
            # Only one extra pass for the entire document, including scanned PDFs.
            try:
                import pdfplumber

                with pdfplumber.open(path, pages=missing) as alternate:
                    for other in alternate.pages:
                        try:
                            num = other.page_number
                            text = clean_text(other.extract_text() or "")[:80000]
                            if text and num in missing:
                                pages[num - 1] = (key, num, text)
                        except Exception:
                            continue
            except Exception:
                pass  # Unreadable pages remain available for manual OCR.
        with db() as c:
            c.execute("DELETE FROM pages WHERE paper=?", (key,))
            c.executemany("INSERT INTO pages VALUES (?,?,?)", pages)
        return {
            "pages": len(pages),
            "title": title,
            "authors": authors,
            "doiHint": doi_hint(pages[0][2]),
        }
    finally:
        with locks:
            pending.discard(key)


def info(p):
    path = PDF / (p["id"] + ".pdf")
    with db() as c:
        pages = c.execute(
            "SELECT count(*) FROM pages WHERE paper=?", (p["id"],)
        ).fetchone()[0]
    return {
        **p,
        "pages": pages,
        "available": path.exists(),
        "indexing": p["id"] in pending,
    }


def paper_list():
    with db() as c:
        counts = dict(c.execute("SELECT paper, count(*) FROM pages GROUP BY paper"))
    return [
        {
            **p,
            "pages": counts.get(p["id"], 0),
            "available": (PDF / (p["id"] + ".pdf")).is_file(),
            "indexing": p["id"] in pending,
        }
        for p in records("paper:").values()
    ]


def warmup():
    for p in records("paper:").values():
        key = p["id"]
        if (PDF / f"{key}.pdf").exists() and not page_text(key, 1):
            try:
                index_pdf(key, PDF / f"{key}.pdf")
            except Exception as e:
                print(f"Cannot index {key}: {type(e).__name__}")


def download(url):
    u = urlsplit(url)
    require(
        u.scheme == "https" and u.netloc in HOSTS, "此来源请从原网站下载后手动导入 PDF"
    )
    with httpx.stream("GET", url, timeout=35, headers=headers) as r:
        require(r.status_code == 200, "来源未提供可下载的 PDF，请手动导入")
        content = bytearray()
        for buf in r.iter_bytes():
            content.extend(buf)
            require(len(content) <= MAX, "文件超过 96 MiB")
        return content


def save_pdf(data, fields, name, existing=None):
    require(data[:5] == b"%PDF-" and len(data) <= MAX, "无效 PDF 或超过 96 MiB")
    details = extras(fields) if not existing else {}
    digest = hashlib.sha256(data).hexdigest()
    key = existing or digest[:18]
    path = PDF / f"{key}.pdf"
    # A PDF attached to an existing reference can have a non-hash ID.
    if not existing and not path.exists():
        entries = records("paper:").values()
        for entry in entries:
            other = PDF / (entry["id"] + ".pdf")
            if (
                other.is_file()
                and other.stat().st_size == len(data)
                and hashlib.sha256(other.read_bytes()).hexdigest() == digest
            ):
                return info(entry)
        if not fields.get("title"):
            found = unattached_reference(
                data, entries, import_topic(fields.get("project"))
            )
            if found:
                existing = key = found
                path = PDF / (key + ".pdf")
    if path.exists() and get("paper:" + key):
        if existing:
            require(
                hashlib.sha256(path.read_bytes()).hexdigest() == digest,
                "已有不同版本，请作为独立文献导入",
            )
        return info(paper(key))
    if not existing:
        project = import_topic(fields.get("project"))
    tmp = PDF / (uid() + ".part")
    tmp.write_bytes(data)
    try:
        require(key not in pending, "正在索引")
        meta = index_pdf(key, tmp)
        require(meta, "正在导入")
        tmp.replace(path)
        if not existing:
            put(
                "paper:" + key,
                {
                    "id": key,
                    "name": fields.get("name") or name[:26],
                    "title": fields.get("title") or meta["title"] or name,
                    "authors": fields.get("authors") or meta["authors"],
                    **details,
                    "year": fields.get("year", ""),
                    "venue": fields.get("venue", ""),
                    "doi": fields.get("doi", ""),
                    "doiHint": meta["doiHint"] if not fields.get("doi") else "",
                    "url": fields.get("url", ""),
                    "tags": [],
                    "project": project,
                    "status": "unread",
                    "page": 1,
                },
            )
        return info(paper(key))
    finally:
        tmp.unlink(missing_ok=True)


@router.post("/upload")
def upload(file: UploadFile = File(), project: str = "", attach: str = ""):
    if attach:
        paper(attach)
    return save_pdf(
        file.file.read(MAX + 1),
        {"project": project},
        Path(file.filename or "PDF").stem,
        attach,
    )


@router.post("/fetch")
def fetch(body: dict):
    if body.get("id"):
        p = paper(body["id"])
        require(p.get("url"), "此文献只有题录，请从出版页获取后手动关联 PDF")
        return save_pdf(download(p["url"]), p, p["name"], p["id"])
    key = identity(body)
    if key:
        for entry in records("paper:").values():
            if identity(entry) != key and not (
                body.get("url")
                and entry.get("url") == body["url"]
                and not (entry.get("doi") and body.get("doi"))
            ):
                continue
            if (
                body.get("url")
                and not body.get("metadataOnly")
                and not (PDF / (entry["id"] + ".pdf")).exists()
            ):
                return save_pdf(
                    download(body["url"]), entry, entry["name"], entry["id"]
                )
            return info(entry)
    if body.get("url") and not body.get("metadataOnly"):
        return save_pdf(download(body["url"]), body, body.get("title") or "PDF")
    k = uid()
    require(body.get("title"), "请填写标题或 PDF 链接")
    safe_fields = {
        k: v
        for k, v in body.items()
        if k in ("title", "authors", "doi", "year", "venue", "project", "url")
    }
    put(
        "paper:" + k,
        {
            **safe_fields,
            **extras(body),
            "project": import_topic(body.get("project")),
            "id": k,
            "name": body.get("name") or body["title"][:22],
            "status": "unread",
            "page": 1,
            "tags": [],
        },
    )
    return info(paper(k))


@router.api_route("/pdf/{key}", methods=["GET", "HEAD"])
def pdf(key: str):
    p = paper(key)
    path = PDF / (key + ".pdf")
    require(path.exists(), "PDF 尚未导入", 404)
    return FileResponse(
        path,
        media_type="application/pdf",
        filename=p["name"] + ".pdf",
        content_disposition_type="inline",
    )


@router.get("/paper/{key}")
def get_paper(key: str):
    p = paper(key)
    return {
        **info(p),
        "texts": page_text(key),
        "translations": {
            k.split(":")[-1]: v for k, v in records("tr:" + key + ":").items()
        },
    }


@router.post("/paper/{key}")
def edit(key: str, body: dict):
    allowed = "title name zh authors venue year tags status page repo doi project starred archived edition".split()
    if "milestone" in body:
        fields = body["milestone"]
        require(isinstance(fields, dict), "请填写研究进展")
        parsed = {}
        for col in (
            "track",
            "task",
            "change",
            "limits",
            "section",
            "metrics",
            "version",
        ):
            value = fields.get(col, "")
            require(isinstance(value, str) and len(value) <= 4000, "进展字段内容过长")
            parsed[col] = value.strip()
        for col, lo, hi in (("page", 1, 600), ("early", 1000, 2200)):
            value = fields.get(col)
            require(
                not value or str(value).isdigit() and lo <= int(value) <= hi,
                "请检查证据页或首次发表年份",
            )
            parsed[col] = int(value) if value else None
        body["milestone"] = parsed
        allowed.append("milestone")
    original = paper(key)
    value = {
        **original,
        **{k: v for k, v in body.items() if k in allowed},
        **extras(body),
    }
    if (
        "authors" in body
        and original.get("authors") != body["authors"]
        and "creators" not in body
    ):
        value.pop("creators", None)
    if "alsoIn" in body or "project" in body:
        targets = body.get("alsoIn", value.get("alsoIn", []))
        known = {t["id"] for t in get("ui:topics", [])}
        require(
            isinstance(targets, list)
            and value["project"] in known
            and all(isinstance(x, str) and x in known for x in targets),
            "课题不存在",
        )
        value["alsoIn"] = [x for x in dict.fromkeys(targets) if x != value["project"]]
    put("paper:" + key, value)
    return info(value)


@router.get("/match")
def match(q: str):
    require(1 <= len(q) <= 200, "请输入关键词")
    with db() as c:
        return [
            {"id": key, "page": page}
            for key, page in c.execute(
                "SELECT paper,MIN(number) FROM pages WHERE instr(lower(body),lower(?))>0 GROUP BY paper",
                (q,),
            )
        ]


def note_text(node):
    """Match visible TipTap content, even if inline formatting splits a phrase."""
    if not isinstance(node, dict):
        return ""
    if node.get("type") == "text":
        value = node.get("text")
        return value if isinstance(value, str) else ""
    children = node.get("content")
    if not isinstance(children, list):
        return ""
    sep = "" if node.get("type") in ("paragraph", "heading") else "\n"
    return sep.join(map(note_text, children))


@router.post("/match")
def search_library(body: dict):
    q = body.get("q")
    require(isinstance(q, str) and 1 <= len(q) <= 200, "请输入关键词")
    project = import_topic(body.get("project"))
    allowed = {
        p["id"]
        for p in records("paper:").values()
        if not p.get("archived")
        and (p["project"] == project or project in p.get("alsoIn", []))
    }
    hits = {item["id"]: item for item in match(q) if item["id"] in allowed}
    needle = q.casefold()
    with db() as c:
        for key, raw in c.execute(
            "SELECT key,value FROM records WHERE key GLOB 'ui:note_*'"
        ):
            ident = key.removeprefix("ui:note_")
            if ident not in allowed:
                continue
            if needle in note_text(json.loads(raw)).casefold():
                hits.setdefault(ident, {"id": ident})["note"] = True
    return list(hits.values())


@router.get("/discover")
def discover(q: str, provider: str = "Crossref"):
    q = q.strip()
    require(0 < len(q) <= 450, "请输入论文题名、DOI 或链接")
    doi = re.sub(r"^(https?://(dx\.)?doi.org/|doi:\s*)", "", q, flags=re.I)
    link = acl_pdf(q) if q.startswith("https://") else ""
    if link:
        for entry in records("paper:").values():
            if entry.get("url") == link:
                return [
                    {
                        k: entry.get(k)
                        for k in ("title", "authors", "year", "venue", "url", "doi")
                    }
                ]
        return [
            {
                "title": link.split("/")[-1][:-4],
                "url": link,
                "authors": "",
                "venue": "ACL Anthology",
            }
        ]
    ar = re.search(r"arxiv\.org/(?:abs|pdf)/(\d{4}\.\d{4,5}(?:v\d+)?)", q)
    if ar:
        q = ar[1]
        provider = "arXiv"
    elif q.startswith("https://") and urlsplit(q).netloc in HOSTS:
        return [
            {
                "title": q.split("/")[-1] or q,
                "url": q,
                "authors": "",
                "venue": urlsplit(q).hostname,
            }
        ]
    with httpx.Client(timeout=25, headers=headers, follow_redirects=True) as client:
        if provider == "arXiv":
            params = (
                {"id_list": q}
                if re.fullmatch(r"\d{4}\.\d{4,5}(v\d+)?", q)
                else {"search_query": "all:" + q, "max_results": 12}
            )
            root = ElementTree.fromstring(
                client.get("https://export.arxiv.org/api/query", params=params)
                .raise_for_status()
                .content
            )
            return [
                {
                    "title": " ".join(i.findtext("{*}title", "").split()),
                    "url": i.findtext("{*}id", "")
                    .replace("http:", "https:")
                    .replace("/abs/", "/pdf/"),
                    "authors": ", ".join(
                        a.text for a in i.findall("{*}author/{*}name")
                    ),
                    "venue": "arXiv",
                    "year": i.findtext("{*}published", "")[:4],
                }
                for i in root.findall("{*}entry")
            ]
        if provider == "OpenAlex":
            params = {"search": q, "per_page": 12}
            if os.getenv("OPENALEX_API_KEY"):
                params["api_key"] = os.environ["OPENALEX_API_KEY"]
            data = (
                client.get(
                    "https://api.openalex.org/works",
                    params=params,
                )
                .raise_for_status()
                .json()
            )
            return [
                {
                    "title": i["title"],
                    "url": acl_pdf(doi_key(i.get("doi")))
                    or (i.get("best_oa_location") or {}).get("pdf_url")
                    or (i.get("open_access") or {}).get("oa_url")
                    or "",
                    "doi": (i.get("doi") or "").removeprefix("https://doi.org/"),
                    "authors": ", ".join(
                        a["author"]["display_name"] for a in i["authorships"]
                    ),
                    "venue": (
                        (i.get("primary_location") or {}).get("source") or {}
                    ).get("display_name", ""),
                    "year": i["publication_year"],
                }
                for i in data["results"]
                if i.get("title")
            ]
        base = "https://api.crossref.org/works"
        if doi.startswith("10."):
            items = [
                client.get(base + "/" + quote(doi, safe="/"))
                .raise_for_status()
                .json()["message"]
            ]
        else:
            items = (
                client.get(base, params={"query.bibliographic": q, "rows": 12})
                .raise_for_status()
                .json()["message"]["items"]
            )
        return [
            {
                "title": i["title"][0],
                "year": i.get("published", {}).get("date-parts", [[""]])[0][0],
                "authors": ", ".join(
                    a.get("name")
                    or (a.get("given", "") + " " + a.get("family", "")).strip()
                    for a in i.get("author", [])
                ),
                "venue": (i.get("container-title") or [""])[0],
                "creators": [
                    {"literal": a["name"]}
                    if a.get("name")
                    else {k: a[k] for k in ("family", "given", "suffix") if a.get(k)}
                    for a in i.get("author", [])
                ],
                "volume": i.get("volume") or "",
                "issue": i.get("issue") or "",
                "citationPages": i.get("page") or i.get("article-number") or "",
                "publisher": i.get("publisher") or "",
                "entryType": {
                    "journal-article": "article-journal",
                    "proceedings-article": "paper-conference",
                    "book": "book",
                    "book-chapter": "chapter",
                    "posted-content": "article",
                    "dissertation": "thesis",
                    "report": "report",
                }.get(i.get("type"), "article"),
                "doi": i["DOI"],
                "url": acl_pdf(i["DOI"]),
            }
            for i in items
            if i.get("title")
        ]


@router.get("/export/{key}")
def export(key: str, bilingual: bool = True):
    """Interleave original pages and paginated translated text. Never silently omit pages."""
    from reportlab.pdfbase import pdfmetrics
    from reportlab.pdfbase.cidfonts import UnicodeCIDFont
    from reportlab.pdfgen.canvas import Canvas

    paper(key)
    pdfmetrics.registerFont(UnicodeCIDFont("STSong-Light"))
    source = PdfReader(PDF / (key + ".pdf"))
    writer = PdfWriter()
    for i, page in enumerate(source.pages, 1):
        if bilingual:
            writer.add_page(page)
        data = get(f"tr:{key}:{i}")
        buf = io.BytesIO()
        canvas = Canvas(buf, pagesize=(595, 842))

        def head():
            canvas.setFillColorRGB(0.04, 0.4, 0.36)
            canvas.setFont("STSong-Light", 12)
            canvas.drawString(
                42,
                798,
                f"ResearchDesk    /    原文第 {i} 页    /    "
                + ("中文译文（待校对）" if data else "未翻译"),
            )
            canvas.setFillColorRGB(0.12, 0.14, 0.19)
            canvas.setFont("STSong-Light", 11)
            return 764

        y = head()
        for para in (data or {}).get("text", "本页尚无译文。").splitlines():
            y = draw_paragraph(canvas, para, y, head) - 2
        canvas.save()
        writer.append(PdfReader(io.BytesIO(buf.getvalue())))
    buf = io.BytesIO()
    writer.write(buf)
    return Response(
        buf.getvalue(),
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{key}-zh.pdf"'},
    )


@router.post("/ocr/{key}/{num}")
def ocr(key: str, num: int):
    from .ocr import engine, recognize, render

    paper(key)
    require(engine()[0], "没有找到可用的 Tesseract 和英文语言数据")
    require(page_text(key, num), "页码无效")
    text = recognize(render(PDF / f"{key}.pdf", num, 3), page=True)
    require(text, "该页未识别到文字")
    with db() as c:
        c.execute(
            "UPDATE pages SET body=? WHERE paper=? AND number=?", (text, key, num)
        )
    put(f"ocr:{key}:{num}", True)
    return {"text": text}
