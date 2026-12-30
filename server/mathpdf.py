"""Set inline math as local PDF paths. No system TeX executable or HTML is used."""

import os
import re
import threading
from functools import lru_cache
from pathlib import Path

from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen.pathobject import PDFPathObject

from . import store

parse_lock = threading.Lock()
TOKEN = re.compile(
    r"\$\$[^$]+\$\$|\$[^$]+\$|[a-zA-Z0-9\u00c0-\u024f\u0300-\u04ff._%:/+-]+|."
)
FONT = "STSong-Light"


EXTENDED = re.compile(r"[\u00c0-\u024f\u0300-\u04ff]")


@lru_cache(maxsize=1)
def latin_font():
    # STSong-Light has gaps in extended Latin. Use the bundled Unicode face.
    with parse_lock:
        os.environ.setdefault("MPLCONFIGDIR", str(store.CACHE / "matplotlib"))
        import matplotlib

        path = matplotlib.get_data_path() + "/fonts/ttf/DejaVuSans.ttf"
        pdfmetrics.registerFont(TTFont("RD-Unicode", path))
    return "RD-Unicode"


@lru_cache(maxsize=2)
def reading_font(bold=False):
    # Embed just the glyphs used in the document. The system font files never ship with the app.
    from reportlab.pdfbase.ttfonts import TTFError

    folder = Path(os.environ.get("WINDIR", "C:/Windows")) / "Fonts"
    for name in ("Dengb.ttf", "msyhbd.ttc") if bold else ("Deng.ttf", "msyh.ttc"):
        path = folder / name
        if path.is_file():
            try:
                family = "RD-Heading" if bold else "RD-Body"
                with parse_lock:
                    pdfmetrics.registerFont(TTFont(family, str(path)))
                return family
            except (TTFError, OSError):
                continue
    return FONT


def face(text, bold=False):
    return latin_font() if EXTENDED.search(text) else reading_font(bold)


def set_braces(expr):
    # A plain set following = or ∈ needs visible delimiters even with nested indices.
    starts = [m.end() - 1 for m in re.finditer(r"[=∈]\s*\{", expr)]
    for left in reversed(starts):
        depth = 0
        for right in range(left, len(expr)):
            if expr[right - 1] == "\\":
                continue
            depth += (expr[right] == "{") - (expr[right] == "}")
            if not depth:
                expr = expr[:left] + "\\" + expr[left:right] + "\\" + expr[right:]
                break
    return expr


def normalize_formulas(text):
    return re.sub(r"\$([^$\n]+)\$", lambda m: "$" + set_braces(m[1]) + "$", text)


@lru_cache(maxsize=192)
def math_path(expr):
    """Convert a bounded MathText expression to a vector shape in PDF points."""
    if not expr or len(expr) > 420 or expr.count("{") > 60:
        return None
    with parse_lock:
        os.environ.setdefault("MPLCONFIGDIR", str(store.CACHE / "matplotlib"))
        from matplotlib.font_manager import FontProperties
        from matplotlib.path import Path
        from matplotlib.textpath import TextPath

        expr = set_braces(expr)
        try:
            shape = TextPath(
                (0, 0),
                "$" + expr + "$",
                size=11,
                prop=FontProperties(math_fontfamily="stix"),
                usetex=False,
            )
            box = shape.get_extents()
            if not (0 < box.width < 4500 and 0 < box.height < 175):
                return None
            path = PDFPathObject()
            x = y = 0
            for points, code in shape.iter_segments(simplify=False):
                if code == Path.MOVETO:
                    path.moveTo(*points)
                elif code == Path.LINETO:
                    path.lineTo(*points)
                elif code == Path.CURVE3:
                    a, b, c, d = points
                    path.curveTo(
                        (x + 2 * a) / 3,
                        (y + 2 * b) / 3,
                        (c + 2 * a) / 3,
                        (d + 2 * b) / 3,
                        c,
                        d,
                    )
                elif code == Path.CURVE4:
                    path.curveTo(*points)
                elif code == Path.CLOSEPOLY:
                    path.close()
                    continue
                else:
                    return None
                x, y = points[-2:]
            return path, box
        except (
            ValueError,
            RuntimeError,
            IndexError,
            TypeError,
            OverflowError,
            RecursionError,
        ):
            return None


def spans(text, width):
    for token in TOKEN.findall(text):
        if token.startswith("$") and len(token) > 2 and token.endswith("$"):
            shape = math_path(token.strip("$").strip())
            if shape:
                path, box = shape
                if box.width + 4 <= width:
                    yield (path, box), box.width + 4
                    continue
            # Keep the input visible for unsupported notation or oversized equations.
            token = "【公式待核】" + token
        w = pdfmetrics.stringWidth(token, face(token), 11)
        if w <= width:
            yield token, w
        else:
            for c in token:
                yield c, pdfmetrics.stringWidth(c, face(c), 11)


def layout_lines(text, width):
    """Measure once at 11pt. The PDF transform scales text, paths and spacing together."""
    pieces = []
    used = 0

    def measured():
        shapes = [part[1] for part, w in pieces if not isinstance(part, str)]
        rise = max([9.5] + [b.ymax for b in shapes])
        depth = max([1.7] + [-b.ymin for b in shapes])
        return pieces, rise, depth

    runs = list(spans(text, width))
    for i, (part, w) in enumerate(runs):
        advance = w
        if i + 1 < len(runs):
            following, extra = runs[i + 1]
            if isinstance(following, str) and following in "，。、：；？！）》】”’":
                advance += extra
            elif isinstance(part, str) and part in "（《【“‘":
                advance += extra
        if used + advance > width and pieces:
            yield measured()
            pieces = []
            used = 0
        if isinstance(part, str):
            if not pieces and not part.strip():
                continue
            if (
                pieces
                and isinstance(pieces[-1][0], str)
                and face(pieces[-1][0]) == face(part)
            ):
                s, previous = pieces.pop()
                pieces.append((s + part, previous + w))
            else:
                pieces.append((part, w))
        else:
            pieces.append((part, w))
        used += w
    if pieces:
        yield measured()


def draw_line(canvas, line, x, top, bold=False):
    pieces, rise, depth = line
    base = top - rise
    for part, w in pieces:
        if isinstance(part, str):
            canvas.setFont(face(part, bold), 11)
            canvas.drawString(x, base, part)
        else:
            path, bounds = part
            canvas.saveState()
            canvas.translate(x + 2 - bounds.xmin, base)
            canvas.drawPath(path, stroke=0, fill=1, fillMode=1)
            canvas.restoreState()
        x += w
    return base - depth


def draw_paragraph(canvas, text, y, new_page, width=505, x=42):
    if not text.strip():
        return y - 6
    for line in layout_lines(text, width):
        if y - line[1] - line[2] < 36:
            canvas.showPage()
            y = new_page()
        canvas.setFillColorRGB(0.12, 0.14, 0.19)
        y = draw_line(canvas, line, x, y) - 5
    return y
