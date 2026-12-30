"""Preview and commit local references. No file or network access from citation fields."""

import json
import re
import unicodedata
from collections import defaultdict
from urllib.parse import urlsplit

from fastapi import APIRouter

from .store import PDF, db, import_topic, require, uid

router = APIRouter(prefix="/api")
KINDS = {
    "article",
    "article-journal",
    "article-magazine",
    "article-newspaper",
    "paper-conference",
    "book",
    "chapter",
    "thesis",
    "report",
    "webpage",
    "manuscript",
    "software",
    "dataset",
    "standard",
    "patent",
    "document",
}
EXTRA = {"volume", "issue", "citationPages", "publisher", "place", "isbn", "entryType"}
NAME_FIELDS = {
    "given",
    "family",
    "literal",
    "suffix",
    "non-dropping-particle",
    "dropping-particle",
}


def doi_key(value):
    return (
        re.sub(
            r"^(https?://(dx\.)?doi\.org/|doi:\s*)",
            "",
            (value or "").strip(),
            flags=re.I,
        )
        .rstrip("/")
        .lower()
    )


def clean(value, limit=500):
    require(
        isinstance(value, (str, int)) and not isinstance(value, bool),
        "题录字段类型无效",
    )
    value = " ".join(str(value).split())
    require(len(value) <= limit and "\0" not in value, "题录字段过长或含有非法字符")
    return value


def creators(items):
    require(isinstance(items, list) and len(items) <= 1500, "作者列表无效或作者过多")
    result = []
    for item in items:
        require(isinstance(item, dict), "作者字段格式无效")
        person = {k: clean(v, 240) for k, v in item.items() if k in NAME_FIELDS and v}
        if person.get("literal") or person.get("family") or person.get("given"):
            result.append(person)
    return result


def extras(item):
    fields = {k: clean(item[k]) for k in EXTRA if k in item}
    require(not fields.get("entryType") or fields["entryType"] in KINDS, "文献类型无效")
    if "creators" in item:
        fields["creators"] = creators(item["creators"])
    return fields


def reference(item):
    require(isinstance(item, dict), "题录格式无效")
    title = clean(item.get("title", ""), 3000)
    require(title, "每条题录都需要标题")
    year = clean(item.get("year", ""), 4)
    require(not year or re.fullmatch(r"[1-9]\d{3}", year), "年份必须为四位数字")
    doi = doi_key(clean(item.get("doi", ""), 1000))
    require(not doi or re.fullmatch(r"10\.\d{4,9}/[^\s<>\"?#]+", doi), "DOI 格式无效")
    tags = item.get("tags", [])
    require(isinstance(tags, list) and len(tags) <= 250, "标签格式无效或过多")
    url = clean(item.get("url", ""), 2048)
    if url:
        try:
            parts = urlsplit(url)
            _ = parts.port  # Reject malformed ports as a validation error.
        except ValueError:
            parts = urlsplit("")
        require(
            not any(char.isspace() for char in url)
            and parts.scheme in ("https", "http")
            and parts.hostname
            and not parts.username
            and not parts.password,
            "请使用有效的公开网页链接",
        )
    return {
        **extras(item),
        "title": title,
        "name": title[:26],
        "year": year,
        "authors": clean(item.get("authors", ""), 100000),
        "venue": clean(item.get("venue", ""), 1000),
        "doi": doi,
        "url": url,
        "tags": list(dict.fromkeys(t for t in (clean(v, 150) for v in tags) if t)),
    }


def title_key(item):
    # Normalize spacing and punctuation, not symbols such as '+' in a model name.
    return re.sub(
        r"[\s.,:;，。：；\-–—]+",
        " ",
        unicodedata.normalize("NFKC", item["title"]).casefold(),
    ).strip()


def missing_fields(found, item):
    # Do not replace user data, local tags, links or the source of a PDF.
    fields = {"year", "doi", "authors", "venue"} | EXTRA
    missing = {k: item[k] for k in fields if not found.get(k) and item.get(k)}
    if "authors" in missing and item.get("creators") and not found.get("creators"):
        missing["creators"] = item["creators"]
    return missing


def decisions(papers, items, project):
    by_doi, by_title = defaultdict(list), defaultdict(list)

    def index(p):
        doi = doi_key(p.get("doi"))
        if doi:
            by_doi[doi].append(p)
        if title_key(p):
            by_title[title_key(p)].append(p)

    for paper in papers:
        index(paper)
    for item in items:
        matches = by_doi.get(item["doi"], [])
        reason = "doi" if matches else "title"
        if not matches:
            matches = [
                p
                for p in by_title.get(title_key(item), [])
                if not (item["doi"] and p.get("doi"))
                and not (
                    item["doi"]
                    and p.get("doiHint")
                    and item["doi"] != doi_key(p["doiHint"])
                )
                and not (
                    item["year"] and p.get("year") and item["year"] != str(p["year"])
                )
            ]
        if not matches:
            index(item)
            yield {"action": "new"}
            continue
        if len(matches) > 1:
            yield {"action": "ambiguous", "reason": reason}
            continue
        found = matches[0]
        if "id" not in found:
            yield {"action": "duplicate", "reason": reason}
            continue
        if found.get("archived"):
            action = "archived"
        elif project == found["project"] or project in found.get("alsoIn", []):
            action = "existing"
        else:
            action = "link"
        gaps = (
            sorted(missing_fields(found, item).keys() - {"creators"})
            if action in ("link", "existing")
            else []
        )
        yield {
            **({"missing": gaps} if gaps else {}),
            "action": action,
            "id": found["id"],
            "reason": reason,
            "title": found["title"],
        }


@router.post("/bibliography")
def import_references(body: dict):
    project = import_topic(body.get("project"))
    rows = body.get("items")
    require(
        isinstance(rows, list) and 0 < len(rows) <= 1000, "一次可导入 1 至 1000 条题录"
    )
    items = [reference(row) for row in rows]
    fill = body.get("fillMissing", False)
    require(isinstance(fill, bool), "补全选项无效")
    choices = body.get("choices")
    with db() as cx:
        if choices is not None:
            require(
                isinstance(choices, list) and len(choices) == len(items),
                "请重新预览题录",
            )
            cx.execute("BEGIN IMMEDIATE")
        papers = {
            key[6:]: json.loads(value)
            for key, value in cx.execute(
                "SELECT key,value FROM records WHERE key LIKE 'paper:%'"
            )
        }
        plan = list(decisions(papers.values(), items, project))
        if choices is None:
            return {"plan": plan}
        saved = []
        for i, (entry, step, choice) in enumerate(
            zip(items, plan, choices, strict=True)
        ):
            if choice is None:
                continue
            require(
                choice == step and step["action"] in ("new", "link", "existing"),
                "文献库已变化，请重新预览",
                409,
            )
            if step["action"] == "new":
                p = {
                    **entry,
                    "id": uid(),
                    "project": project,
                    "status": "unread",
                    "recordOnly": True,
                    "page": 1,
                }
            else:
                p = papers[step["id"]]
                if step["action"] == "link":
                    p["alsoIn"] = list(dict.fromkeys([*p.get("alsoIn", []), project]))
                if fill and step.get("missing"):
                    p.update(missing_fields(p, entry))
            if step["action"] != "existing" or (fill and step.get("missing")):
                cx.execute(
                    "INSERT OR REPLACE INTO records VALUES (?,?)",
                    ("paper:" + p["id"], json.dumps(p, ensure_ascii=False)),
                )
            saved.append(
                {
                    "index": i,
                    "id": p["id"],
                    "available": (PDF / (p["id"] + ".pdf")).is_file(),
                }
            )
        return {"saved": saved}
