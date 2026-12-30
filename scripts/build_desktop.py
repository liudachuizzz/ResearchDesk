"""Build a portable Windows x64 exe from locked packages and the existing UI."""

import argparse
import base64
import hashlib
import importlib.metadata as metadata
import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from urllib.request import urlopen
from zipfile import ZIP_DEFLATED, ZipFile

ROOT = Path(__file__).resolve().parents[1]
DESKTOP = ROOT / "desktop"
HOME = Path(
    os.environ.get("RESEARCHDESK_HOME") or ROOT.parent / "ResearchDeskData"
).resolve()
CACHE = HOME / "cache" / "desktop-build"
PYTHON = (
    "https://www.python.org/ftp/python/3.13.13/python-3.13.13-embed-amd64.zip",
    "8766a8775746235e23cf5aee5027ab1060bb981d93110577adcf3508aa0cbd55",
)
WEBVIEW = (
    "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/1.0.4402.50/microsoft.web.webview2.1.0.4402.50.nupkg",
    "ce932a5fc2e49a050839434eec3d31f8ff0b7cb8e2ffcc79cb541b256f4b1f2b",
)


def fetch(url, expected):
    target = CACHE / url.rsplit("/", 1)[-1]
    if (
        not target.exists()
        or hashlib.sha256(target.read_bytes()).hexdigest() != expected
    ):
        print("Downloading", target.name, flush=True)
        with urlopen(url, timeout=90) as request:
            data = request.read()
        if hashlib.sha256(data).hexdigest() != expected:
            raise ValueError(f"Checksum mismatch for {target.name}")
        target.write_bytes(data)
    return target


def dependencies(archive):
    """Copy only files owned by locked wheels, never the full environment."""
    for line in (ROOT / "requirements.lock").read_text("utf-8-sig").splitlines():
        if not line or line.startswith("#"):
            continue
        package, version = line.split("==")
        wheel = metadata.distribution(package)
        if wheel.version != version or not wheel.files:
            raise ValueError(f"Install requirements.lock first ({line})")
        base = Path(wheel.locate_file("")).resolve()
        for entry in wheel.files:
            if (
                ".." in entry.parts
                or entry.is_absolute()
                or "__pycache__" in entry.parts
                or "tests" in entry.parts
                or entry.suffix in {".pyc", ".pth"}
                or entry.name in {"RECORD", "direct_url.json", "INSTALLER", "REQUESTED"}
            ):
                continue
            path = Path(entry.locate()).resolve()
            if (
                not path.is_relative_to(base)
                or not entry.hash
                or entry.hash.mode != "sha256"
            ):
                raise ValueError(f"Unverified wheel file {entry}")
            data = path.read_bytes()
            digest = (
                base64.urlsafe_b64encode(hashlib.sha256(data).digest())
                .decode()
                .rstrip("=")
            )
            if digest != entry.hash.value:
                raise ValueError(f"Wheel content mismatch {entry}")
            archive.writestr("Lib/site-packages/" + entry.as_posix(), data)


def package(target, workspace):
    with (
        ZipFile(target, "w", compression=ZIP_DEFLATED, compresslevel=4) as archive,
        ZipFile(fetch(*PYTHON)) as python,
        ZipFile(fetch(*WEBVIEW)) as web,
    ):
        for entry in python.namelist():
            if entry == "python313._pth":
                archive.writestr(entry, "python313.zip\n.\nLib/site-packages\n")
            elif entry != "pythonw.exe":
                archive.writestr(entry, python.read(entry))
        for item in [
            "lib/net462/Microsoft.Web.WebView2.Core.dll",
            "lib/net462/Microsoft.Web.WebView2.WinForms.dll",
            "runtimes/win-x64/native/WebView2Loader.dll",
            "LICENSE.txt",
            "NOTICE.txt",
        ]:
            dest = Path(item).name if item.endswith(".dll") else "WebView2-" + item
            content = web.read(item)
            archive.writestr(dest, content)
            if item.startswith("lib/"):
                (workspace / dest).write_bytes(content)
        archive.write(ROOT / "LICENSE", "ResearchDesk-LICENSE.txt")
        for file in sorted((ROOT / "server").glob("*.py")):
            if not file.is_symlink():
                archive.write(file, "server/" + file.name)
        for file in sorted((ROOT / "dist").rglob("*")):
            if not file.is_file():
                continue
            if (
                not file.resolve().is_relative_to(ROOT / "dist")
                or file.suffix
                in {".sqlite3", ".pdf", ".key", ".pem", ".db", ".log", ".pfx", ".env"}
                or file.name.startswith(".")
            ):
                raise ValueError(f"Unexpected UI asset {file.name}")
            archive.write(file, file.relative_to(ROOT).as_posix())
        print("Collecting production dependencies...", flush=True)
        dependencies(archive)


def build(output, skip_ui=False):
    if (
        sys.platform != "win32"
        or sys.version_info[:2] != (3, 13)
        or sys.maxsize < 2**32
    ):
        raise SystemExit("Use 64-bit Python 3.13 on Windows.")
    compiler = (
        Path(os.environ["WINDIR"]) / "Microsoft.NET/Framework64/v4.0.30319/csc.exe"
    )
    if not compiler.is_file():
        raise SystemExit("Install the Windows .NET Framework 4.8 compiler.")
    CACHE.mkdir(parents=True, exist_ok=True)
    private_temp = HOME / "tmp"
    private_temp.mkdir(parents=True, exist_ok=True)
    os.environ.update(TMP=str(private_temp), TEMP=str(private_temp))
    os.environ.setdefault("npm_config_cache", str(HOME / "cache/npm"))
    if not skip_ui:
        subprocess.run([shutil.which("npm.cmd"), "run", "build"], check=True, cwd=ROOT)
    for file in ["index.html", "third-party-licenses.md", "logo.svg"]:
        if not (ROOT / "dist" / file).is_file():
            raise FileNotFoundError("Run npm run build first")
    output.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="rd-build-", dir=output) as tmp:
        workspace = Path(tmp)
        subprocess.run(
            ["node", DESKTOP / "icon.mjs", workspace / "ResearchDesk.ico"],
            check=True,
            cwd=ROOT,
        )
        bundle = workspace / "runtime.zip"
        package(bundle, workspace)
        with bundle.open("rb") as f:
            digest = hashlib.file_digest(f, "sha256").hexdigest()
        version = json.loads((ROOT / "package.json").read_text("utf-8-sig"))["version"]
        (workspace / "Build.cs").write_text(
            'using System.Reflection;\n[assembly: AssemblyTitle("ResearchDesk")]\n'
            '[assembly: AssemblyProduct("ResearchDesk")]\n'
            f'[assembly: AssemblyVersion("{version}.0")]\n'
            '[assembly: AssemblyDescription("Local research workspace")]\n'
            f'namespace ResearchDesk {{ static class Build {{ public const string Payload = "{digest}"; }} }}\n',
            encoding="utf-8",
        )
        print("Compiling desktop application...", flush=True)
        subprocess.run(
            [
                compiler,
                "/nologo",
                "/target:winexe",
                "/platform:x64",
                "/optimize+",
                "/codepage:65001",
                "/win32icon:ResearchDesk.ico",
                "/win32manifest:" + str(DESKTOP / "ResearchDesk.manifest"),
                "/resource:runtime.zip,runtime.zip",
                "/out:ResearchDesk.exe",
                *[
                    "/reference:" + name + ".dll"
                    for name in [
                        "System",
                        "System.Core",
                        "System.Drawing",
                        "System.Windows.Forms",
                        "System.IO.Compression",
                        "System.IO.Compression.FileSystem",
                        "Microsoft.Web.WebView2.Core",
                        "Microsoft.Web.WebView2.WinForms",
                    ]
                ],
                "Build.cs",
                DESKTOP / "Launcher.cs",
                DESKTOP / "WebShell.cs",
            ],
            check=True,
            cwd=workspace,
        )
        dest = output / "ResearchDesk.exe"
        (workspace / "ResearchDesk.exe").replace(dest)
        print(f"Created {dest} ({dest.stat().st_size / 1048576:.1f} MiB)")
        return dest


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=ROOT.parent / "ResearchDeskApp")
    parser.add_argument(
        "--skip-ui", action="store_true", help="Reuse the current production build"
    )
    options = parser.parse_args()
    build(options.output.resolve(), options.skip_ui)
