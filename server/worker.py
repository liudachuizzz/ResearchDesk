"""Self-contained run supervisor, copied to a new local or SSH job directory."""

import json
import os
import platform
import signal
import subprocess
import time
import traceback
from pathlib import Path

HIDDEN = getattr(subprocess, "CREATE_NO_WINDOW", 0)
ROOT = Path(__file__).resolve().parent
QUEUE = ROOT.parent.parent
STATE = ROOT / "state.json"
STOP = ROOT / "stop"
log = ROOT / "console.log"


def now():
    return time.time()


def status(state, **extra):
    tmp = STATE.with_suffix(".tmp")
    tmp.write_text(
        json.dumps(
            {"state": state, "updated": now(), "supervisor": os.getpid(), **extra}
        ),
        encoding="utf-8",
    )
    tmp.replace(STATE)


def lock(handle):
    try:
        if os.name == "nt":
            import msvcrt

            handle.seek(0)
            msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl

            fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        return True
    except OSError:
        return False


def capture(command):
    try:
        return subprocess.run(
            command, capture_output=True, timeout=8, creationflags=HIDDEN
        ).stdout.decode(errors="replace")[:16000]
    except (OSError, subprocess.SubprocessError):
        return ""


def stop_process(proc):
    if proc.poll() is not None:
        return
    if os.name == "nt":
        subprocess.run(
            ["taskkill", "/T", "/F", "/PID", str(proc.pid)],
            capture_output=True,
            creationflags=HIDDEN,
        )
    else:
        try:
            os.killpg(proc.pid, signal.SIGTERM)
            try:
                proc.wait(4)
            except subprocess.TimeoutExpired:
                os.killpg(proc.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
    if proc.poll() is None:
        proc.kill()
    proc.wait()


def main():
    spec = json.loads((ROOT / "spec.json").read_text("utf-8"))
    status("queued")
    (QUEUE / "data").mkdir(exist_ok=True)
    with open(QUEUE / ".researchdesk.lock", "a+b") as serial:
        while not lock(serial):
            if STOP.exists():
                status("stopped", end=now())
                return
            time.sleep(1)
        if STOP.exists():
            status("stopped", end=now())
            return
        start = now()
        status("running", start=start)
        python = spec["python"]
        env = {
            **os.environ,
            "PYTHONUTF8": "1",
            "PYTHONUNBUFFERED": "1",
            "RESEARCHDESK_DATA": str(QUEUE / "data"),
        }
        for k in list(env):
            if k.startswith("RESEARCHDESK_API_") or k in (
                "OPENAI_API_KEY",
                "CODEX_API_KEY",
                "GH_TOKEN",
                "GITHUB_TOKEN",
            ):
                env.pop(k, None)
        versions = {
            "platform": platform.platform(),
            "python": capture([python, "--version"]),
            "gpu": capture(
                [
                    "nvidia-smi",
                    "--query-gpu=name,driver_version,memory.total",
                    "--format=csv",
                ]
            ),
            "packages": capture([python, "-m", "pip", "freeze"]),
        }
        (ROOT / "environment.json").write_text(
            json.dumps(versions, ensure_ascii=False), encoding="utf-8"
        )
        state = "failed"
        with open(log, "ab", buffering=0) as out:
            proc = subprocess.Popen(
                [python, "-u", spec["entry"], *spec["args"]],
                cwd=ROOT / "src",
                stdout=out,
                stderr=subprocess.STDOUT,
                stdin=subprocess.DEVNULL,
                env=env,
                start_new_session=(os.name != "nt"),
                creationflags=HIDDEN,
            )
            try:
                while proc.poll() is None:
                    status("running", start=start, pid=proc.pid)
                    if STOP.exists() or now() - start >= spec["seconds"]:
                        state = "stopped" if STOP.exists() else "timeout"
                        stop_process(proc)
                        break
                    time.sleep(1)
                else:
                    state = "success" if proc.returncode == 0 else "failed"
            finally:
                stop_process(proc)
        status(state, start=start, end=now(), code=proc.returncode)
        if spec.get("shutdown") and state == "success" and os.name != "nt":
            # Do not interrupt another queued ResearchDesk run on the same host.
            for path in ROOT.parent.glob("*/spec.json"):
                other = path.parent / "state.json"
                if not other.exists() or json.loads(other.read_text())["state"] in (
                    "queued",
                    "running",
                ):
                    return
            subprocess.run(["/usr/bin/shutdown"], check=True)


if __name__ == "__main__":
    try:
        main()
    except Exception:
        with log.open("a", encoding="utf-8") as stream:
            traceback.print_exc(file=stream)
        status("failed", end=now())
