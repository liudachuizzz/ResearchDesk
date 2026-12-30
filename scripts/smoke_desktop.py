"""Exercise a cold and warm WebView2 launch with a synthetic library and a busy port."""

import os
import socket
import sqlite3
import subprocess
import sys
import tempfile
import time
from contextlib import closing
from pathlib import Path

# Execute the packaged Python with only its own site-packages. Reading,
# equation typesetting and assembly of the two PDFs load native extensions
# lazily, so the initial library view alone cannot validate the package.
READER_CHECK = r"""
import io
import numpy as np
from reportlab.pdfgen.canvas import Canvas
from pypdf import PdfReader
from server import figures, library, ocr, store, translated_pdf
pdf = io.BytesIO()
doc = Canvas(pdf, pagesize=(400,600))
doc.drawString(40, 520, "Model input and output")
doc.save()
item = library.save_pdf(pdf.getvalue(), {}, "fixture")
assert item["project"] == store.get("ui:topics")[0]["id"]
key = item["id"]
parts, _ = figures.prepare(key, 1)
assert parts and parts[0].get("box")
parts[0].update(target="输入 $x_i$", translate=True)
store.put("tr:" + key + ":1", {"parts": parts})
layer = translated_pdf.preview_layer(key, 1)
assert not layer.headers["X-ResearchDesk-Supplement"]
assert "输入" in PdfReader(io.BytesIO(layer.body)).pages[0].extract_text()
pair = translated_pdf.layout_export(key, paired=True)
bitmap = ocr.render(pair.body, 1, 1)
assert bitmap.size == (812,600) and np.asarray(bitmap)[:,450:].min() < 120
print("embedded PDF parsing, Chinese fonts, math, PDFium and side-by-side export passed")
"""


def check(executable, home):
    with socket.socket() as taken:
        taken.bind(("127.0.0.1", 0))
        taken.listen()
        env = dict(
            os.environ,
            RESEARCHDESK_HOME=str(home),
            RESEARCHDESK_PORT=str(taken.getsockname()[1]),
        )
        # Neither the Python installation nor Node.js is on the child's PATH.
        env["PATH"] = str(Path(os.environ["WINDIR"]) / "System32")
        for attempt in ("cold", "warm"):
            start = time.monotonic()
            completed = subprocess.run(
                [executable, "--smoke-test"], cwd=home, env=env, timeout=135
            )
            if completed.returncode:
                log = home / "tmp" / "startup-error.txt"
                raise RuntimeError(
                    log.read_text("utf-8-sig")
                    if log.exists()
                    else f"Exit {completed.returncode}"
                )
            print(
                f"{attempt} launch, React, local state, save and shutdown in {time.monotonic() - start:.1f}s"
            )
            with closing(sqlite3.connect(home / "desk.sqlite3")) as conn:
                assert (
                    conn.execute(
                        "select count(*) from records where key like 'paper:%'"
                    ).fetchone()[0]
                    == 0
                )
                assert conn.execute("select count(*) from pages").fetchone()[0] == 0
                assert (
                    conn.execute(
                        "select count(*) from records where key like 'ui:graph_%'"
                    ).fetchone()[0]
                    == 0
                )
            assert len(list(home.glob("cache/desktop/*/.complete"))) == 1
            assert (home / "cache/webview").is_dir()
        runtime = next(home.glob("cache/desktop/*/.complete")).parent
        subprocess.run(
            [runtime / "python.exe", "-B", "-X", "utf8", "-c", READER_CHECK],
            check=True,
            cwd=runtime,
            env=dict(env, MPLCONFIGDIR=str(home / "cache" / "matplotlib")),
            timeout=60,
        )
        taken.setblocking(False)
        try:
            peer, _ = taken.accept()
        except BlockingIOError:
            return
        peer.close()
        raise AssertionError("Desktop app connected to the unrelated listener")


if __name__ == "__main__":
    root = Path(__file__).resolve().parents[2]
    exe = (
        Path(sys.argv[1]).resolve()
        if len(sys.argv) > 1
        else root / "ResearchDeskApp/ResearchDesk.exe"
    )
    temp = (
        Path(os.environ.get("RESEARCHDESK_HOME") or root / "ResearchDeskData") / "tmp"
    )
    temp.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(
        prefix="桌面 验收-", dir=temp, ignore_cleanup_errors=True
    ) as test:
        check(exe, Path(test))
