"""Sec-Mail keeping itself up to date.

Once a day, and when "Update" is clicked in the settings, Git is asked whether
there is a newer version. Git uses the GitHub sign-in that is already on this
computer; Sec-Mail never sees it, and never opens a sign-in window.

Only the `ready` branch counts. GitHub moves it to a new version after all the
tests have passed on it (.github/workflows/tests.yml).

A new version is first started from a temporary folder, with an empty data
folder of its own. Only when it answers are the files here changed. The running
programs then restart themselves (updates.py). If the new version does not start
after all, the old files come back and that version is not tried again.

Nothing is touched when files in the folder were changed by hand.
"""

import json
import logging
import os
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
import tomllib
import urllib.request
import zipfile
from pathlib import Path

from mailcode import config as settings
from mailcode import updates
from mailcode.files import write_safely

ROOT = updates.RECEIVER.parent
READY = "refs/remotes/origin/ready"
BRANCH = "main"
DAY = 24 * 3600
AGAIN_AFTER_TROUBLE = 3600  # no internet, say: do not wait a whole day
LOOK_SECONDS = 300  # how often to see whether a day has passed (asks nobody anything)
HIDDEN = {"creationflags": 0x08000000} if sys.platform == "win32" else {}  # no console window
log = logging.getLogger("mailcode")


class Trouble(Exception):
    """The update did not happen. The text is for the person."""


def _environment() -> dict:
    env = {
        **os.environ,
        "LC_ALL": "C",
        # Never ask anything: there is nobody to answer.
        "GIT_TERMINAL_PROMPT": "0",
        "GCM_INTERACTIVE": "never",
        "GIT_SSH_COMMAND": "ssh -oBatchMode=yes",
    }
    if sys.platform == "darwin":  # a program started at login does not know these places
        env["PATH"] = os.pathsep.join([env.get("PATH", ""), "/opt/homebrew/bin", "/usr/local/bin"])
    return env


def _git(*arguments: str, timeout: float = 120) -> subprocess.CompletedProcess:
    env = _environment()
    program = shutil.which("git", path=env.get("PATH"))
    if not program:
        raise Trouble("Git is not installed on this computer, so Sec-Mail cannot update itself.")
    try:
        return subprocess.run(
            [program, "-C", str(ROOT), *arguments], env=env, timeout=timeout, stdin=subprocess.DEVNULL,
            capture_output=True, text=True, encoding="utf-8", errors="replace", **HIDDEN,
        )
    except (OSError, subprocess.SubprocessError) as error:
        raise Trouble("Git did not answer. Sec-Mail tries again later.") from error


def _read(*arguments: str) -> str:
    done = _git(*arguments)
    if done.returncode:
        log.warning("git %s: %s", arguments[0], done.stderr.strip()[-300:])
        raise Trouble("Git could not read the Sec-Mail folder.")
    return done.stdout.strip()


def _fetch() -> bool:
    """Get what is new. False when no version has been marked as ready yet."""
    what = ("fetch", "--quiet", "--no-tags", "origin", f"+refs/heads/ready:{READY}")
    done = _git(*what)
    gh = shutil.which("gh", path=_environment().get("PATH"))
    if done.returncode and gh and "find remote ref" not in done.stderr:
        # Signed in with GitHub's own program only: let that one answer.
        helper = f'!"{Path(gh).as_posix()}" auth git-credential'
        key = "credential.https://github.com.helper"
        done = _git("-c", f"{key}=", "-c", f"{key}={helper}", *what)
    if not done.returncode:
        return True
    said = done.stderr
    if "find remote ref" in said:
        return False
    log.warning("Looking for a new version failed: %s", said.strip()[-300:])
    if re.search(r"resolve host|connect|timed out|network", said, re.IGNORECASE):
        raise Trouble("GitHub could not be reached. Sec-Mail tries again later.")
    raise Trouble("GitHub did not let this computer in. Sign in to GitHub again, or ask Fahad for access.")


def _contains(newer: str, older: str) -> bool:
    return _git("merge-base", "--is-ancestor", older, newer).returncode == 0


def _version_of(commit: str) -> tuple[str, list[str]]:
    project = tomllib.loads(_read("show", f"{commit}:receiver/pyproject.toml"))["project"]
    return project["version"], sorted(project.get("dependencies", []))


def _run(arguments: list[str], timeout: float, **more) -> bool:
    try:
        return subprocess.run(
            [sys.executable, *arguments], timeout=timeout, stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, **HIDDEN, **more,
        ).returncode == 0
    except (OSError, subprocess.SubprocessError):
        return False


def answers(port: int, seconds: float) -> bool:
    deadline = time.time() + seconds
    while time.time() < deadline:
        try:
            with socket.create_connection(("127.0.0.1", port), timeout=0.5):
                return True
        except OSError:
            time.sleep(0.3)
    return False


def works(commit: str) -> bool:
    """Start that version from a temporary folder, away from the mailboxes, and see whether it answers."""
    folder = Path(tempfile.mkdtemp(prefix="sec-mail-"))
    service = None
    try:
        packed = folder / "new.zip"
        _read("archive", "--format=zip", "-o", str(packed), commit, "receiver")
        with zipfile.ZipFile(packed) as archive:
            archive.extractall(folder)
        data = folder / "data"
        data.mkdir()
        with socket.socket() as free:
            free.bind(("127.0.0.1", 0))
            port = free.getsockname()[1]
        (data / "config.json").write_text(json.dumps({"port": port, "token": "trial", "accounts": []}), encoding="utf-8")
        env = {
            **os.environ, "PYTHONPATH": str(folder / "receiver" / "src"),
            "MAILCODE_DATA": str(data), "MAILCODE_TRIAL": "1",
        }
        # The same test the running programs do before they restart themselves (updates.loads).
        icon = {"win32": ", mailcode.tray", "darwin": ", mailcode.menubar"}.get(sys.platform, "")
        if not _run(["-c", f"import mailcode.server{icon}"], 60, cwd=folder, env=env):
            return False
        service = subprocess.Popen(
            [sys.executable, "-m", "mailcode.server"], cwd=folder, env=env, stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, **HIDDEN,
        )
        if not answers(port, 40):
            return False

        def ask(path, method):
            request = urllib.request.Request(
                f"http://127.0.0.1:{port}{path}", method=method, headers={"Authorization": "Bearer trial"}
            )
            with urllib.request.urlopen(request, timeout=10) as answer:
                return json.load(answer)

        try:
            fine = "accounts" in ask("/v1/status", "GET")
            ask("/v1/shutdown", "POST")
            return fine
        except (OSError, ValueError):
            return False
    finally:
        if service:
            try:
                service.wait(10)
            except subprocess.TimeoutExpired:
                service.kill()
                service.wait(5)
        shutil.rmtree(folder, ignore_errors=True)


class Updater:
    """`state` goes to the settings page as it is."""

    def __init__(self, may_change=lambda: True):
        self.may_change = may_change  # false while someone waits for a code
        self.file = settings.DATA_DIR / "update.json"
        try:
            self.saved = json.loads(self.file.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            self.saved = {}
        self.came_from = ""  # the commit to go back to if the new version does not start
        self.possible = (ROOT / ".git").exists() and not os.environ.get("MAILCODE_TRIAL")
        self.state = {
            "possible": self.possible, "running": False, "installing": "", "problem": "",
            "updated": self.saved.get("updated"),
        }
        self._one_at_a_time = threading.Lock()

    def _save(self, **changes) -> None:
        self.saved.update(changes)
        write_safely(self.file, json.dumps(self.saved, indent=2))

    # ---- When ----

    def watch(self) -> None:
        """Runs for as long as the service does."""
        if not self.possible:
            return
        time.sleep(60)  # after a start of the computer other things come first
        while True:
            if time.time() >= self.saved.get("next", 0) and self.may_change():
                self.run()
            time.sleep(LOOK_SECONDS)

    def start(self) -> None:
        """"Update" was clicked."""
        if not self.possible:
            raise Trouble("This copy was not installed with Git, so it cannot update itself.")
        if not self.state["running"]:
            self.state = {**self.state, "running": True, "problem": ""}
            threading.Thread(target=self.run, kwargs={"asked": True}, daemon=True).start()

    # ---- What ----

    def run(self, asked: bool = False) -> None:
        with self._one_at_a_time:
            self.state = {**self.state, "running": True, "installing": "", "problem": ""}
            problem, wait = "", DAY
            try:
                self._update(asked)
            except Trouble as trouble:
                problem, wait = str(trouble), AGAIN_AFTER_TROUBLE
            except Exception:
                log.exception("Updating failed")
                problem, wait = "The update did not work (see mailcode.log).", AGAIN_AFTER_TROUBLE
            try:
                self._save(next=time.time() + wait)
            except OSError:
                log.exception("Could not note when to look for a new version again")
            self.state = {**self.state, "running": False, "installing": "", "problem": problem, "updated": self.saved.get("updated")}

    def _update(self, asked: bool) -> None:
        if self.came_from or not _fetch():
            return  # one was just installed and waits for the restart, or there is none
        new, old = _read("rev-parse", READY), _read("rev-parse", "HEAD")
        if _contains(old, new):
            return
        version, packages = _version_of(new)
        if self.saved.get("bad") == new and not asked:
            return
        if _read("rev-parse", "--abbrev-ref", "HEAD") != BRANCH or not _contains(new, old) or _read(
            "status", "--porcelain", "--untracked-files=no"
        ):
            raise Trouble(f"Version {version} is there, but files in the Sec-Mail folder were changed by hand.")

        self.state = {**self.state, "installing": version}
        if packages != _version_of(old)[1] and not _run(
            ["-m", "pip", "install", "--quiet", "--disable-pip-version-check", *packages], 600
        ):
            raise Trouble(f"Version {version} needs packages that could not be installed.")
        if not works(new):
            self._save(bad=new)
            log.warning("Version %s does not start here; staying with %s.", version, updates.RUNNING)
            raise Trouble(f"Version {version} does not start on this computer. The old one keeps working.")

        deadline = time.time() + 60
        while not self.may_change():
            if time.time() > deadline:
                raise Trouble(f"Version {version} waits until no code is needed.")
            time.sleep(1)
        done = _git("merge", "--ff-only", "--quiet", new)
        if done.returncode:
            log.warning("Installing %s: %s", version, done.stderr.strip()[-300:])
            raise Trouble(f"The files of version {version} could not be put in place.")
        log.info("Version %s was downloaded.", version)
        self._firefox()
        if version == updates.RUNNING:
            return  # nothing that needs a restart: programs go by the version number
        self.came_from = old
        self._save(updated={"version": version, "when": time.time()}, bad="")

    def _firefox(self) -> None:
        # Firefox runs a copy of the extension; make it again if it is used here.
        if (ROOT / "extension-firefox").exists() and not _run(["-m", "mailcode.firefox"], 60, cwd=updates.RECEIVER):
            log.warning("The Firefox copy of the extension could not be made again.")

    # ---- Going back ----

    def make_sure(self, service: subprocess.Popen, port: int, seconds: float = 60) -> None:
        """Called by the old version after it started the new one."""
        if not self.came_from or answers(port, seconds):
            return
        log.warning("The new version did not start: going back.")
        service.kill()
        bad = _read("rev-parse", "HEAD")
        # --keep refuses, rather than overwrite, if a file was changed by hand meanwhile.
        if _git("reset", "--keep", "--quiet", self.came_from).returncode:
            log.error("Going back failed. Run the installer again.")
            return
        self._firefox()
        self._save(bad=bad, updated=None)
        updates.start("mailcode.server")
