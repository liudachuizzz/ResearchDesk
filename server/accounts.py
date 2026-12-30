"""Select a precise destination for each request, independent of other open tabs."""

import base64
import ctypes
import json
import os
import re
import shutil
import subprocess
import tempfile
import threading
from pathlib import Path
from urllib.parse import urlsplit

import httpx
from fastapi import APIRouter, HTTPException

from . import store
from .store import require

router = APIRouter(prefix="/api/accounts")
hidden = getattr(subprocess, "CREATE_NO_WINDOW", 0)
sessions = {}
login_jobs = {}
guard = threading.RLock()


def cli():
    return (
        os.getenv("RESEARCHDESK_CODEX")
        or shutil.which("codex.exe")
        or shutil.which("codex")
    )


def folder(key):
    require(re.fullmatch(r"[a-f0-9]{16}", key), "账号标识无效")
    return store.inside(store.HOME, "accounts/" + key)


def endpoint(url):
    require(isinstance(url, str), "请填写 API 根地址")
    url = url.strip().rstrip("/")
    try:
        u = urlsplit(url)
        _ = u.port
    except ValueError as exc:
        raise HTTPException(400, "请检查 API 地址和端口") from exc
    require(
        u.hostname
        and not any(c.isspace() or ord(c) < 32 or c == "\\" for c in url)
        and "@" not in u.netloc
        and (
            u.scheme == "https"
            or u.scheme == "http"
            and u.hostname in ("127.0.0.1", "localhost", "::1")
        )
        and not (u.username or u.password or u.query or u.fragment)
        and len(url) <= 500,
        "服务地址需为 HTTPS 或本机 HTTP 的 API 根地址，请勿附带密钥或参数",
    )
    require(
        not u.path.endswith(("/models", "/chat/completions")),
        "只填 API 根地址，例如 https://api.openai.com/v1",
    )
    return url


def model_id(value):
    require(
        isinstance(value, str)
        and (not value or re.fullmatch(r"[\w][\w.:/+@-]{0,199}", value)),
        "请输入有效的模型 ID",
    )
    return value


def protect(value, decode=False):
    """Windows user-scoped DPAPI. No plaintext or keys in the portable backup."""
    require(os.name == "nt", "当前平台只支持将密钥保留到服务关闭")

    class Blob(ctypes.Structure):
        _fields_ = [("length", ctypes.c_uint32), ("pointer", ctypes.c_void_p)]

    buf = ctypes.create_string_buffer(value)
    src = Blob(len(value), ctypes.addressof(buf))
    dst = Blob()
    function = (
        ctypes.windll.crypt32.CryptUnprotectData
        if decode
        else ctypes.windll.crypt32.CryptProtectData
    )
    ok = function(ctypes.byref(src), None, None, None, None, 1, ctypes.byref(dst))
    require(ok, "系统未能读写受保护的密钥，请重新输入或仅在本次使用")
    try:
        return ctypes.string_at(dst.pointer, dst.length)
    finally:
        ctypes.windll.kernel32.LocalFree(ctypes.c_void_p(dst.pointer))


def listing():
    profiles = [
        {
            "id": "codex",
            "kind": "codex",
            "name": "本机默认登录",
            "model": "",
            "fixed": True,
        }
    ]
    if base := os.getenv("RESEARCHDESK_API_BASE"):
        try:
            base = endpoint(base)
        except HTTPException:
            base = "环境配置无效"
        profiles.append(
            {
                "id": "compatible",
                "kind": "compatible",
                "name": "环境变量",
                "base": base,
                "model": os.getenv("RESEARCHDESK_MODEL", ""),
                "fixed": True,
            }
        )
    for path in sorted((store.HOME / "accounts").glob("*/profile.json")):
        try:
            card = json.loads(path.read_text("utf-8"))
            if card["id"] != path.parent.name:
                continue
            profiles.append(
                {
                    **card,
                    "locked": card.get("storage") == "session"
                    and card["id"] not in sessions,
                }
            )
        except (OSError, ValueError, KeyError):
            continue
    return profiles


def profile(key):
    account = next((a for a in listing() if a["id"] == key), None)
    require(account, "找不到所选账号，请重新选择", 404)
    return account


def secret(account):
    k = account["id"]
    if k == "compatible":
        return os.getenv("RESEARCHDESK_API_KEY", "")
    if account.get("storage") == "windows":
        path = folder(k) / "secret.bin"
        require(path.exists(), "受保护的密钥不可用，请更新")
        return protect(path.read_bytes(), True).decode()
    if account.get("storage") == "session":
        require(k in sessions, "服务已重启，请在账号设置重新输入密钥")
        return sessions[k]
    return ""


def save_key(a, body):
    k = a["id"]
    require(isinstance(body.get("token", ""), str), "请检查密钥格式")
    token = body.get("token", "").strip()
    require(
        len(token) <= 8192 and all(33 <= ord(c) < 127 for c in token),
        "密钥含空格、换行或不支持的字符",
    )
    require(
        token
        or urlsplit(a["base"]).hostname in ("localhost", "127.0.0.1", "::1")
        or body.get("noKey") is True,
        "请填写密钥或明确选择无密钥接口",
    )
    storage = ("windows" if body.get("remember") else "session") if token else "none"
    path = folder(k) / "secret.bin"
    if storage == "windows":
        temp = path.with_suffix(".tmp")
        temp.write_bytes(protect(token.encode()))
        temp.replace(path)
    else:
        path.unlink(missing_ok=True)
    if storage == "session":
        sessions[k] = token
    else:
        sessions.pop(k, None)
    a["storage"] = storage


def persist(card):
    file = folder(card["id"]) / "profile.json"
    tmp = file.with_suffix(".tmp")
    card.pop("locked", None)
    tmp.write_text(json.dumps(card, ensure_ascii=False), "utf-8")
    tmp.replace(file)


@router.get("")
def accounts():
    return {"profiles": listing(), "windows": os.name == "nt", "cli": bool(cli())}


@router.post("")
def create(body: dict):
    require(
        isinstance(body.get("name", ""), str)
        and isinstance(body.get("model", ""), str),
        "请输入账号名称与模型 ID",
    )
    name = body.get("name", "").strip()
    kind = body.get("kind")
    require(kind in ("codex", "compatible"), "请选择服务")
    require(
        1 <= len(name) <= 50 and name.isprintable(), "请为账号设置本地名称，最多 50 字"
    )
    with guard:
        require(
            all(p["name"].casefold() != name.casefold() for p in listing()),
            "该账号名已存在",
        )
        k = store.uid()
        card = {
            "id": k,
            "kind": kind,
            "name": name,
            "model": model_id(body.get("model", "").strip()),
        }
        if kind == "compatible":
            card["base"] = endpoint(body.get("base", ""))
        root = folder(k)
        root.mkdir(parents=True, mode=0o700)
        try:
            if kind == "compatible":
                save_key(card, body)
            else:
                (root / "codex").mkdir(mode=0o700)
            persist(card)
        except Exception:
            sessions.pop(k, None)
            shutil.rmtree(root, ignore_errors=True)
            raise
    return card


@router.post("/{key}/key")
def rotate(key: str, body: dict):
    with guard:
        a = profile(key)
        require(
            not a.get("fixed") and a["kind"] == "compatible",
            "请在环境变量或登录工具内更新此账号",
        )
        save_key(a, body)
        persist(a)
        return a


@router.delete("/{key}")
def remove(key: str):
    with guard:
        a = profile(key)
        require(not a.get("fixed"), "不能删除内置配置")
        require(key not in login_jobs, "请先完成账号登录")
        root = folder(key)
        require(root.parent == store.HOME / "accounts", "非法账号目录")
        shutil.rmtree(root)
        sessions.pop(key, None)
        return {"removed": True}


def codex_env(a):
    env = os.environ.copy()
    if a["id"] != "codex":
        env["CODEX_HOME"] = str(folder(a["id"]) / "codex")
        for k in (
            "OPENAI_API_KEY",
            "OPENAI_BASE_URL",
            "CODEX_API_KEY",
            "CODEX_ACCESS_TOKEN",
        ):
            env.pop(k, None)
    return env


def program():
    path = cli()
    require(path, "未检测到 Codex CLI，请安装并登录，或添加兼容接口")
    return path


def logged_in(a):
    with tempfile.TemporaryDirectory(dir=store.HOME / "tmp") as tmp:
        try:
            status = subprocess.run(
                [program(), "login", "status"],
                cwd=tmp,
                env=codex_env(a),
                capture_output=True,
                timeout=12,
                creationflags=hidden,
            )
        except (OSError, subprocess.TimeoutExpired) as exc:
            raise HTTPException(
                502, "无法读取 Codex 登录状态，请检查可执行文件和登录情况"
            ) from exc
    return status.returncode == 0


@router.post("/{key}/login")
def login(key: str):
    a = profile(key)
    require(
        a["kind"] == "codex" and not a.get("fixed"),
        "本机默认账号请通过 Codex 登录。可添加独立账号切换。",
    )
    with guard:
        require(not login_jobs, "另一个登录窗口尚未完成")
        require(not logged_in(a), "账号已经登录，切换身份请另建账号")
        proc = subprocess.Popen(
            [program(), "login"],
            cwd=folder(key),
            env=codex_env(a),
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            creationflags=hidden,
        )
        login_jobs[key] = proc

    def watch():
        try:
            proc.wait(timeout=300)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait()
        finally:
            with guard:
                login_jobs.pop(key, None)

    threading.Thread(target=watch, daemon=True).start()
    return {"pending": True}


@router.get("/{key}/login")
def login_status(key: str):
    a = profile(key)
    require(a["kind"] == "codex", "仅支持 Codex 登录")
    return {
        "pending": key in login_jobs,
        "loggedIn": False if key in login_jobs else logged_in(a),
    }


EFFORTS = {
    "none": "关闭",
    "minimal": "极低",
    "low": "低",
    "medium": "中",
    "high": "高",
    "xhigh": "超高",
    "max": "最高",
    "ultra": "Ultra",
    "persistent": "持续",
}


def codex_model_card(item):
    card = {
        "id": item.get("model") or item.get("id"),
        "default": bool(item.get("isDefault")),
    }
    if isinstance(item.get("inputModalities"), list):
        card["vision"] = "image" in item["inputModalities"]
    raw = item.get("supportedReasoningEfforts")
    if isinstance(raw, list):
        levels = [x.get("reasoningEffort") if isinstance(x, dict) else x for x in raw]
        card["efforts"] = [level for level in EFFORTS if level in levels]
        default = item.get("defaultReasoningEffort")
        if default in card["efforts"]:
            card["defaultEffort"] = default
    return card


def codex_models(account):
    # Only the app-server's public model/list and account/read responses are used.
    with (
        tempfile.TemporaryDirectory(
            dir=store.HOME / "tmp", ignore_cleanup_errors=True
        ) as tmp,
        subprocess.Popen(
            [program(), "app-server"],
            cwd=tmp,
            env=codex_env(account),
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            creationflags=hidden,
        ) as proc,
    ):
        limit = threading.Timer(25, proc.kill)
        limit.start()

        def send(message):
            proc.stdin.write((json.dumps(message) + "\n").encode())
            proc.stdin.flush()

        items = []
        identity = ""
        ready = False
        viewed = False
        try:
            send(
                {
                    "id": 1,
                    "method": "initialize",
                    "params": {
                        "clientInfo": {
                            "name": "researchdesk",
                            "title": "ResearchDesk",
                            "version": "0.3.0",
                        }
                    },
                }
            )
            for line in proc.stdout:
                data = json.loads(line)
                result = data.get("result") or {}
                if data.get("id") == 1:
                    send({"method": "initialized", "params": {}})
                    send(
                        {
                            "id": 2,
                            "method": "account/read",
                            "params": {"refreshToken": False},
                        }
                    )
                    send({"id": 3, "method": "model/list", "params": {"limit": 100}})
                elif data.get("id") == 2:
                    user = result.get("account") or {}
                    email = user.get("email") or ""
                    if "@" in email:
                        prefix, domain = email.split("@", 1)
                        identity = f"{prefix[:1]}***@{domain}"
                    elif user.get("type") == "apiKey":
                        identity = "API Key"
                    elif user.get("type"):
                        identity = "ChatGPT"
                    viewed = True
                elif data.get("id") == 3:
                    items.extend(
                        [
                            codex_model_card(x)
                            for x in result.get("data", [])
                            if not x.get("hidden")
                        ]
                    )
                    if result.get("nextCursor") and len(items) < 500:
                        send(
                            {
                                "id": 3,
                                "method": "model/list",
                                "params": {
                                    "cursor": result["nextCursor"],
                                    "limit": 100,
                                },
                            }
                        )
                    else:
                        ready = True
                if ready and viewed:
                    break
        finally:
            limit.cancel()
            if proc.poll() is None:
                proc.stdin.close()
                try:
                    proc.wait(timeout=3)
                except subprocess.TimeoutExpired:
                    proc.kill()
                    proc.wait()
    require(items, "未取得 Codex 模型列表，可手动填写模型 ID 或使用默认模型", 502)
    return {"models": items, "identity": identity}


class VisionUnavailable(HTTPException):
    def __init__(self):
        super().__init__(422, "所选模型不支持插图，请使用本机识别的文字")


def request_api(a, path, payload=None):
    root = endpoint(a.get("base", ""))
    token = secret(a)
    headers = {"Authorization": "Bearer " + token} if token else {}
    try:
        response = httpx.request(
            "POST" if payload else "GET",
            root + path,
            headers=headers,
            json=payload,
            timeout=300 if payload else 20,
            follow_redirects=False,
        )
        if (
            payload
            and response.status_code in (400, 415, 422)
            and isinstance(payload["messages"][0]["content"], list)
            and re.search(
                r"image|vision|multimodal|图像|图片|多模态", response.text[:1600], re.I
            )
        ):
            raise VisionUnavailable()
        messages = {
            401: "账号认证失败，请检查密钥",
            403: "该账号没有访问权限",
            404: "接口不存在，请检查 API 根地址或手动填写模型 ID",
            429: "服务限流或额度不足，请检查账号",
        }
        if (
            payload
            and "reasoning_effort" in payload
            and response.status_code in (400, 422)
        ):
            messages[response.status_code] = (
                "服务拒绝了请求。请检查模型是否支持所选推理强度，可选「默认」后重试"
            )
        require(
            response.is_success,
            messages.get(
                response.status_code,
                f"服务返回 HTTP {response.status_code}，请检查模型和接口",
            ),
            502,
        )
        return response.json()
    except (httpx.HTTPError, ValueError) as e:
        raise HTTPException(502, "无法读取服务响应，请检查地址、网络和接口格式") from e


@router.post("/{key}/models")
def discover_models(key: str):
    a = profile(key)
    if a["kind"] == "codex":
        require(logged_in(a), "该账号尚未登录，请先登录")
        return codex_models(a)
    data = request_api(a, "/models")
    require(
        isinstance(data, dict) and isinstance(data.get("data"), list),
        "此服务未提供标准模型列表，请手填模型 ID",
    )
    models = [
        {"id": m["id"], "default": m["id"] == a["model"]}
        for m in data["data"]
        if isinstance(m, dict) and isinstance(m.get("id"), str)
    ]
    require(models, "该账号没有可用模型，请手填模型 ID")
    return {"models": models[:1000]}


def resolve(selection):
    if selection is None:
        selection = "codex"
    if isinstance(selection, str):
        selection = {"account": selection}
    require(isinstance(selection, dict), "请选择账号和模型")
    a = profile(selection.get("account"))
    model = model_id(selection.get("model", "") or a["model"])
    if a["kind"] == "compatible":
        require(model, "请在账号设置中选择模型")
        require(not a.get("locked"), "请在账号设置重新输入密钥")
    effort = selection.get("effort", "")
    require(
        isinstance(effort, str) and (not effort or effort in EFFORTS),
        "请选择有效的推理强度",
    )
    return a, model, effort


def destination(selection):
    account, model, effort = resolve(selection)
    suffix = " · 推理" + EFFORTS[effort] if effort else ""
    return account["name"] + " · " + (model or "Codex 默认") + suffix


def run_model(prompt, selection, images=()):
    a, model, effort = resolve(selection)
    if a["kind"] == "compatible":
        payload = {"model": model, "messages": [{"role": "user", "content": prompt}]}
        if images:
            payload["messages"][0]["content"] = [
                {"type": "text", "text": prompt},
                *[
                    {
                        "type": "image_url",
                        "image_url": {
                            "url": "data:image/png;base64,"
                            + base64.b64encode(png).decode("ascii")
                        },
                    }
                    for png in images
                ],
            ]
        if effort:
            payload["reasoning_effort"] = effort
        data = request_api(a, "/chat/completions", payload)
        try:
            choice = data["choices"][0]
            content = choice["message"]["content"]
            require(
                choice.get("finish_reason") != "length",
                "模型因输出长度限制中断，未保存，请尝试减少输入",
                502,
            )
            require(isinstance(content, str) and content.strip(), "模型返回空消息", 502)
            return content.strip()
        except (KeyError, IndexError, TypeError) as e:
            raise HTTPException(
                502, "响应中没有标准聊天消息，请检查服务和模型类型"
            ) from e
    with tempfile.TemporaryDirectory(dir=store.HOME / "tmp") as tmp:
        out = Path(tmp) / "reply.txt"
        command = [
            program(),
            "exec",
            "--ignore-user-config",
            "--ephemeral",
            "--sandbox",
            "read-only",
            "--skip-git-repo-check",
            "-C",
            tmp,
            "--output-last-message",
            str(out),
        ]
        for i, png in enumerate(images):
            file = Path(tmp) / f"figure-{i + 1}.png"
            file.write_bytes(png)
            command.extend(["--image", str(file)])
        if model:
            command.extend(["--model", model])
        if effort:
            command.extend(["--effort", effort])
        try:
            result = subprocess.run(
                [*command, "-"],
                input=prompt.encode(),
                cwd=tmp,
                env=codex_env(a),
                capture_output=True,
                timeout=360,
                creationflags=hidden,
            )
        except OSError as e:
            raise HTTPException(
                502, "无法启动 Codex，请检查可执行文件路径和执行权限"
            ) from e
        except subprocess.TimeoutExpired as e:
            raise HTTPException(504, "Codex 等待超时，未保存此次结果") from e
        error = result.stderr.decode(errors="replace").lower()
        message = "Codex 没有返回结果，请检查所选账号、模型权限、网络和 CLI 版本"
        if (
            result.returncode
            and images
            and re.search(
                r"(?:image|vision).{0,55}(?:not supported|unsupported)|does not support.{0,35}image|unexpected argument .--image",
                error,
            )
        ):
            raise VisionUnavailable()
        if "usage limit" in error or "quota" in error:
            message = "已达到所选账号的模型额度，请切换账号或稍后继续"
        elif effort and (
            "--effort" in error
            or "reasoning effort" in error
            or "reasoning_effort" in error
        ):
            message = "当前模型或 Codex CLI 未接受所选推理强度。请改用「默认」或更新 CLI 后重试"
        require(result.returncode == 0 and out.is_file(), message, 502)
        text = out.read_text("utf-8").strip()
        require(text, message, 502)
        return text
