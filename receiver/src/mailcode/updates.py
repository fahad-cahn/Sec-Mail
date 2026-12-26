"""Notice that a newer Sec-Mail is in the folder, so a running one can restart itself.

The extension restarts when the version in its folder changes; this does the
same for the service and the icon near the clock. The new code is tried first
in a process of its own: a broken or half-copied update is left alone and the
running version carries on.
"""

import logging
import re
import subprocess
import sys
import threading
import time
from pathlib import Path

RECEIVER = Path(__file__).resolve().parents[2]
CODE = Path(__file__).resolve().parent
LOOK_SECONDS = 20
SETTLED_SECONDS = 10  # files changed more recently than this may still be arriving
log = logging.getLogger("mailcode")


def version_on_disk() -> str:
    try:
        text = (RECEIVER / "pyproject.toml").read_text(encoding="utf-8")
    except (OSError, ValueError):
        return ""
    found = re.search(r'^version\s*=\s*"([^"]+)"', text, re.MULTILINE)
    return found[1] if found else ""


RUNNING = version_on_disk()  # read once, when this program started


def settled() -> bool:
    try:
        newest = max(file.stat().st_mtime for file in [*CODE.rglob("*.py"), RECEIVER / "pyproject.toml"])
    except OSError:
        return False
    return time.time() - newest > SETTLED_SECONDS


def loads(module: str) -> bool:
    """Does the code in the folder load? Tried in a process of its own."""
    try:
        done = subprocess.run(
            [sys.executable, "-c", f"import {module}"], cwd=RECEIVER, timeout=60,
            stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            creationflags=0x08000000 if sys.platform == "win32" else 0,  # no console window
        )
    except (OSError, subprocess.SubprocessError):
        return False
    return done.returncode == 0


def start(module: str, *arguments: str) -> subprocess.Popen:
    """Start a Sec-Mail program on its own, so it outlives this one."""
    apart = {"creationflags": 0x00000008 | 0x00000200} if sys.platform == "win32" else {"start_new_session": True}
    return subprocess.Popen(
        [sys.executable, "-m", module, *arguments], cwd=RECEIVER,
        stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, **apart,
    )


class Watcher:
    """Looks in the background; `ready` becomes true once a newer version can be started."""

    def __init__(self, module: str):
        self.module = module
        self.ready = False
        self._broken = ""  # a version that did not load, already written to the log
        threading.Thread(target=self._run, daemon=True).start()

    def _run(self) -> None:
        while True:
            time.sleep(LOOK_SECONDS)
            self.look()

    def look(self) -> None:
        version = version_on_disk()
        if not version or version == RUNNING:
            self.ready = False
            return
        if self.ready or not settled():
            return
        self.ready = loads(self.module)
        if not self.ready and self._broken != version:
            self._broken = version
            log.warning("Version %s is in the folder but does not load; still running %s.", version, RUNNING)
