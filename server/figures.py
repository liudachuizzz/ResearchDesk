"""Locate diagram text without changing the paper, its index or the model's coordinates.

PDF coordinates are converted to the rendered page once. Only normalized boxes,
plain text and sampled colours are stored. Optional crops stay in a small, process-local analysis cache.
"""

import io
import math
import re
import statistics
import subprocess
from collections import Counter
from functools import lru_cache
from pathlib import Path

import pdfplumber

from . import ocr, reading, store

VERSION = 2
MAX_CROPS = 4
MAX_LABELS = 240
WORD = re.compile(r"[a-zA-Z]{3,}")
# Keep identifiers, symbols, math and numbered arrows even in dialogue bubbles.
IDENTIFIER = re.compile(r"^(?:[A-Z\d_\-]{2,}|[A-Z]*[a-z]+[A-Z][a-zA-Z]+|[A-Za-z]+\d+)$")


def extent(items):
    return (
        min(x[0] for x in items),
        min(x[1] for x in items),
        max(x[2] for x in items),
        max(x[3] for x in items),
    )


def bounds(word):
    return word["x0"], word["top"], word["x1"], word["bottom"]


def box(area, size):
    x, y, r, b = area
    w, h = size
    return [round(v, 6) for v in (x / w, y / h, (r - x) / w, (b - y) / h)]


def coords(block, size):
    x, y, w, h = block["box"]
    return x * size[0], y * size[1], (x + w) * size[0], (y + h) * size[1]


def within(a, b, pad=0):
    return (
        b[0] - pad <= (a[0] + a[2]) / 2 <= b[2] + pad
        and b[1] - pad <= (a[1] + a[3]) / 2 <= b[3] + pad
    )


def overlap(a, b):
    area = max(0, min(a[2], b[2]) - max(a[0], b[0])) * max(
        0, min(a[3], b[3]) - max(a[1], b[1])
    )
    return area / max(1e-9, (a[2] - a[0]) * (a[3] - a[1]))


def regions(items, page):
    """Expand a protected figure to include interleaved labels, never across columns of prose."""
    size = (float(page.width), float(page.height))
    groups = []
    protected = [x for x in items if x.get("box") and x["kind"] == "figure"]
    captions = [
        x
        for x in items
        if x.get("box")
        and x["kind"] == "caption"
        and re.match(r"(?i)^(fig|图)", x["source"])
    ]
    for cap in captions:
        a, t, r, _ = coords(cap, size)
        left, right = (
            (0, size[0])
            if a < size[0] * 0.49 < r
            else (0, size[0] / 2)
            if r < size[0] * 0.51
            else (size[0] / 2, size[0])
        )
        above = []
        for part in items:
            if not part.get("box") or part["kind"] in ("reference", "table"):
                continue
            rect = coords(part, size)
            if left <= (rect[0] + rect[2]) / 2 <= right and rect[3] < t + 0.2:
                above.append((rect, part))
        start = t
        candidates = []
        for rect, part in sorted(above, key=lambda pair: -pair[0][3]):
            if start - rect[3] > size[1] * 0.075:
                break
            if part["kind"] not in ("figure", "formula") and (
                part["kind"] in ("caption", "heading")
                or part.get("font", 10) > 9.35
                or len(part["source"]) > 220
            ):
                break
            candidates.append((rect, part))
            start = min(start, rect[1])
        if not candidates or not any(x["kind"] == "figure" for _, x in candidates):
            continue
        region = extent([rect for rect, _ in candidates])
        # Body extraction intentionally ignores sideways text. Include the
        # caption's horizontal extent so leftmost vertical nodes are not lost.
        groups.append(
            (
                min(region[0], max(left, a)),
                region[1],
                max(region[2], min(right, r)),
                region[3],
            )
        )
        for _, part in candidates:
            if part["kind"] == "text":
                part.update(kind="figure", translate=False)
    for b in protected:
        rect = coords(b, size)
        if not any(within(rect, area) for area in groups) and rect[3] - rect[1] > 10:
            groups.append(rect)
    return groups


def palette(sample, area, refine=False):
    """Estimate ink separately from the surrounding fill. Keep borders out of the mask."""
    import numpy as np

    w, h = sample.size
    left, t, r, b = (round(v) for v in area)
    left, t, r, b = max(left, 0), max(t, 0), min(r, w), min(b, h)
    if r <= left or b <= t or (r - left) * (b - t) > 1500000:
        return None
    patch = sample.crop((left, t, r, b))
    swatches = patch.getcolors(4096)
    if not swatches:
        patch.thumbnail((80, 36))
        swatches = patch.getcolors(4096)
    bg = max(swatches)[1]
    pixels = np.asarray(sample.crop((left, t, r, b))).astype("int16")
    delta = np.max(np.abs(pixels - np.array(bg, dtype="int16")), axis=2)
    mark = delta > 60
    if not mark.any() or mark.mean() > 0.77:
        return None
    ink = tuple(int(v) for v in pixels.reshape(-1, 3)[int(delta.argmax())])
    if refine:
        # OCR sometimes includes the edge of a box or a vertical divider.
        mark &= delta >= min(125, max(55, delta.max() * 0.5))
        if sum(bg) > 420:
            mark &= pixels.mean(axis=2) < (sum(bg) / 3 - 35)
        mark[mark.mean(axis=1) > 0.92, :] = False
        mark[:, mark.mean(axis=0) > 0.96] = False
        rows, cols = np.nonzero(mark)
        if not len(rows):
            return None
        left, t, r, b = (
            left + int(cols.min()),
            t + int(rows.min()),
            left + int(cols.max()) + 1,
            t + int(rows.max()) + 1,
        )
    return (left, t, r, b), bg, ink


def meaningful(s):
    if (
        not WORD.search(s)
        or IDENTIFIER.fullmatch(s.strip("[]{}()!.,:"))
        or "@" in s
        or "://" in s
    ):
        return False
    return not bool(re.fullmatch(r"(?:[A-Z][a-z]+ ){1,2}[A-Z][a-z]+:", s))


def line_groups(words):
    """Split physical lines again at gaps between boxes, even on a shared baseline."""
    rows = []
    for w in sorted(words, key=lambda v: (v["mid"], v["x0"])):
        if (
            not rows
            or w["mid"] - rows[-1][0]["mid"] > max(w["em"], rows[-1][0]["em"]) * 0.43
        ):
            rows.append([])
        rows[-1].append(w)
    for row in rows:
        group = []
        for w in sorted(row, key=lambda v: v["x0"]):
            text = w["text"]
            separate = group and (
                w["x0"] - group[-1]["x1"]
                > max(w["em"], group[-1]["em"])
                * (
                    1.85
                    if group[-1]["text"].endswith(("'", "’"))
                    else 1.22
                    if w.get("ocr")
                    and (len(group) > 3 or re.fullmatch("[A-Z]{2,3}", text))
                    else 0.84
                    if w.get("ocr") or w.get("mono")
                    else 0.60
                )
                or abs(w["em"] - group[-1]["em"])
                > max(w["em"], group[-1]["em"]) * (0.65 if w.get("ocr") else 0.36)
                or re.fullmatch(r"\(?[a-z]\)", text)
                or (
                    w.get("ocr")
                    and group[-1].get("ocr")
                    and w.get("confidence", 100) < 55
                    and len(text) > 2
                )
            )
            if separate:
                yield group
                group = []
            if (
                text
                and (
                    re.search("[A-Za-z0-9]", text)
                    or re.search(r"[\u4e00-\u9fff]", text)
                )
                and not (
                    re.fullmatch(
                        r"[\[(][uU0-9][^A-Za-z\s]{0,5}[\])]|[𝑨-𝟿]+|\([a-z]\)", text
                    )
                    or re.search(r"[=∈∑√∏⊕≤≥]", text)
                )
            ):
                group.append(w)
            elif group:
                yield group
                group = []
        if group:
            yield group


def colored_underlines(sample, masks):
    """Preserve narrow, solid rules on highlighted spans of text."""
    import numpy as np

    for (x, y, right, bottom), background in masks:
        w, h = right - x, bottom - y
        if max(background) - min(background) < 20 or w <= 1.9 * h:
            continue
        rgb = np.asarray(sample.crop((x, y, right, bottom)))
        lines = np.flatnonzero((rgb.max(axis=2) < 80).mean(axis=1) > 0.92)
        if len(lines) and lines[0] > h * 0.65 and lines[-1] - lines[0] < h * 0.22:
            yield box(
                (x, y + int(lines[0]), right, y + int(lines[-1]) + 1), sample.size
            )


def label(group, sample, page_width, kind):
    raw = any(w.get("ocr") for w in group)
    if raw:
        while group and group[0]["confidence"] < 52:
            group = group[1:]
        while group and group[-1]["confidence"] < 52:
            group = group[:-1]
        if not group:
            return None
    text = re.sub(
        r"(['’]) (m|ve|d|ll|re|s)\b",
        r"\1\2",
        " ".join(w["text"] for w in group).strip(),
    )
    if not meaningful(text) or len(text) > 550:
        return None
    if kind == "cell" and (len(group) > 8 or re.search(r"\d[.,]\d", text)):
        return None
    masks = []
    inks = []
    sx = sample.width / page_width
    for w in group:
        measured = palette(sample, bounds(w), refine=raw)
        if measured is None:
            continue
        area, bg, ink = measured
        if (area[3] - area[1]) < sx * 1.35:
            continue
        if (
            masks
            and masks[-1][1] == bg
            and area[0] - masks[-1][0][2] < w["em"] * (0.47 if raw else 0.9)
        ):
            masks[-1] = (extent([masks[-1][0], area]), bg)
        else:
            masks.append((area, bg))
        inks.append(ink)
    if not masks:
        return None
    area = extent([m[0] for m in masks])
    if raw and len({bg for _, bg in masks}) == 1 and len(group) > 1:
        masks = [(area, masks[0][1])]
    height = (area[3] - area[1]) / sx
    if not 1.7 <= height <= 40 or area[2] - area[0] < 6:
        return None
    if raw and len(text) < 5 and height > 14:
        return None
    rules = [] if raw else list(colored_underlines(sample, masks))
    return {
        **({"rules": rules} if rules else {}),
        "kind": kind,
        "source": text,
        "translate": True,
        "box": box(area, sample.size),
        "font": round(height * (1.3 if raw else 0.98), 2),
        "masks": [[box(rect, sample.size), list(color)] for rect, color in masks],
        "ink": list(Counter(inks).most_common(1)[0][0]),
        "origin": "ocr" if raw else "pdf",
    }


def label_suffix(item, words, page_size):
    """A sentence ending in a preposition may precede a protected model or company name."""
    if not re.search(
        r"(?i)\b(?:from|to|of|for|by|on|in|with|at|using|called)\s*$", item["source"]
    ):
        return
    x, y, _, bottom = coords(item, page_size)
    em = bottom - y
    for word in words:
        if (
            abs(word["x0"] - x) < em * 0.55
            and -0.15 * em < word["top"] - bottom < em
            and IDENTIFIER.fullmatch(word["text"].strip("[]{}()!.,:"))
            and len(word["text"]) <= 80
        ):
            item["retainedSuffix"] = word["text"]
            return


def vertical_labels(words, areas, sample, width):
    sx = sample.width / width
    groups = []
    for word in sorted(words, key=lambda w: (w["x0"], w["top"])):
        if word["upright"] or not any(within(bounds(word), area, 1) for area in areas):
            continue
        angle = -90 if word["chars"][0]["matrix"][1] < 0 else 90
        em = word["x1"] - word["x0"]
        if groups:
            last_angle, group = groups[-1]
            prev = group[-1]
            if (
                angle == last_angle
                and abs(prev["x0"] - word["x0"]) < em * 0.16
                and abs(prev["x1"] - word["x1"]) < em * 0.16
                and -0.1 * em <= word["top"] - prev["bottom"] < em * 0.55
            ):
                group.append(word)
                continue
        groups.append((angle, [word]))
    for angle, group in groups:
        text = " ".join(w["text"] for w in (group if angle < 0 else reversed(group)))
        if not meaningful(text):
            continue
        area = tuple(v * sx for v in extent([bounds(word) for word in group]))
        measured = palette(sample, area)
        if measured is None:
            continue
        rect, bg, ink = measured
        normalized = box(rect, sample.size)
        if rect[2] - rect[0] > rect[3] - rect[1]:
            continue
        yield {
            "kind": "diagram",
            "source": text,
            "translate": True,
            "box": normalized,
            "font": round((rect[2] - rect[0]) / sx, 2),
            "masks": [[normalized, list(bg)]],
            "ink": list(ink),
            "origin": "pdf",
            "rotation": angle,
        }


def row_words(words, sx, sy, dx=0, dy=0):
    for w in words:
        left, t, r, b = bounds(w)
        if b <= t or r <= left:
            continue
        yield {
            **w,
            "x0": left * sx + dx,
            "top": t * sy + dy,
            "x1": r * sx + dx,
            "bottom": b * sy + dy,
            "mid": (b + t) / 2 * sy + dy,
            "em": (b - t) * sy,
            "ocr": "confidence" in w,
        }


def dialogue_lines(labels):
    """Join line wraps within one bubble, retaining every individual line's width."""
    result = []
    for item in labels:
        if not result:
            result.append(item)
            continue
        old = result[-1]
        before = old.get("lines", [old["box"]])[-1]
        x, y, w, h = before
        a, b, c, d = item["box"]
        if (
            len(old["source"]) >= 34
            and len(old["source"]) < 460
            and abs(x - a) < 0.006
            and -0.1 * h <= b - y - h <= 0.64 * h
            and 0.7 * h < d < 1.35 * h
            and old["masks"][0][1] == item["masks"][0][1]
            and old["ink"] == item["ink"]
            and w > 0.10
        ):
            old.setdefault("lines", [old["box"]]).append(item["box"])
            old["masks"].extend(item["masks"])
            old["source"] = reading.join_wraps(old["source"] + "\n" + item["source"])
            old["box"] = box(
                extent([coords(block, (1, 1)) for block in (old, item)]), (1, 1)
            )
        else:
            result.append(item)
    return result


def bitmap_boxes(page):
    width, height = float(page.width), float(page.height)
    result = []
    for image in page.images:
        left, t, r, b = bounds(image)
        area = (max(0, left), max(0, t), min(r, width), min(b, height))
        if r - left < 80 or b - t < 32 or (r - left) * (b - t) < width * height * 0.011:
            continue
        if not any(overlap(area, old) > 0.9 for old in result):
            result.append(area)
    return sorted(result, key=lambda a: -(a[2] - a[0]) * (a[3] - a[1]))[:MAX_CROPS]


def needs_vision(image, words, labels, has_caption):
    """Avoid uploading decoration, photos and labels resolved by local OCR."""
    if sum(1 for word in words if meaningful(word["text"])) >= 2:
        uncertain = any(w["confidence"] < 80 and meaningful(w["text"]) for w in words)
        return (
            uncertain or len(labels) >= 4 or any(len(b["source"]) > 45 for b in labels)
        )
    if not has_caption or labels:
        return False
    # With no local OCR, limit fallback to captioned diagram-like images.
    sample = image.convert("L")
    sample.thumbnail((240, 240))
    hist = sample.histogram()
    buckets = sorted(sum(hist[i : i + 8]) for i in range(0, 256, 8))
    return sum(buckets[-3:]) > 0.60 * sum(buckets) and sum(hist[:120]) > 0.002 * sum(
        buckets
    )


def nearby_caption(rect, base, size):
    x, y, r, bottom = rect
    for item in base:
        if item["kind"] != "caption" or not item.get("box"):
            continue
        left, top, right, _ = coords(item, size)
        if min(r, right) > max(x, left) and -2 <= top - bottom <= size[1] * 0.085:
            return True
    return False


def crop_png(image):
    image.thumbnail((1800, 1500))
    stream = io.BytesIO()
    image.save(stream, format="PNG")
    return stream.getvalue()


def scan_paragraphs(words, sample, width):
    """Keep scan columns separate by OCR paragraph, splitting long runs at column gaps."""
    paragraphs = {}
    for word in words:
        if word["confidence"] < 50:
            continue
        paragraphs.setdefault(word["group"], []).append(word)
    for chunk in paragraphs.values():
        rect = extent([bounds(w) for w in chunk])
        text = reading.join_wraps(" ".join(w["text"] for w in chunk))
        if not meaningful(text):
            continue
        yield dict(
            kind="text",
            source=text,
            box=box(rect, sample.size),
            font=round(
                statistics.median(w["em"] for w in chunk) * width / sample.width * 1.2,
                2,
            ),
            translate=True,
            origin="scan",
        )


@lru_cache(maxsize=12)
def _analyze(filename, stamp, number, refs):
    path = Path(filename)
    raw = reading.positioned(filename, stamp, number, refs)
    base = [
        {
            **x,
            "id": f"b{i + 1}",
            "translate": x["kind"] in {"heading", "caption", "text"},
        }
        for i, x in enumerate(raw)
    ]
    labels = []
    crops = []
    with pdfplumber.open(path, pages=[number]) as doc:
        page = doc.pages[0]
        width, height = float(page.width), float(page.height)
        native = regions(base, page)
        tables = [
            coords(b, (width, height))
            for b in base
            if b["kind"] == "table" and b.get("box")
        ]
        bitmaps = bitmap_boxes(page)
        if not (native or bitmaps or tables):
            return base, [], []
        sample = ocr.render(path, number)
        sx, sy = sample.width / width, sample.height / height
        if native or tables:
            words = page.extract_words(
                x_tolerance=1.25, y_tolerance=1.6, return_chars=True
            )
            for word in words:
                word["mono"] = "courier" in word["chars"][0]["fontname"].lower()
            for kind, areas in [("diagram", native), ("cell", tables)]:
                inside = [
                    w
                    for w in words
                    if w["upright"] and any(within(bounds(w), a, 1) for a in areas)
                ]
                for group in line_groups(row_words(inside, sx, sy)):
                    item = label(group, sample, width, kind)
                    if item:
                        if kind == "diagram":
                            label_suffix(item, inside, (width, height))
                        labels.append(item)
            labels.extend(vertical_labels(words, native, sample, width))
        for rect in bitmaps:
            x, y, r, b = (round(v * scale) for v, scale in zip(rect, [sx, sy, sx, sy]))
            if x >= r or y >= b:
                continue
            scanned = (r - x) * (b - y) > 0.65 * sample.width * sample.height
            if scanned and len(page.chars) > 60:
                continue
            if any(overlap(rect, a) > 0.65 for a in native):
                continue
            image = sample.crop((x, y, r, b))
            try:
                words = list(row_words(ocr.positions(image, scanned), 1, 1, x, y))
            except (subprocess.SubprocessError, OSError, ValueError, KeyError):
                words = []
            if scanned:
                labels.extend(scan_paragraphs(words, sample, width))
                continue
            image_labels = []
            for group in line_groups(words):
                item = label(group, sample, width, "diagram")
                if item:
                    image_labels.append(item)
            labels.extend(dialogue_lines(image_labels))
            # A diagram crop can disambiguate OCR labels. Do not send full
            # scanned pages, the surrounding article or personal annotations.
            if not needs_vision(
                image, words, image_labels, nearby_caption(rect, base, (width, height))
            ):
                continue
            png = crop_png(image)
            if len(png) <= 3_000_000:
                crops.append((box(rect, (width, height)), png))
    for i, item in enumerate(labels[:MAX_LABELS]):
        item["id"] = f"g{i + 1}"
    return base, labels[:MAX_LABELS], crops


def prepare(key, number):
    store.paper(key)
    store.require(store.page_text(key, number), "页码无效")
    path = store.PDF / (key + ".pdf")
    if not path.is_file():
        return reading.parts(key, number), []
    try:
        name = str(path)
        stamp = path.stat().st_mtime_ns
        refs = reading.bibliography_continues(key, path, stamp, number)
        base, labels, crops = _analyze(name, stamp, number, refs)
    except Exception:
        return reading.parts(key, number), []
    if not (base or labels or crops):
        return reading.parts(key, number), []
    return [dict(item) for item in [*base, *labels]], crops


def vision_context(parts, crops):
    context = []
    for index, (area, _) in enumerate(crops, 1):
        left, t, w, h = area
        boxes = {}
        for item in parts:
            if item.get("origin") != "ocr":
                continue
            x, y, a, b = item["box"]
            if left <= x <= left + w and t <= y <= t + h:
                boxes[item["id"]] = [
                    round(1000 * z) for z in ((x - left) / w, (y - t) / h, a / w, b / h)
                ]
        context.append({"image": index, "label_boxes": boxes})
    return context


def additional_labels(key, number, items, crops, extra):
    """Constrain any proposed missing label to a real crop and unoccupied ink."""
    if not isinstance(extra, list) or not crops:
        return []
    accepted = []
    occupied = {b["id"] for b in items}
    next_id = 1
    sample = None
    for candidate in extra[:80]:
        if not isinstance(candidate, dict):
            continue
        index = candidate.get("image")
        source = candidate.get("source")
        target = candidate.get("target")
        bounds0 = candidate.get("box")
        if (
            type(index) is not int
            or not 1 <= index <= len(crops)
            or not isinstance(source, str)
            or not meaningful(source)
            or not isinstance(target, str)
            or not target.strip()
            or len(source) > 300
            or len(target) > 250
            or not isinstance(bounds0, list)
            or len(bounds0) != 4
            or not all(
                type(v) in (int, float) and 0 <= v <= 1000 and math.isfinite(v)
                for v in bounds0
            )
        ):
            continue
        x, y, w, h = [v / 1000 for v in bounds0]
        if (
            x + w > 1
            or y + h > 1
            or not 0.004 < w <= 0.98
            or not 0.004 < h <= 0.18
            or w * h > 0.065
        ):
            continue
        left, top, cw, ch = crops[index - 1][0]
        rect = (left + x * cw, top + y * ch, left + (x + w) * cw, top + (y + h) * ch)
        if any(
            max(overlap(rect, coords(p, (1, 1))), overlap(coords(p, (1, 1)), rect))
            > 0.26
            for p in [*items, *accepted]
            if p.get("box") and p["translate"]
        ):
            continue
        if sample is None:
            sample = ocr.render(store.PDF / (key + ".pdf"), number)
        pixel = tuple(v * m for v, m in zip(rect, sample.size * 2))
        measured = palette(sample, pixel, True)
        if not measured:
            continue
        glyphs, bg, ink = measured
        bx = box(glyphs, sample.size)
        if bx[3] > 0.032 or bx[2] < 0.005:
            continue
        while f"v{next_id}" in occupied:
            next_id += 1
        occupied.add(f"v{next_id}")
        accepted.append(
            {
                "kind": "diagram",
                "source": source,
                "target": target.strip(),
                "translate": True,
                "origin": "vision",
                "box": bx,
                "font": round(min(14, bx[3] * 900), 2),
                "masks": [[bx, list(bg)]],
                "ink": list(ink),
                "id": f"v{next_id}",
            }
        )
    return accepted
