"""SSH/SFTP for user-owned Linux compute instances. No password persistence."""

import base64
import hashlib
import re
import shlex
import socket
import stat
import subprocess
import threading
from contextlib import contextmanager
from pathlib import Path, PurePosixPath

import paramiko
import psutil
from fastapi import APIRouter, File, UploadFile
from fastapi.responses import StreamingResponse

from .store import HOME, get, put, records, require, safe_id, uid

router = APIRouter(prefix="/api")
sessions = {}
session_guard = threading.Lock()


def fingerprint(key):
    return "SHA256:" + base64.b64encode(
        hashlib.sha256(key.asbytes()).digest()
    ).decode().rstrip("=")


class Pin(paramiko.MissingHostKeyPolicy):
    def __init__(self, fp):
        self.fp = fp

    def missing_host_key(self, client, hostname, key):
        require(
            self.fp == fingerprint(key),
            "服务器指纹不匹配，已拒绝连接。请从可信渠道核对。",
            403,
        )


def profile(body):
    host = str(body.get("host", "")).strip()
    require(re.fullmatch(r"[a-zA-Z0-9][\w.-]{0,252}", host), "地址格式不正确")
    port = int(body.get("port", 22))
    require(0 < port < 65536, "端口无效")
    user = body.get("user", "root").strip()
    require(re.fullmatch(r"[\w.-]{1,64}", user), "用户名无效")
    root = body.get("root", "/root/autodl-tmp/ResearchDesk").rstrip("/")
    require(
        root.startswith("/")
        and len(PurePosixPath(root).parts) >= 3
        and ".." not in root
        and re.fullmatch(r"[/a-zA-Z0-9_.-]+", root),
        "工作区应为远程独立子目录，请避免空格",
    )
    rate = float(body.get("rate") or 0)
    require(0 <= rate <= 100000, "单价无效")
    return {
        k: v
        for k, v in dict(
            name=str(body.get("name") or "AutoDL")[:80],
            host=host,
            port=port,
            user=user,
            root=root,
            rate=rate,
            fingerprint=body.get("fingerprint", ""),
        ).items()
    }


@router.post("/ssh/probe")
def probe(body: dict):
    cfg = profile(body)
    with socket.create_connection((cfg["host"], cfg["port"]), timeout=9) as sock:
        transport = paramiko.Transport(sock)
        try:
            transport.start_client(timeout=10)
            key = transport.get_remote_server_key()
            return {"fingerprint": fingerprint(key), "algorithm": key.get_name()}
        finally:
            transport.close()


def alive(client):
    return client and client.get_transport() and client.get_transport().is_active()


def remote(key):
    cfg = get("host:" + safe_id(key))
    require(cfg, "计算实例不存在", 404)
    client = sessions.get(key)
    require(alive(client), "SSH 会话已断开，请前往计算中心重连", 409)
    return client, cfg


def shell(client, cmd, timeout=15):
    stdin, stdout, stderr = client.exec_command(cmd, timeout=timeout)
    stdin.close()
    result = stdout.read(262144).decode(errors="replace")
    err = stderr.read(2048).decode(errors="replace")
    require(stdout.channel.recv_exit_status() == 0, "远程命令未完成：" + err[:300])
    return result


def at(root, relative=""):
    p = PurePosixPath(relative or ".")
    require(
        not p.is_absolute()
        and ".." not in p.parts
        and not any(c in relative for c in ("\0", "\n", "\r", "\\")),
        "路径超出远程工作区",
    )
    return (PurePosixPath(root) / p).as_posix()


def checked(sftp, cfg, path):
    name = at(cfg["root"], path)
    base = sftp.normalize(cfg["root"]).rstrip("/")
    real = sftp.normalize(name)
    require(real == base or real.startswith(base + "/"), "路径超出远程工作区")
    return name


@contextmanager
def channel(client):
    ftp = client.open_sftp()
    ftp.get_channel().settimeout(60)
    try:
        yield ftp
    finally:
        ftp.close()


@router.post("/ssh/connect")
def connect(body: dict):
    cfg = profile(body)
    require(body.get("confirm") and cfg["fingerprint"], "请核对主机指纹")
    key = safe_id(body.get("id") or uid())
    old = get("host:" + key)
    if old:
        require(
            all(
                old[k] == cfg[k]
                for k in ("host", "port", "user", "root", "fingerprint")
            ),
            "主机、指纹或目录已变化，请新建连接",
        )
    client = paramiko.SSHClient()
    client.set_missing_host_key_policy(Pin(cfg["fingerprint"]))
    password = body.get("password") or None
    identity = body.get("identity") or None
    if identity:
        require(Path(identity).is_file(), "本机密钥文件不存在")
    try:
        client.connect(
            cfg["host"],
            port=cfg["port"],
            username=cfg["user"],
            password=password,
            key_filename=identity,
            allow_agent=not password and not identity,
            look_for_keys=False,
            timeout=12,
            banner_timeout=12,
            auth_timeout=18,
        )
        client.get_transport().set_keepalive(30)
        root = shlex.quote(cfg["root"])
        shell(client, f"umask 077; mkdir -p {root}/runs {root}/data")
    except paramiko.AuthenticationException:
        client.close()
        require(False, "SSH 认证失败，请检查密码、密钥或代理。", 403)
    except Exception:
        client.close()
        raise
    cfg["id"] = key
    with session_guard:
        if sessions.get(key):
            sessions[key].close()
        sessions[key] = client
        put("host:" + key, cfg)
    return cfg


@router.get("/ssh")
def hosts():
    return [
        {**v, "connected": bool(alive(sessions.get(v["id"])))}
        for v in records("host:").values()
    ]


@router.post("/ssh/{key}/disconnect")
def disconnect(key: str):
    with session_guard:
        client = sessions.pop(key, None)
        if client:
            client.close()
    return True


GPU = [
    "nvidia-smi",
    "--query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu",
    "--format=csv,noheader,nounits",
]


@router.get("/stats/{key}")
def stats(key: str):
    if key == "local":
        try:
            gpu = subprocess.run(
                GPU,
                capture_output=True,
                timeout=6,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            ).stdout.decode()
        except (OSError, subprocess.SubprocessError):
            gpu = ""
        return {
            "gpu": gpu,
            "cpu": psutil.cpu_percent(interval=0.15),
            "mem": psutil.virtual_memory().percent,
            "free": round(psutil.disk_usage(str(HOME)).free / 2**30, 1),
        }
    client, cfg = remote(key)
    cmd = (
        "LC_ALL=C; export LC_ALL; "
        + shlex.join(GPU)
        + " 2>/dev/null || true; echo __SYS__; "
        "top -bn1 | awk '/Cpu\\(s\\)/ {print 100-$8; exit}'; "
        "free | awk '/Mem:/ {print $3*100/$2}'; df -Pk "
        + shlex.quote(cfg["root"])
        + " | awk 'NR==2 {print $4/1048576}'"
    )
    gpu, sysinfo = shell(client, cmd).split("__SYS__", 1)
    data = sysinfo.strip().splitlines()
    return {
        "gpu": gpu.strip(),
        "cpu": data[-3] if len(data) > 2 else None,
        "mem": data[-2] if len(data) > 1 else None,
        "free": data[-1] if data else None,
    }


@router.get("/ssh/{key}/envs")
def envs(key: str):
    client, _ = remote(key)
    return shell(
        client,
        "command -v python || command -v python3 || true; "
        "for c in conda /root/miniconda3/bin/conda /opt/conda/bin/conda; do "
        "if command -v $c >/dev/null; then $c env list; break; fi; done; true",
    )


@router.post("/ssh/{key}/venv")
def venv(key: str, body: dict):
    client, cfg = remote(key)
    name = safe_id(body["name"])
    require(body.get("confirm") is True, "请确认创建虚拟环境")
    folder = at(cfg["root"], "envs/" + name)
    shell(
        client,
        "test ! -e "
        + shlex.quote(folder)
        + " && python3 -m venv "
        + shlex.quote(folder),
        timeout=100,
    )
    return {"path": folder + "/bin/python"}


@router.get("/ssh/{key}/files")
def files(key: str, path: str = ""):
    client, cfg = remote(key)
    with channel(client) as s:
        return sorted(
            [
                {"name": i.filename, "size": i.st_size, "dir": stat.S_ISDIR(i.st_mode)}
                for i in s.listdir_attr(checked(s, cfg, path))
                if not stat.S_ISLNK(i.st_mode) and not i.filename.startswith(".")
            ],
            key=lambda i: (not i["dir"], i["name"]),
        )[:1000]


@router.post("/ssh/{key}/upload")
def upload(
    key: str,
    file: UploadFile = File(),
    offset: int = 0,
    part: str = "",
    final: bool = True,
):
    """Stage sequential chunks under an unpredictable name. Final rename never clobbers data."""
    client, cfg = remote(key)
    name = file.filename
    require(
        name and "/" not in name and not name.startswith(".") and chr(92) not in name,
        "文件名无效",
    )
    require(offset >= 0 and (bool(part) or offset == 0), "无效的上传位置")
    token = safe_id(part or uid())
    with channel(client) as s:
        dest = checked(s, cfg, "data/" + name)
        try:
            s.lstat(dest)
        except FileNotFoundError:
            pass
        else:
            require(False, "数据目录中已存在同名文件，未覆盖")
        tmp = checked(s, cfg, "data/.rdpart_" + token)
        if offset:
            require(s.lstat(tmp).st_size == offset, "上传位置已变更，请重新选择文件")
        with s.open(tmp, "ab" if offset else "wx") as stream:
            stream.set_pipelined(True)
            while buf := file.file.read(512 * 1024):
                stream.write(buf)
                offset += len(buf)
        require(s.stat(tmp).st_size == offset, "上传长度不一致")
        if final:
            s.rename(tmp, dest)
        return {"path": dest, "part": token, "offset": offset, "finished": final}


@router.get("/ssh/{key}/download")
def download(key: str, path: str):
    client, cfg = remote(key)
    require(path, "未指定文件")
    with channel(client) as s:
        src = checked(s, cfg, path)
        require(stat.S_ISREG(s.lstat(src).st_mode), "请下载普通文件")

    def chunks():
        with channel(client) as s, s.open(checked(s, cfg, path), "rb") as f:
            while buf := f.read(131072):
                yield buf

    from urllib.parse import quote

    return StreamingResponse(
        chunks(),
        media_type="application/octet-stream",
        headers={
            "Content-Disposition": "attachment; filename*=UTF-8''"
            + quote(PurePosixPath(path).name)
        },
    )
