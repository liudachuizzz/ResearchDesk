"""Single-user localhost launcher."""

import os
import sys
import threading
import time
import urllib.request
import webbrowser

import uvicorn

from .store import ROOT


def running(url):
    try:
        with urllib.request.urlopen(url + "api/health", timeout=0.65) as r:
            return r.read(128) == b'{"application":"ResearchDesk"}'
    except OSError:
        return False


def wait_and_open(url):
    for _ in range(40):
        if running(url):
            webbrowser.open(url)
            return
        time.sleep(0.25)


if __name__ == "__main__":
    if not (ROOT / "dist/index.html").exists():
        raise SystemExit("Run npm run build first")
    port = int(os.getenv("RESEARCHDESK_PORT", "8726"))
    url = f"http://127.0.0.1:{port}/"
    if running(url):
        print("ResearchDesk is already running at", url)
        if "--open" in sys.argv:
            webbrowser.open(url)
    else:
        if "--open" in sys.argv:
            threading.Thread(target=wait_and_open, args=(url,), daemon=True).start()
        print("ResearchDesk:", url)
        uvicorn.run("server.main:app", host="127.0.0.1", port=port, access_log=False)
