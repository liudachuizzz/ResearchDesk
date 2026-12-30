"""Tell Start.cmd which install/build steps an existing checkout needs."""

from pathlib import Path


def required_step(root):
    """Exit codes are checked in descending order by the Windows launcher."""
    ready = root / ".venv/rd-ready"
    if not ready.exists() or ready.stat().st_mtime_ns < max(
        (root / file).stat().st_mtime_ns
        for file in ("requirements.lock", "requirements.txt")
        if (root / file).exists()
    ):
        return 3
    built = root / "dist/index.html"
    if not built.exists():
        return 2
    stamp = built.stat().st_mtime_ns
    if any(
        (root / file).stat().st_mtime_ns > stamp
        for file in ("package-lock.json", "package.json")
    ):
        return 2
    assets = [root / "index.html", root / "vite.config.js"]
    for folder in ("src", "public"):
        assets.extend((root / folder).rglob("*"))
    if any(p.is_file() and p.stat().st_mtime_ns > stamp for p in assets):
        return 1 if (root / "node_modules/.bin/vite.cmd").exists() else 2
    return 0


if __name__ == "__main__":
    raise SystemExit(required_step(Path(__file__).resolve().parents[1]))
