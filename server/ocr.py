"""Local PDF rendering and optional OCR, with coordinates kept in the source page."""

import csv
import io
import os
import shutil
import subprocess
import threading
from pathlib import Path

# PDFium cannot be called concurrently from two request threads.
render_lock = threading.Lock()
ocr_slots = threading.BoundedSemaphore(2)


def render(path, number, zoom=4.5):
    import pypdfium2 as pdfium

    with render_lock, pdfium.PdfDocument(path) as document:
        page = document[number - 1]
        scale = min(zoom, 4000 / max(page.get_size()))
        bitmap = page.render(scale=scale)
        try:
            return bitmap.to_pil().convert("RGB")
        finally:
            bitmap.close()
            page.close()


def engine():
    paths = (
        os.getenv("RESEARCHDESK_TESSERACT"),
        shutil.which("tesseract"),
        "D:/tesseract/tesseract.exe",
        "C:/Program Files/Tesseract-OCR/tesseract.exe",
    )
    for binary in dict.fromkeys(p for p in paths if p):
        file = Path(binary)
        if not file.is_file():
            continue
        dirs = [file.parent / "tessdata"]
        if location := os.getenv("TESSDATA_PREFIX"):
            dirs.insert(0, Path(location))
        for folder in dirs:
            if valid_language(folder, "eng"):
                return [str(file), "--tessdata-dir", str(folder)], valid_language(
                    folder, "chi_sim"
                )
        if os.name != "nt" and not any(d.exists() for d in dirs):
            # Linux packages usually put language data under /usr/share.
            return [str(file)], True
    return [], False


def valid_language(folder, lang):
    try:
        return (folder / (lang + ".traineddata")).stat().st_size > 1024
    except OSError:
        return False


def recognize(image, *, words=False, page=False):
    cmd, chinese = engine()
    if not cmd:
        return ""
    stream = io.BytesIO()
    image.save(stream, format="PNG")
    lang = "eng+chi_sim" if chinese and page else "eng"
    args = [cmd[0], "stdin", "stdout", *cmd[1:], "-l", lang]
    if words:
        args.extend(["--psm", "3" if page else "11", "-c", "tessedit_create_tsv=1"])
    with ocr_slots:
        result = subprocess.run(
            args,
            input=stream.getvalue(),
            capture_output=True,
            timeout=60,
            env={**os.environ, "OMP_THREAD_LIMIT": "2"},
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
    return (
        result.stdout.decode("utf-8", errors="replace").strip()
        if not result.returncode
        else ""
    )


def positions(image, page=False):
    """Read dark text on coloured boxes, then recover coloured text in a second pass."""
    import numpy as np
    from PIL import Image

    if not engine()[0]:
        return []
    variants = [image]
    if not page:
        rgb = np.asarray(image)
        variants.insert(
            0, Image.fromarray(np.where(rgb.max(axis=2) < 148, 0, 255).astype("uint8"))
        )
    output = []
    for pass_id, sample in enumerate(variants):
        tsv = recognize(sample, words=True, page=page)
        for w in csv.DictReader(
            io.StringIO(tsv), delimiter="\t", quoting=csv.QUOTE_NONE
        ):
            if w.get("level") != "5" or not (w.get("text") or "").strip():
                continue
            x, y, width, height = (
                int(w[k]) for k in ("left", "top", "width", "height")
            )
            conf = float(w["conf"])
            if width < 2 or height < 3 or conf < (35 if not pass_id else 48):
                continue
            if pass_id and any(
                min(x + width, b["x1"])
                > max(x, b["x0"]) + min(width, b["x1"] - b["x0"]) * 0.42
                and min(y + height, b["bottom"])
                > max(y, b["top"]) + min(height, b["bottom"] - b["top"]) * 0.4
                for b in output
            ):
                continue
            output.append(
                dict(
                    text=w["text"].strip(),
                    x0=x,
                    x1=x + width,
                    top=y,
                    bottom=y + height,
                    confidence=conf,
                    group=(w["block_num"], w["par_num"]),
                )
            )
    return output
