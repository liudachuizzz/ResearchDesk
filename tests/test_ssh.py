"""Loopback SSH/SFTP integration with a disposable server. Never contacts a cloud instance."""

import asyncio
import io
import json
import secrets
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi import HTTPException, UploadFile

try:
    import asyncssh
except ImportError:
    asyncssh = None
from server import jobs, projects, remote, store


@unittest.skipIf(asyncssh is None, "install asyncssh to run the SSH integration tests")
class TestSSH(unittest.IsolatedAsyncioTestCase):
    async def test_upload_disconnect_recover(self):
        token = secrets.token_urlsafe()
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp).resolve()
            hostroot = base / "remote"
            local = base / "local"
            for d in (hostroot, local, local / "runs", local / "projects"):
                d.mkdir()
            from contextlib import ExitStack

            with ExitStack() as stack:
                for m, k, v in [
                    (store, "HOME", local),
                    (jobs, "RUNS", local / "runs"),
                    (projects, "PROJECTS", local / "projects"),
                ]:
                    stack.enter_context(patch.object(m, k, v))
                store.init()

                class Fixture(asyncssh.SSHServer):
                    def password_auth_supported(self):
                        return True

                    def validate_password(self, username, password):
                        return username == "tester" and password == token

                tasks = []
                work = hostroot / "home" / "test" / "desk"

                async def run(process):
                    if (
                        process.command
                        == "umask 077; mkdir -p /home/test/desk/runs /home/test/desk/data"
                    ):
                        (work / "runs").mkdir(parents=True, exist_ok=True)
                        (work / "data").mkdir(parents=True, exist_ok=True)
                    elif (
                        process.command.startswith("cd /home/test/desk/runs/")
                        and "nohup python3 worker.py" in process.command
                    ):
                        # Emulate POSIX nohup on Windows, running only this test's own program.
                        folder = (
                            work / "runs" / process.command.split(" ")[1].split("/")[-1]
                        )
                        spec = json.loads((folder / "spec.json").read_text())
                        spec["python"] = sys.executable
                        (folder / "spec.json").write_text(json.dumps(spec))
                        child = await asyncio.create_subprocess_exec(
                            sys.executable, str(folder / "worker.py"), cwd=folder
                        )
                        tasks.append(child)
                        process.stdout.write(str(child.pid) + "\n")
                    else:
                        process.exit(1)
                        return
                    process.exit(0)

                listener = await asyncssh.create_server(
                    Fixture,
                    "127.0.0.1",
                    0,
                    server_host_keys=[asyncssh.generate_private_key("ssh-ed25519")],
                    process_factory=run,
                    sftp_factory=lambda ch: asyncssh.SFTPServer(
                        ch, chroot=str(hostroot)
                    ),
                )
                cfg = dict(
                    host="127.0.0.1",
                    port=listener.get_port(),
                    user="tester",
                    root="/home/test/desk",
                    confirm=True,
                    password=token,
                )
                try:
                    pin = await asyncio.to_thread(remote.probe, cfg)
                    with self.assertRaises(HTTPException):
                        await asyncio.to_thread(
                            remote.connect, {**cfg, "fingerprint": "SHA256:invalid"}
                        )
                    cfg["fingerprint"] = pin["fingerprint"]
                    host = await asyncio.to_thread(remote.connect, cfg)
                    cfg["id"] = host["id"]
                    self.assertNotIn(token, json.dumps(store.records("host:")))

                    def chunk(data):
                        return UploadFile(io.BytesIO(data), filename="demo.txt")

                    piece = await asyncio.to_thread(
                        remote.upload, host["id"], chunk(b"first"), 0, "", False
                    )
                    self.assertEqual(piece["offset"], 5)
                    await asyncio.to_thread(
                        remote.upload,
                        host["id"],
                        chunk(b"second"),
                        5,
                        piece["part"],
                        True,
                    )
                    self.assertEqual(
                        (work / "data/demo.txt").read_bytes(), b"firstsecond"
                    )
                    with self.assertRaises(HTTPException):
                        await asyncio.to_thread(
                            remote.upload, host["id"], chunk(b"third")
                        )
                    src = base / "testproject"
                    src.mkdir()
                    (src / "main.py").write_text(
                        'import time\ntime.sleep(.75)\nprint("epoch=1 f1=0.55")\n'
                    )
                    v = projects.snapshot(
                        dict(
                            name="test",
                            path=str(src),
                            project="test",
                            files=["main.py"],
                            entry="main.py",
                        )
                    )
                    job = await asyncio.to_thread(
                        jobs.submit,
                        dict(
                            confirmed=True,
                            host=host["id"],
                            version=v["id"],
                            transfer=["main.py"],
                            seconds=30,
                        ),
                    )
                    await asyncio.to_thread(remote.disconnect, host["id"])
                    self.assertTrue(
                        (await asyncio.to_thread(jobs.detail, job["id"]))["offline"]
                    )
                    await asyncio.wait_for(tasks[0].wait(), 22)
                    await asyncio.to_thread(remote.connect, cfg)
                    result = await asyncio.to_thread(jobs.detail, job["id"])
                    self.assertFalse(result["offline"])
                    self.assertEqual(result["state"], "success", result.get("log"))
                    self.assertEqual(result["metrics"][0]["f1"], 0.55)
                    files = await asyncio.to_thread(
                        remote.files, host["id"], "runs/" + job["id"]
                    )
                    self.assertIn("console.log", [f["name"] for f in files])
                    with self.assertRaises(HTTPException):
                        await asyncio.to_thread(remote.files, host["id"], "../../")
                finally:
                    if cfg.get("id"):
                        await asyncio.to_thread(remote.disconnect, cfg["id"])
                    for proc in tasks:
                        if proc.returncode is None:
                            proc.terminate()
                            await proc.wait()
                    listener.close()
                    await listener.wait_closed()
