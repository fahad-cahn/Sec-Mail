"""The helper the browser extension talks to directly (Chrome "native messaging").

Chrome starts this program for one question and it exits after answering.
It is what lets the extension work without any setup by hand:

    {"cmd": "info"}                    where the service is, its token, is it running
    {"cmd": "start"}                   start the service (hidden) if it is not running
    {"cmd": "stop"}                    stop the service
    {"cmd": "autostart", "on": true}   start it with the computer, or not

Chrome only lets the Mailcode extension reach it (see install.ps1, and mac.py
for a Mac), and it
only ever talks to that extension, never to web pages.
"""

import json
import os
import socket
import struct
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

from mailcode import config as settings

RECEIVER = Path(__file__).resolve().parents[2]
SCRIPTS = RECEIVER.parent / "scripts"
STARTUP_LINK = Path(os.environ.get("APPDATA", "")) / "Microsoft/Windows/Start Menu/Programs/Startup/Mailcode.lnk"


MAC = sys.platform == "darwin"


def _autostart_on() -> bool:
    if MAC:
        from mailcode import mac

        return mac.autostart_on()
    return STARTUP_LINK.exists()


def _read() -> dict:
    size = sys.stdin.buffer.read(4)
    if len(size) < 4:
        return {}
    return json.loads(sys.stdin.buffer.read(struct.unpack("<I", size)[0]).decode("utf-8"))


def _write(message: dict) -> None:
    data = json.dumps(message).encode("utf-8")
    sys.stdout.buffer.write(struct.pack("<I", len(data)) + data)
    sys.stdout.buffer.flush()


def _running(port: int) -> bool:
    try:
        with socket.create_connection(("127.0.0.1", port), timeout=0.4):
            return True
    except OSError:
        return False


def _start(port: int) -> None:
    if _running(port):
        return
    if MAC:
        from mailcode import mac

        mac.start_service(port)
        _wait_until_running(port)
        return
    pythonw = Path(sys.executable).with_name("pythonw.exe")
    detached = 0x00000008 | 0x00000200  # DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP
    breakaway = 0x01000000  # so it outlives this helper even if Chrome groups its children
    command = [str(pythonw), "-m", "mailcode.server"]
    quiet = {"stdin": subprocess.DEVNULL, "stdout": subprocess.DEVNULL, "stderr": subprocess.DEVNULL}
    try:
        subprocess.Popen(command, cwd=RECEIVER, creationflags=detached | breakaway, **quiet)
    except OSError:
        subprocess.Popen(command, cwd=RECEIVER, creationflags=detached, **quiet)
    _wait_until_running(port)


def _wait_until_running(port: int) -> None:
    for _ in range(40):  # up to 10 seconds for it to listen
        if _running(port):
            return
        time.sleep(0.25)


def _stop(config: dict) -> None:
    request = urllib.request.Request(
        f"http://127.0.0.1:{config['port']}/v1/shutdown",
        method="POST",
        headers={"Authorization": f"Bearer {config['token']}"},
    )
    try:
        urllib.request.urlopen(request, timeout=5).close()
    except OSError:
        pass
    for _ in range(20):
        if not _running(config["port"]):
            return
        time.sleep(0.25)


def _autostart(on: bool) -> None:
    if MAC:
        from mailcode import mac

        mac.set_autostart(on)
        return
    arguments = ["-ShortcutOnly"] + ([] if on else ["-Remove"])
    subprocess.run(
        ["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(SCRIPTS / "autostart.ps1"), *arguments],
        capture_output=True,
        timeout=30,
        creationflags=0x08000000,  # no console window
    )


def answer(message: dict) -> dict:
    if os.environ.get("MAILCODE_NO_HOST"):
        return {"ok": False, "error": "disabled"}  # automated tests must not touch the real service
    config = settings.load()
    command = message.get("cmd")
    if message.get("origin"):
        from mailcode import firefox

        firefox.remember_origin(message["origin"])  # a Firefox saying where its copy of the extension lives
    if command == "start":
        # Stopped on purpose (tray, menu bar or settings): only a Start the
        # user pressed brings it back, not a page that happens to want a code.
        if message.get("byUser", True) or not (settings.DATA_DIR / "stopped").exists():
            _start(config["port"])
    elif command == "stop":
        _stop(config)
    elif command == "autostart":
        _autostart(bool(message.get("on")))
    elif command != "info":
        return {"ok": False, "error": "unknown command"}
    return {
        "ok": True,
        "address": f"http://127.0.0.1:{config['port']}",
        "token": config["token"],
        "running": _running(config["port"]),
        "autostart": _autostart_on(),
        "system": "mac" if MAC else "windows",
    }


def _note(command: str) -> None:
    """One line in the log per question, so it can be seen that the browser reached the helper."""
    try:
        with open(settings.DATA_DIR / "mailcode.log", "a", encoding="utf-8") as log:
            log.write(f"{time.strftime('%Y-%m-%d %H:%M:%S')},000 INFO Helper asked: {command}\n")
    except OSError:
        pass


def main() -> None:
    try:
        message = _read()
        if not os.environ.get("MAILCODE_NO_HOST"):
            _note(str(message.get("cmd"))[:20])
        _write(answer(message))
    except Exception as error:  # the extension shows this; there is no console to print to
        _write({"ok": False, "error": str(error)})


if __name__ == "__main__":
    main()
