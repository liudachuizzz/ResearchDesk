"""Create a local archive with a consistent SQLite snapshot. Treat the archive as private."""

import argparse
import sqlite3
import sys
import tempfile
import zipfile
from contextlib import closing
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from server.store import HOME, ROOT, db


def backup(dest):
    dest = dest.resolve()
    if dest.is_relative_to(ROOT) or dest.is_relative_to(HOME):
        raise ValueError(
            "Choose a backup folder outside the repository and the data folder."
        )
    if not (HOME / "desk.sqlite3").is_file():
        raise FileNotFoundError("No ResearchDesk database found.")
    dest.mkdir(exist_ok=True, parents=True)
    name = dest / (
        "ResearchDesk-private-" + datetime.now().strftime("%Y%m%d-%H%M%S") + ".zip"
    )
    with tempfile.TemporaryDirectory() as tmp:
        snap = Path(tmp) / "desk.sqlite3"
        with db() as conn, closing(sqlite3.connect(snap)) as other:
            conn.backup(other)
        with zipfile.ZipFile(
            name, "x", compression=zipfile.ZIP_DEFLATED, compresslevel=3
        ) as z:
            z.write(snap, "desk.sqlite3")
            for child in ("pdf", "projects", "runs", "data", "layouts"):
                folder = HOME / child
                for file in folder.rglob("*"):
                    if (
                        file.is_file()
                        and not file.is_symlink()
                        and file.resolve().is_relative_to(folder)
                    ):
                        z.write(file, file.relative_to(HOME).as_posix())
    return name


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "destination", type=Path, nargs="?", default=HOME.parent / "ResearchDeskBackups"
    )
    print(backup(parser.parse_args().destination))
