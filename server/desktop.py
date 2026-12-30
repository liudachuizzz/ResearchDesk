"""Serve the packaged desktop app while its private parent pipe stays open."""

import asyncio
import os
import socket
import threading

import uvicorn


def bind(preferred):
    # Bind before announcing a port. An existing browser instance (or an
    # unrelated service) must never supply the UI for this desktop window.
    sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    try:
        if hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        try:
            sock.bind(("127.0.0.1", preferred))
        except OSError:
            sock.bind(("127.0.0.1", 0))
        return sock
    except BaseException:
        sock.close()
        raise


async def serve(sock):
    from .main import app

    port = sock.getsockname()[1]
    config = uvicorn.Config(
        app,
        host="127.0.0.1",
        port=port,
        access_log=False,
        log_level="warning",
        timeout_graceful_shutdown=10,
    )
    server = uvicorn.Server(config)

    def watch_parent():
        try:
            os.read(0, 1)
        finally:
            server.should_exit = True

    threading.Thread(target=watch_parent, daemon=True).start()
    task = asyncio.create_task(server.serve(sockets=[sock]))
    while not server.started and not task.done():
        await asyncio.sleep(0.02)
    if server.started:
        print(f"READY {port}", flush=True)
    await task


if __name__ == "__main__":
    with bind(int(os.environ.get("RESEARCHDESK_PORT", "8726"))) as listener:
        asyncio.run(serve(listener))
