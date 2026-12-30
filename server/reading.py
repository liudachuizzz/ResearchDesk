"""Read prose in column order, keeping page coordinates and non-prose intact."""

import functools
import re
import statistics
from collections import Counter
from pathlib import Path

import pdfplumber
from pdfplumber.utils import extract_words

from . import store

BLOB = re.compile(r"[A-Za-z0-9+/=_-]{180,}")
LIGATURES = str.maketrans(
    {"ﬁ": "fi", "ﬂ": "fl", "ﬀ": "ff", "ﬃ": "ffi", "ﬄ": "ffl", "\x00": "", "\xad": ""}
)
CAPTION = re.compile(
    r"^(?:Figure|Fig\.?|Table|Algorithm|Listing|图|表)\s*[A-Z]?\d+[\s.:：]", re.I
)
TITLE = re.compile(
    r"^(?:abstract|introduction|references|acknowledge?ments?|conclusion|limitations|related work|appendix|discussion|摘要|参考文献)$",
    re.I,
)
REFERENCE = re.compile(r"^(?:references|bibliography|参考文献)$", re.I)
APPENDIX = re.compile(r"^(?:[A-Z]\.?\s+[A-Z]|appendix|附录)")
NUMBER_ROW = re.compile(r"(?:^|\s)[+-]?\d+(?:\.\d+)?%?\b")
LOWER = re.compile(r"[a-z]{3,}")
MATH = re.compile(r"[=∈∑√∏∂∞∫⊕≤≥⋅∇⇔→∥⊗∣∼∝⊙∧∨≈≠]")


def clean_text(text):
    if "<latexit" in text.lower():
        text = re.sub(r"<latexit\b[^>]*>[\s\S]*?</latexit>", "", text, flags=re.I)
    text = BLOB.sub("", text).translate(LIGATURES)
    return re.sub(r"(?<=[a-z])-\s*\n(?=[a-z])", "", text).strip()


def rows_of(page):
    # Ignore invisible text from equations saved with embedded LaTeXiT payloads.
    chars = [
        c
        for c in page.chars
        if 3.0 <= c["size"] <= 90
        and c["upright"]
        and c["x1"] > 0
        and c["x0"] < page.width
        and 0 < c["bottom"] <= page.height + 1
    ]
    if not chars:
        return [], 10
    # Some TeX symbol fonts report a descender almost a whole em below the baseline.
    for i, c in enumerate(chars):
        if "matrix" in c and c["size"] > 0 and "CMSY" in c["fontname"]:
            offset = c["matrix"][5] - c["y0"] - 0.25 * c["size"]
            if 0.4 * c["size"] < offset < c["size"]:
                chars[i] = {
                    **c,
                    "top": c["top"] - offset,
                    "bottom": c["bottom"] - offset,
                    "doctop": c["doctop"] - offset,
                }
    normal = Counter(
        round(c["size"], 1) for c in chars if c["size"] >= 8 and c["text"].isalpha()
    ).most_common(1)
    body = normal[0][0] if normal else 10
    words = extract_words(chars, x_tolerance=1.5, y_tolerance=2.6, return_chars=True)
    for w in words:
        w["mid"] = (w["top"] + w["bottom"]) / 2
    rows = []
    for word in sorted(words, key=lambda w: w["mid"]):
        if not rows or word["mid"] - rows[-1][0]["mid"] > min(body * 0.5, 5):
            rows.append([])
        rows[-1].append(word)
    return [sorted(row, key=lambda w: w["x0"]) for row in rows], body


TEX_FACE = re.compile(
    r"(?:^|\+)(?:CM(?:MI|R|BX|SY|EX|S[LS]|TI)\w*\d+|MS[AB]M\d+|Math\w+|STIX\w*Math)",
    re.I,
)
EQUATION_END = re.compile(r"\s\(\d{1,3}[a-z]?\)\s*$", re.I)


def typeset(words, body):
    """Use TeX glyph baselines to retain inline subscripts, including nested dimensions."""
    glyphs = sorted((g for w in words for g in w["chars"]), key=lambda g: g["x0"])
    if (
        not all("matrix" in c for c in glyphs)
        or min(c["size"] for c in glyphs) >= body * 0.86
    ):
        return " ".join(w["text"] for w in words)
    normal = [c["matrix"][5] for c in glyphs if c["size"] >= body * 0.94]
    if not normal:
        return " ".join(w["text"] for w in words)
    base = statistics.median(normal)
    text = []
    scripts = {}
    prev = None
    nested = None

    def flush():
        for op, chars in scripts.items():
            content = "".join(chars)
            text.append(op + (content if len(content) == 1 else "{" + content + "}"))
        scripts.clear()

    for c in glyphs:
        glyph = c["text"]
        dy = c["matrix"][5] - base
        gap = c["x0"] - prev["x1"] if prev else 0
        if (
            prev
            and 0.42 * body <= c["size"] < 0.86 * body
            and abs(dy) > 0.095 * body
            and -body * 1.6 < gap < body * 0.24
            and (
                scripts
                or TEX_FACE.search(c["fontname"])
                or TEX_FACE.search(prev["fontname"])
            )
        ):
            if nested and c["size"] < 0.66 * body and abs(dy - nested[1]) > 1.0:
                scripts[nested[0]].append(("_" if dy < nested[1] else "^") + glyph)
            else:
                op = "^" if dy > 0 else "_"
                scripts.setdefault(op, []).append(glyph)
                nested = (op, dy)
        else:
            flush()
            nested = None
            if gap > max(0.13 * body, 1.2):
                text.append(" ")
            text.append(glyph)
        prev = c
    flush()
    return "".join(text)


def line_of(words, col):
    chars = [ch for w in words for ch in w["chars"]]
    font = statistics.median(c["size"] for c in chars)
    math_count = sum(bool(TEX_FACE.search(c["fontname"])) for c in chars)
    prose = "".join(
        c["text"]
        if not TEX_FACE.search(c["fontname"]) and c["size"] > font * 0.85
        else " "
        for c in chars
    )
    text = clean_text(
        typeset(words, font) if math_count else " ".join(w["text"] for w in words)
    )
    text = re.sub(r"\s+([,.;:!?)])", r"\1", text)
    return {
        "s": text,
        "l": min(w["x0"] for w in words),
        "r": max(w["x1"] for w in words),
        "t": min(w["top"] for w in words),
        "b": max(w["bottom"] for w in words),
        "font": font,
        "_words": words,
        "math_only": math_count >= len(chars) * 0.46
        and not LOWER.search(prose)
        and (
            math_count < len(chars)
            or len(LOWER.findall(text)) < 5
            or MATH.search(text) is not None
        ),
        "has_prose": bool(math_count and LOWER.search(prose)),
        "bold": sum("bold" in c["fontname"].lower() for c in chars) > len(chars) * 0.6,
        "strong": sum(
            bool(re.search("bold|[-+]medi(?:um)?$", c["fontname"], re.I)) for c in chars
        )
        > len(chars) * 0.6,
        "col": col,
    }


def gutter(rows, width, body):
    # Use whitespace between actual words, not a hard-coded half-page cut.
    votes = Counter()
    for row in rows:
        if sum(len(w["text"]) for w in row) < 26:
            continue
        for i in range(1, len(row)):
            left, right = row[i - 1]["x1"], row[i]["x0"]
            if right - left < body * 0.82:
                continue
            if left < width * 0.31 or right > width * 0.69:
                continue
            if not all(
                sum(len(w["text"]) for w in side) >= 10 for side in (row[:i], row[i:])
            ):
                continue
            for x in range(
                round(max(width * 0.42, left + 3)), round(min(width * 0.58, right - 3))
            ):
                votes[x] += 1
    if votes and max(votes.values()) >= 3:
        return max(votes, key=lambda x: (votes[x], -abs(x - width / 2)))
    # Baselines can differ between columns, e.g. a caption opposite a paragraph.
    left = sum(
        r[0]["x0"] < 0.28 * width and 0.4 * width < r[-1]["x1"] < width * 0.495
        for r in rows
    )
    right = sum(
        width * 0.505 < r[0]["x0"] < 0.59 * width and r[-1]["x1"] > width * 0.72
        for r in rows
    )
    if min(left, right) >= 4:
        return width / 2
    return None


def classify(line, body, w, h, page):
    if line.get("front"):
        return line["front"]
    text = line["s"].strip()
    if re.search(r"[\x01-\x08\x0b\x0e-\x1f]", text) or re.search(r"[𝒖𝑢]\s*[𝟏-𝟗]", text):
        return "figure"
    if line.get("table"):
        return "table"
    if line.get("diagram"):
        return "figure"
    size = line["font"]
    letters = len(LOWER.findall(text))
    if CAPTION.match(text):
        return "caption"
    if (line["b"] > h * 0.94 or line["t"] < h * 0.054) and (
        size < body * 0.94
        or len(text) < 9
        or re.match(r"^(Proceedings|Findings|Transactions|IEEE|©)", text, re.I)
    ):
        return "metadata"
    if (
        page == 1
        and line["t"] < h * 0.27
        and line["col"] == 0
        and size > body * 1.13
        and (line["bold"] or size > 12.5)
    ):
        return "heading"
    if TITLE.match(text) or (
        line["bold"] and len(text) < 105 and letters > 0 and size >= body * 0.97
    ):
        return "heading"
    if (
        re.match(r"^\d+(?:\.\d+){0,3}\s+[A-Z][\w -]+$", text)
        and size >= body
        and len(text) < 70
    ):
        return "heading"
    if line.get("math_only"):
        return "formula"
    if (
        "@" in text
        or re.fullmatch(r"[\d -]+", text)
        or re.match(r"^\d*https?://", text)
    ):
        return "metadata"
    if len(NUMBER_ROW.findall(text)) >= 3 and letters < 5:
        return "table"
    if size < body * 0.74 and letters < 8:
        return "figure"
    if (EQUATION_END.search(text) and MATH.search(text)) or (
        re.match(r"^(?:[+−]|cos\(|sin\(|exp\(|log\()", text)
        and letters < 3
        and re.search(r"[()=∈∑]", text)
    ):
        return "formula"
    if line.get("has_prose") and letters:
        return "text"
    if (MATH.search(text) and letters < 3) or (
        letters == 0
        and not re.search(r"[\u4e00-\u9fff]", text)
        and len(text.split()) < 7
    ):
        return "formula"
    return "text"


def table_regions(page, rows):
    # Match repeated horizontal rules. A single footer rule is insufficient.
    borders = {}
    for mark in (*page.lines, *page.rects):
        if mark["width"] < page.width * 0.22 or mark["height"] > 2.5:
            continue
        x = round(mark["x0"] / 3) * 3
        end = round(mark["x1"] / 3) * 3
        borders.setdefault((x, end), set()).add(round(mark["top"]))
    areas = []
    for (x, end), ys in borders.items():
        if len(ys) < 3:
            continue
        bounds = sorted(ys)
        for top, bottom in zip(bounds, bounds[1:]):
            if bottom - top > page.height * 0.42:
                continue
            content = [
                " ".join(
                    w["text"]
                    for w in row
                    if x - 4 <= w["x0"] <= end + 4 and top <= w["mid"] <= bottom
                )
                for row in rows
            ]
            if any(CAPTION.match(s) or len(LOWER.findall(s)) >= 10 for s in content):
                continue
            areas.append((x, top, end, bottom))
    return areas


def first_page_header(rows, width, height, body):
    """Find the full-width title and the byline before splitting body columns."""
    top = {}
    for i, row in enumerate(rows):
        if row[0]["mid"] > height * 0.48:
            break
        top[i] = line_of(row, 0)
    candidates = [
        i
        for i, line in top.items()
        if line["t"] < height * 0.32
        and line["font"] >= max(12, body * 1.12)
        and len(line["s"]) >= 12
        and line["r"] - line["l"] >= width * 0.29
        and not re.search(
            r"@|https?://|www\.|ISSN|IEEE TRANSACTIONS|journal homepage|contents lists",
            line["s"],
            re.I,
        )
    ]
    if not candidates:
        return {}
    first = candidates[0]
    # A journal masthead often uses a larger font than the paper's title.
    for i in candidates[1:]:
        if any(
            re.search(
                r"journal homepage|www\.|contents lists|sciencedirect",
                top[j]["s"],
                re.I,
            )
            for j in range(first + 1, i)
        ):
            first = i
            break
    roles = {i: "metadata" for i in range(first)}
    roles[first] = "heading"
    last = first
    while last + 1 in top:
        current = top[last + 1]
        if (
            abs(current["font"] - top[first]["font"]) > 0.9
            or current["t"] - top[last]["b"] > current["font"] * 0.72
            or "@" in current["s"]
        ):
            break
        last += 1
        roles[last] = "heading"
    # A clearly marked abstract gives a physical boundary even when a byline
    # has several columns or an address wraps between rows.
    for i in range(last + 1, len(top)):
        compact = re.sub(r"\s", "", top[i]["s"]).lower()
        if compact.startswith(("abstract", "摘要", "articleinfo")):
            roles.update({j: "metadata" for j in range(last + 1, i)})
            return roles
        if CAPTION.match(top[i]["s"]) or compact.startswith(
            ("keywords", "introduction")
        ):
            break
    # Recognize author names even without a separate abstract heading.
    # An affiliation, list of names or contact address gives a much stronger
    # signal than a short line alone (which could be the opening paragraph).
    for i in range(last + 1, len(top)):
        line = top[i]
        text = line["s"]
        compact = re.sub(r"\s", "", text).lower()
        if (
            compact.startswith(
                (
                    "abstract",
                    "摘要",
                    "articleinfo",
                    "keywords",
                    "introduction",
                    "indexterms",
                )
            )
            or re.match(r"^(?:\d+\.?\s+|[IVX]+\. )\w+", text)
            and not re.search("school|university|department|institute", text, re.I)
            or CAPTION.match(text)
            or line["t"] - top[i - 1]["b"] > height * 0.085
        ):
            break
        tokens = re.findall(r"[A-Za-zÀ-ž]+", text)
        names = (
            len(tokens) >= 2
            and sum(word[0].isupper() for word in tokens) / len(tokens) >= 0.65
        )
        affiliation = bool(
            re.search(
                r"@|\b(?:university|institute|department|school|laboratory|faculty|college|academia|laboratories|correspondence|authors?)\b",
                text,
                re.I,
            )
        )
        if not (
            affiliation
            or names
            or (i > last + 1 and len(tokens) < 5 and line["font"] < body)
        ):
            break
        roles[i] = "metadata"
    return roles


def reading_order(rows, width, body, areas=(), first_height=None):
    mid = gutter(rows, width, body)
    front = first_page_header(rows, width, first_height, body) if first_height else {}

    def make(row, col):
        out = line_of(row, col)
        out["table"] = any(
            x - 6 <= out["l"]
            and out["r"] <= e + 6
            and t <= (out["t"] + out["b"]) / 2 <= b
            for x, t, e, b in areas
        )
        return out

    def header(i, row):
        if (
            front[i] == "heading"
            and len(row) > 1
            and row[0]["text"] == "OPEN"
            and row[1]["x0"] - row[0]["x1"] > body
        ):
            row = row[1:]
        return {**make(row, 0), "front": front[i]}

    if not mid:
        return [
            header(i, row) if i in front else make(row, 0) for i, row in enumerate(rows)
        ]
    out, left, right = [], [], []

    def flush():
        out.extend(left)
        out.extend(right)
        left.clear()
        right.clear()

    diagram = set()
    for idx, row in enumerate(rows):
        s = " ".join(w["text"] for w in row)
        if not (
            CAPTION.match(s)
            and re.match("^(Fig|图)", s, re.I)
            and row[0]["x0"] < mid < row[-1]["x1"]
        ):
            continue
        if any(
            j["x0"] > mid and i["x1"] < mid and j["x0"] - i["x1"] > body
            for i, j in zip(row, row[1:])
        ):
            continue
        group = []
        for j in range(idx - 1, -1, -1):
            text = " ".join(w["text"] for w in rows[j])
            if (
                len(text) > 100
                or len(LOWER.findall(text)) >= 12
                or CAPTION.match(text)
                or rows[j + 1][0]["mid"] - rows[j][0]["mid"] > 65
            ):
                break
            group.append(j)
        if len(group) > 3:
            diagram.update(group)
    for i, row in enumerate(rows):
        if i in front:
            flush()
            out.append(header(i, row))
            continue
        if i in diagram:
            flush()
            out.append({**line_of(row, 0), "diagram": True})
            continue
        a = [w for w in row if (w["x0"] + w["x1"]) * 0.5 < mid]
        b = row[len(a) :]
        wide = any(
            x < mid - 50 and e > mid + 50 and t <= row[0]["mid"] <= bottom
            for x, t, e, bottom in areas
        )
        if wide or (a and b and b[0]["x0"] - a[-1]["x1"] < body * 0.78):
            flush()
            out.append(make(row, 0))
        else:
            if a:
                left.append(make(a, 1))
            if b:
                right.append(make(b, 2))
    flush()
    return out


def attach_scripts(lines, body):
    # Tiny formula fragments can fall into a separate row when the other column
    # uses a different baseline. Reattach only to overlapping prose in this column.
    # The opposite column can split a single baseline into separate rows
    # (bold run + bullet or math + prose). Reunite the interleaved words first.
    joined = []
    for line in lines:
        prev = joined[-1] if joined else None
        if (
            prev
            and prev["col"] == line["col"]
            and all(
                row.get("_words")
                and not row.get("diagram")
                and not row.get("table")
                and row["font"] > body * 0.79
                for row in (line, prev)
            )
            and abs(prev["t"] - line["t"]) < body * 0.18
            and abs(prev["b"] - line["b"]) < body * 0.25
            and min(prev["r"], line["r"]) - max(prev["l"], line["l"]) > body
        ):
            joined[-1] = line_of(
                sorted(prev["_words"] + line["_words"], key=lambda w: w["x0"]),
                line["col"],
            )
        else:
            joined.append(line)
    lines = joined
    dropped = set()
    for index, frag in enumerate(lines):
        if (
            not (
                frag.get("math_only")
                or (
                    frag.get("has_prose")
                    and frag["font"] < body * 0.86
                    and len(frag["s"]) < 12
                )
            )
            or len(frag["s"]) > 18
            or frag.get("table")
            or frag.get("diagram")
            or EQUATION_END.search(frag["s"])
            or re.search(r"[=∑∫+]", frag["s"])
        ):
            continue
        choices = []
        for j in (index - 1, index + 1):
            if j < 0 or j >= len(lines) or j in dropped:
                continue
            line = lines[j]
            if (
                line["col"] != frag["col"]
                or line.get("table")
                or line.get("diagram")
                or line.get("math_only")
                or not LOWER.search(line["s"])
                or not line.get("_words")
                or frag["l"] < line["l"] - body
                or frag["r"] > line["r"] + body
            ):
                continue
            delta = abs((frag["t"] + frag["b"]) - (line["t"] + line["b"])) / 2
            if delta <= body * (0.72 if frag["font"] < body * 0.86 else 0.55):
                choices.append((delta, j))
        if choices:
            _, j = min(choices)
            combined = sorted(
                lines[j]["_words"] + frag["_words"], key=lambda x: x["x0"]
            )
            lines[j] = line_of(combined, frag["col"])
            dropped.add(index)
    return [line for i, line in enumerate(lines) if i not in dropped]


def group_lines(lines, width, height, body, page_num, refs):
    lines = attach_scripts(list(lines), body)
    blocks = []
    regions = {}
    # Estimate regular column margins from prose, ignoring small annotations.
    for col in (0, 1, 2):
        sample = [
            a
            for a in lines
            if a["col"] == col and a["font"] > body * 0.83 and len(a["s"]) >= 25
        ]
        if sample:
            regions[col] = (
                statistics.median(a["l"] for a in sample),
                max(a["r"] for a in sample),
            )
    for line in lines:
        if not line["s"]:
            continue
        col = line["col"]
        margin, end = regions.get(col, (line["l"], line["r"]))
        k = classify(line, body, width, height, page_num)
        if REFERENCE.fullmatch(line["s"]):
            refs = True
        elif refs and (
            (
                APPENDIX.match(line["s"])
                or re.match(
                    r"(?i)^(?:supplementary|additional information|acknowledge?ments|author contributions|biographies)\b",
                    line["s"],
                )
            )
            and (line["strong"] or line["font"] > body)
        ):
            refs = False
        if refs:
            k = "reference"
        prev = blocks[-1] if blocks else None
        last = prev["lines"][-1] if prev else None
        if (
            last
            and col == last["col"]
            and prev["kind"] == "formula"
            and k == "metadata"
            and re.fullmatch(r"[\d.]+", line["s"])
            and abs(line["t"] - last["b"]) <= body * 0.5
            and line["t"] < height * 0.93
        ):
            k = "formula"
        if (
            last
            and prev["kind"] == "caption"
            and last["col"] == 0
            and col == 1
            and k == "text"
            and abs(last["font"] - line["font"]) < 0.84
            and abs(line["t"] - last["b"]) < body * 0.5
        ):
            prev["lines"].append(line)
            continue
        if last and last["col"] == col:
            gap = line["t"] - last["b"]
            related = -body * 0.6 <= gap <= body * 0.7
            if (
                prev["kind"] == "caption"
                and k == "text"
                and related
                and abs(line["font"] - last["font"]) < 0.9
            ):
                k = "caption"
            if (
                k == "text"
                and prev["kind"] == "text"
                and last["font"] - line["font"] > 2
                and line["font"] < body * 0.78
            ):
                k = "figure"
            indent = (
                margin + body * 0.48 < line["l"] < margin + body * 2.3
                and abs(last["l"] - margin) < body * 0.5
            )
            is_new = (
                gap > body * 0.51
                or abs(line["font"] - last["font"]) > 1.1
                or re.match(r"^[•▪◦]", line["s"])
                or (
                    re.search(r"[.)?!。]$", last["s"])
                    and (end - last["r"] > body * 1.9 or indent)
                )
            )
            if (
                related
                and k == prev["kind"]
                and (
                    not is_new
                    or k in {"table", "figure", "metadata", "reference", "formula"}
                )
                and (k != "caption" or not CAPTION.match(line["s"]))
            ):
                prev["lines"].append(line)
                continue
        blocks.append({"kind": k, "lines": [line]})
    # If title typography was ambiguous, use the abstract as a fallback boundary.
    end_authors = next(
        (
            i
            for i, x in enumerate(blocks)
            if x["lines"][0]["s"].lower().startswith(("abstract", "摘要"))
        ),
        None,
    )
    if (
        page_num == 1
        and end_authors is not None
        and not any(x["lines"][0].get("front") for x in blocks)
    ):
        for i, block in enumerate(blocks[:end_authors]):
            if i and block["kind"] != "heading":
                block["kind"] = "metadata"
    # Diagram labels adjacent to a figure caption usually have different font sizes.
    for i, group in enumerate(blocks):
        if group["kind"] != "caption" or not re.match(
            r"(?i)^(fig|图)", group["lines"][0]["s"]
        ):
            continue
        first = group["lines"][0]
        for j in range(i - 1, -1, -1):
            other = blocks[j]
            if (
                other["lines"][0].get("front")
                or other["lines"][0]["col"] != first["col"]
                or other["kind"]
                in (
                    "heading",
                    "table",
                    "caption",
                    "reference",
                )
            ):
                break
            if (
                other["kind"] == "text"
                and sum(len(a["s"]) for a in other["lines"]) >= 75
            ):
                break
            if first["t"] - other["lines"][-1]["b"] > height * 0.08:
                break
            other["kind"] = "figure"
            first = other["lines"][0]
    collapsed = []
    for item in blocks:
        last = collapsed[-1] if collapsed else None
        if (
            last
            and item["kind"] in ("figure", "table", "metadata", "formula")
            and last["kind"] == item["kind"]
            and last["lines"][0]["col"] == item["lines"][0]["col"]
            and abs(item["lines"][0]["t"] - last["lines"][-1]["b"]) < height * 0.058
        ):
            last["lines"].extend(item["lines"])
        else:
            collapsed.append(item)
    result = []
    for group in collapsed:
        ls = group["lines"]
        left, t = max(0, min(a["l"] for a in ls)), max(0, min(a["t"] for a in ls))
        r, b = min(width, max(a["r"] for a in ls)), min(height, max(a["b"] for a in ls))
        if r <= left or b <= t:
            continue
        box = [
            round(x, 6)
            for x in (left / width, t / height, (r - left) / width, (b - t) / height)
        ]
        text = "\n".join(a["s"] for a in ls)
        if group["kind"] in {"heading", "caption", "text"}:
            text = join_wraps(text)
        result.append(
            {
                "source": text,
                "kind": group["kind"],
                "box": box,
                "font": round(ls[0]["font"], 2),
            }
        )
    return result


def join_wraps(text):
    # Preserve meaningful compound terms even when broken at the line end.
    text = re.sub(
        r"(end|state|text|time|low|high|fine|cross|two|one|pair|multi|intra|inter|pre|word|graph|sufficient|large|task)-\n(?=[a-z])",
        r"\1-",
        text,
        flags=re.I,
    )
    text = re.sub(r"(?<=[a-z])-\n(?=[a-z])", "", text)
    text = re.sub(r"\bF[\s_]+1\b", "F1", text)
    return re.sub(r"\s+", " ", text).strip()


@functools.lru_cache(maxsize=30)
def positioned(filename, changed, page_num, refs):
    with pdfplumber.open(Path(filename), pages=[page_num]) as doc:
        page = doc.pages[0]
        rows, body = rows_of(page)
        return group_lines(
            reading_order(
                rows,
                page.width,
                body,
                table_regions(page, rows),
                page.height if page_num == 1 else None,
            ),
            page.width,
            page.height,
            body,
            page_num,
            refs,
        )


def fallback(text):
    out = []
    for paragraph in re.split(r"\n\s*\n", clean_text(text)):
        lines = paragraph.splitlines()
        while lines:
            size = 1
            while size < len(lines) and sum(map(len, lines[:size])) < 850:
                size += 1
            value = join_wraps("\n".join(lines[:size]))
            if value:
                out.append({"kind": "text", "source": value})
            lines = lines[size:]
    return out


def bibliography_continues(key, path, stamp, num):
    # Re-read only the reference section. The cached page layout knows where
    # a bold appendix heading resumes normal prose, even mid-page.
    if num <= 1:
        return False
    with store.db() as db:
        row = db.execute(
            """SELECT number,body FROM pages WHERE paper=? AND number<?
          AND (instr(lower(body),'references') OR instr(lower(body),'bibliography') OR instr(body,'参考文献'))
          ORDER BY number DESC""",
            (key, num),
        )
        first = next(
            (
                n
                for n, body in row
                if re.search(r"(?im)^\s*(?:references|bibliography|参考文献)\s*$", body)
            ),
            None,
        )
    if not first:
        return False
    refs = False
    for n in range(first, num):
        prior = positioned(str(path), stamp, n, refs)
        if not prior or prior[-1]["kind"] != "reference":
            return False
        refs = True
    return refs


def parts(key, num):
    store.paper(key)
    page = store.page_text(key, num)
    store.require(page, "页码无效")
    text = page[0]["text"]
    items = []
    path = store.PDF / (key + ".pdf")
    if path.is_file() and not store.get(f"ocr:{key}:{num}"):
        try:
            stamp = path.stat().st_mtime_ns
            refs = bibliography_continues(key, path, stamp, num)
            items = positioned(str(path), stamp, num, refs)
        except Exception:
            # Broken glyph tables can still have a usable plain text index.
            pass
    if not items or sum(len(x["source"]) for x in items) < len(text) * 0.45:
        items = fallback(text)
    store.require(items, "未识别到原文，请先对扫描页执行 OCR")
    return [
        {
            **part,
            "id": f"b{i + 1}",
            "translate": part["kind"] in ("heading", "text", "caption"),
        }
        for i, part in enumerate(items)
    ]
