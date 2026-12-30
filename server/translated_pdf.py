"""Compose a local reading copy. The original file in the library is never modified."""

import io
import re
import threading
from copy import copy

from fastapi import APIRouter
from fastapi.responses import Response
from pypdf import PdfReader, PdfWriter
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.cidfonts import UnicodeCIDFont
from reportlab.pdfgen.canvas import Canvas

from . import store
from .mathpdf import draw_line, draw_paragraph, layout_lines, reading_font

router = APIRouter(prefix="/api")
compose_lock = threading.RLock()
FONT = "STSong-Light"
pdfmetrics.registerFont(UnicodeCIDFont(FONT))


def fit(block, w, h):
    text = block["target"].strip()
    if w < 8 or h < 6 or len(text) > max(40, w * h / 8):
        return None
    top = min(20, block.get("font", 10.5) * 1.04)
    for step in range(44):
        size = top - step * 0.35
        if size < 5.35:
            break
        scale = size / 11
        lines = [
            line
            for p in text.splitlines()
            for line in layout_lines(p, (w - 0.5) / scale)
        ]
        height = sum(rise + depth for _, rise, depth in lines) + 2.6 * (len(lines) - 1)
        if (
            lines
            and height * scale <= h + 0.22
            and all(
                not isinstance(token, str)
                or ("$" not in token and "【公式待核】" not in token)
                for pieces, _, _ in lines
                for token, _ in pieces
            )
        ):
            return lines, scale
    return None


def overlaps(block, other):
    if other is block or not other.get("box"):
        return False
    x, y, w, h = block["box"]
    a, b, c, d = other["box"]
    return (
        min(x + w, a + c) > max(x, a) + 0.002 and min(y + h, b + d) > max(y, b) + 0.001
    )


def points(rect, width, height):
    x, y, w, h = rect
    return x * width, (1 - y - h) * height, w * width, h * height


def fill(layer, color):
    layer.setFillColorRGB(*(value / 255 for value in color))


def wrap_label(text, widths, font, size):
    # Keep text on the original lines, clear of adjacent icons and markers.
    tokens = re.findall(
        r"[A-Za-z0-9]+(?:[.'’_-][A-Za-z0-9]+)*|.[，。！？；：、）】]?", text
    )
    out = []
    for available in widths:
        line = ""
        while (
            tokens and pdfmetrics.stringWidth(line + tokens[0], font, size) <= available
        ):
            line += tokens.pop(0)
        out.append(line.strip())
        if not tokens:
            return out
    return None


def draw_masks(layer, block, width, height):
    for rect, bg in block["masks"]:
        a, b, c, d = points(rect, width, height)
        pad = 0.65 if block.get("origin") in ("ocr", "vision") else 0.16
        fill(layer, bg)
        layer.rect(a - pad, b - pad, c + pad * 2, d + 2 * pad, stroke=0, fill=1)

    for rect in block.get("rules", []):
        fill(layer, [0, 0, 0])
        layer.rect(*points(rect, width, height), stroke=0, fill=1)


def diagram_text(layer, block, width, height):
    target = re.sub(r"\s+", " ", block["target"].replace("$", "")).strip()
    if not target or target == block["source"].strip():
        return bool(target)
    x, y, w, h = points(block["box"], width, height)
    if min(w, h) < 1.5 or len(target) > max(22, w * 0.95):
        return False
    font = reading_font()
    if block.get("lines"):
        rows = [points(rect, width, height) for rect in block["lines"]]
        size = min(14, block["font"], min(r[3] for r in rows) * 1.24)
        full = pdfmetrics.stringWidth(target, font, size)
        if rows[0][2] < full <= rows[0][2] * 1.12:
            size *= rows[0][2] * 0.999 / full
        while size > 3:
            lines = wrap_label(target, [r[2] for r in rows], font, size)
            if lines:
                draw_masks(layer, block, width, height)
                fill(layer, block["ink"])
                layer.setFont(font, size)
                for line, (a, b, _, d) in zip(lines, rows):
                    layer.drawString(a, b + d * 0.5 - size * 0.34, line)
                return True
            size -= 0.22
        return False
    angle = block.get("rotation", 0)
    if angle:
        x, y, w, h = x + (w - h) / 2, y + (h - w) / 2, h, w
    size = min(
        13, block.get("font", h), h * (1.26 if block.get("origin") == "ocr" else 1.04)
    )
    natural = pdfmetrics.stringWidth(target, font, size)
    if not natural:
        return False
    # Small labels remain on one line. Horizontal compression has a hard
    # lower bound, and the text never touches the connectors outside its box.
    size *= min(1, w / (natural * 0.78))
    if size < min(3.1, h * 0.64):
        return False
    rendered = pdfmetrics.stringWidth(target, font, size)
    scale = min(1, w / rendered)
    draw_masks(layer, block, width, height)
    center = len(block["source"]) <= 25 or bool(block.get("rules"))
    left = x + max(0, w - rendered * scale) / 2 if center else x
    layer.saveState()
    fill(layer, block.get("ink", [20, 24, 28]))
    layer.setFont(font, size)
    if angle:
        layer.translate(x + w / 2, y + h / 2)
        layer.rotate(angle)
        layer.translate(-(x + w / 2), -(y + h / 2))
    layer.translate(left, y + h * 0.5 - size * 0.34)
    layer.scale(scale, 1)
    layer.drawString(0, 0, target)
    layer.restoreState()
    return True


def layout_layer(page, blocks):
    # Both the reader and the downloadable copy use exactly this transparent layer.
    # Subsetted fonts and PDF canvases must not be shared across render threads.
    with compose_lock:
        return _layer(page, blocks)


def _layer(page, blocks):
    width, height = float(page.mediabox.width), float(page.mediabox.height)
    buf = io.BytesIO()
    layer = Canvas(buf, pagesize=(width, height), pageCompression=1)
    remainder = []
    valid = (
        not page.rotation
        and tuple(page.cropbox) == tuple(page.mediabox)
        and page.mediabox.left == 0
        and page.mediabox.bottom == 0
    )
    for block in blocks:
        if not block["translate"]:
            continue
        if not valid or not block.get("box") or not block.get("target"):
            remainder.append(block)
            continue
        if block.get("masks") and block["kind"] in ("cell", "diagram"):
            if not diagram_text(layer, block, width, height):
                remainder.append(block)
            continue
        if any(overlaps(block, other) for other in blocks):
            remainder.append(block)
            continue
        x, y, w, h = points(block["box"], width, height)
        fitted = fit(block, w, h)
        if fitted is None:
            remainder.append(block)
            continue
        lines, scale = fitted
        heading = block.get("kind") == "heading"
        ceiling = 1.4 if heading else 0.8
        for other in blocks:
            if other is block or not other.get("box"):
                continue
            ox, oy, ow, oh = other["box"]
            if ox * width < x + w and (ox + ow) * width > x and oy < block["box"][1]:
                gap = (block["box"][1] - oy - oh) * height
                ceiling = min(ceiling, max(0, gap - 0.15))
        layer.setFillColorRGB(1, 1, 1)
        layer.rect(x - 0.24, y - 0.25, w + 0.48, h + 0.25 + ceiling, stroke=0, fill=1)
        layer.setFillColorRGB(0.065, 0.075, 0.085)
        layer.saveState()
        layer.translate(x, y + h)
        layer.scale(scale, scale)
        top = 0
        centered = (
            heading and (w > width * 0.6 or block["source"].lower() == "abstract")
        ) or (
            block["kind"] == "caption"
            and len(lines) == 1
            and abs(x + w / 2 - width / 2) < width * 0.09
        )
        for line in lines:
            indent = (
                max(0, (w / scale - sum(piece[1] for piece in line[0])) / 2)
                if centered
                else 0
            )
            top = draw_line(layer, line, indent, top, heading) - 2.6
        layer.restoreState()
    layer.showPage()
    layer.save()
    return buf.getvalue(), remainder


def compose(page, blocks):
    data, remainder = layout_layer(page, blocks)
    page.merge_page(PdfReader(io.BytesIO(data)).pages[0])
    return page, remainder


@router.get("/layout-layer/{key}/{number}")
def preview_layer(key: str, number: int):
    store.paper(key)
    path = store.PDF / (key + ".pdf")
    store.require(path.is_file(), "原文不存在", 404)
    pdf = PdfReader(path)
    store.require(1 <= number <= len(pdf.pages), "页码无效")
    translation = store.get(f"tr:{key}:{number}") or {}
    parts = translation.get("parts") or []
    result, remainder = layout_layer(pdf.pages[number - 1], parts)
    return Response(
        result,
        media_type="application/pdf",
        headers={
            "X-ResearchDesk-Supplement": ",".join(b["id"] for b in remainder),
        },
    )


def appendix(writer, num, blocks):
    buf = io.BytesIO()
    canvas = Canvas(buf, pagesize=(595, 842))

    def head():
        canvas.setFillColorRGB(0.04, 0.4, 0.36)
        canvas.setFont(FONT, 12)
        canvas.drawString(
            42, 796, f"ResearchDesk    /    原文第 {num} 页    /    译文补页"
        )
        canvas.setFont(FONT, 9)
        canvas.drawString(
            42, 774, "以下段落因版面空间、行内公式或校验提示保留了原文，请对照核读。"
        )
        return 744

    y = head()
    for b in blocks:
        label = (
            ("第 " + b["id"][1:] + " 段" if b.get("id") else "译文")
            + "  ·  "
            + "、".join(b.get("issues", []))
        )
        label = label.rstrip(" ·")
        y = draw_paragraph(canvas, label, y, head)
        for paragraph in (b.get("target") or "【未译】" + b["source"]).splitlines():
            y = draw_paragraph(canvas, paragraph, y, head)
        y -= 8
    canvas.save()
    writer.append(PdfReader(io.BytesIO(buf.getvalue())))


def pair_pages(writer, original, parts):
    """Use the reader's transparent overlay and two independent copies of the PDF content."""
    data, remainder = layout_layer(original, parts)
    page = copy(original)
    # Document links and widgets point into the original page tree. Never
    # duplicate them onto the translated side or shift the original's links.
    page.pop("/Annots", None)
    if page.rotation:
        page.transfer_rotation_to_content()
    crop = page.cropbox
    w, h = float(crop.width), float(crop.height)
    x, y = -float(crop.left), -float(crop.bottom)
    gutter = 12
    target = writer.add_blank_page(width=w * 2 + gutter, height=h)
    target.merge_translated_page(page, x, y)
    target.merge_translated_page(page, x + w + gutter, y)
    target.merge_translated_page(PdfReader(io.BytesIO(data)).pages[0], w + gutter, 0)
    separator = io.BytesIO()
    canvas = Canvas(separator, pagesize=(w * 2 + gutter, h))
    canvas.setFillColorRGB(0.928, 0.942, 0.945)
    canvas.rect(w, 0, gutter, h, fill=1, stroke=0)
    canvas.showPage()
    canvas.save()
    target.merge_page(PdfReader(io.BytesIO(separator.getvalue())).pages[0])
    return remainder


@router.get("/layout-export/{key}")
def layout_export(
    key: str, bilingual: bool = True, number: int | None = None, paired: bool = False
):
    store.paper(key)
    path = store.PDF / (key + ".pdf")
    store.require(path.is_file(), "原文不存在", 404)
    pdf = PdfReader(path)
    if number is not None:
        store.require(1 <= number <= len(pdf.pages), "页码无效")
    writer = PdfWriter()
    for i in [number] if number else range(1, len(pdf.pages) + 1):
        original = pdf.pages[i - 1]
        translation = store.get(f"tr:{key}:{i}")
        parts = (translation or {}).get("parts", [])
        if paired:
            if not parts or not any(b.get("target") for b in parts):
                continue
            index = len(writer.pages)
            skipped = pair_pages(writer, original, parts)
            writer.add_outline_item(title=f"第 {i} 页", page_number=index)
            if skipped:
                appendix(writer, i, skipped)
            continue
        if bilingual and parts and any(b.get("target") for b in parts):
            writer.add_page(original)
            writer.reset_translation(pdf)
        local = writer.add_page(original)
        if parts:
            _, skipped = compose(local, parts)
        else:
            skipped = [{"target": translation["text"]}] if translation else []
        if skipped:
            appendix(writer, i, skipped)
    store.require(len(writer.pages) > 0, "尚无可并排导出的版式中文页", 422)
    suffix = ("-paired" if paired else "-layout" if bilingual else "-zh") + (
        f"-p{number}" if number else ""
    )
    buf = io.BytesIO()
    writer.write(buf)
    return Response(
        buf.getvalue(),
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{key}{suffix}.pdf"'},
    )
