"""Everything that is done the Mac's way.

    python -m mailcode.mac install     what Install.command runs after Python is ready
    python -m mailcode.mac uninstall   what Uninstall.command runs
    python -m mailcode.mac restart     stop and start the service and the menu-bar icon

On a Mac, Sec-Mail starts at login through a "launch agent" (one small file
in ~/Library/LaunchAgents). It starts the menu-bar icon, which starts the
service. Nothing here needs an administrator password.
"""

import hashlib
import json
import os
import plistlib
import shutil
import signal
import socket
import subprocess
import sys
import time
from pathlib import Path

from mailcode import config as settings

RECEIVER = Path(__file__).resolve().parents[2]
EXTENSION = RECEIVER.parent / "extension"
HOST_NAME = "com.mailcode.host"
AGENT_NAME = "com.mailcode.menubar"
AGENT_FILE = Path.home() / "Library" / "LaunchAgents" / f"{AGENT_NAME}.plist"

# Firefox and the browsers built on it, in the same place.
FIREFOX_FOLDERS = {"Firefox": "Mozilla", "Zen": "zen", "LibreWolf": "LibreWolf", "Waterfox": "Waterfox", "Floorp": "Floorp"}

# Where each browser looks for helpers, under ~/Library/Application Support.
BROWSER_FOLDERS = {
    "Google Chrome": "Google/Chrome",
    "Microsoft Edge": "Microsoft Edge",
    "Brave Browser": "BraveSoftware/Brave-Browser",
    "Chromium": "Chromium",
    "Vivaldi": "Vivaldi",
    "Arc": "Arc/User Data",
}
_QUIET = {"stdin": subprocess.DEVNULL, "stdout": subprocess.DEVNULL, "stderr": subprocess.DEVNULL}


def running(port: int) -> bool:
    try:
        with socket.create_connection(("127.0.0.1", port), timeout=0.4):
            return True
    except OSError:
        return False


def start_service(port: int) -> None:
    """Start the service on its own, so it outlives whoever started it."""
    if running(port):
        return
    subprocess.Popen([sys.executable, "-m", "mailcode.server"], cwd=RECEIVER, start_new_session=True, **_QUIET)


# ---- The extension's ID, and the helper the browser starts for it -------------------

def extension_id(folder: Path = EXTENSION) -> str:
    """The ID a Chromium browser gives an extension loaded from a folder: the
    first half of a SHA-256 of the folder's real path, written with a to p."""
    digest = hashlib.sha256(os.path.realpath(folder).encode("utf-8")).digest()[:16]
    return "".join(chr(97 + (byte >> 4)) + chr(97 + (byte & 15)) for byte in digest)


def support_folder() -> Path:
    return Path.home() / "Library" / "Application Support"


def register_helper() -> list[str]:
    """Tell the browsers where Sec-Mail's helper is. Returns the browsers told."""
    native = settings.DATA_DIR / "native"
    native.mkdir(parents=True, exist_ok=True)
    wrapper = native / "host.sh"
    wrapper.write_text(f'#!/bin/sh\ncd "{RECEIVER}"\nexec "{sys.executable}" -m mailcode.host\n', encoding="utf-8")
    wrapper.chmod(0o755)
    manifest = json.dumps(
        {
            "name": HOST_NAME,
            "description": "Sec-Mail: lets the extension find and start its local service",
            "path": str(wrapper),
            "type": "stdio",
            "allowed_origins": [f"chrome-extension://{extension_id()}/"],
        },
        indent=2,
    )
    # The service and the menu-bar icon read this copy to know which extension is Sec-Mail's.
    (native / f"{HOST_NAME}.json").write_text(manifest, encoding="utf-8")
    told = []
    for browser, folder in BROWSER_FOLDERS.items():
        home = support_folder() / folder
        # Chrome and Edge always, so one installed later finds the helper too; the others only when present.
        if not home.exists() and browser not in ("Google Chrome", "Microsoft Edge"):
            continue
        hosts = home / "NativeMessagingHosts"
        hosts.mkdir(parents=True, exist_ok=True)
        (hosts / f"{HOST_NAME}.json").write_text(manifest, encoding="utf-8")
        told.append(browser)

    from mailcode import firefox

    firefox.build()  # the copy of the extension that Firefox loads
    for browser, folder in FIREFOX_FOLDERS.items():
        home = support_folder() / folder
        if not home.exists() and browser != "Firefox":
            continue
        hosts = home / "NativeMessagingHosts"
        hosts.mkdir(parents=True, exist_ok=True)
        (hosts / f"{HOST_NAME}.json").write_text(firefox.host_manifest(wrapper), encoding="utf-8")
        told.append(browser)
    return told


def unregister_helper() -> None:
    for folder in [*BROWSER_FOLDERS.values(), *FIREFOX_FOLDERS.values()]:
        hosts = support_folder() / folder / "NativeMessagingHosts"
        (hosts / f"{HOST_NAME}.json").unlink(missing_ok=True)
        # Folders the installer made for a browser that is not there (Chrome and
        # Edge are always prepared) go too, but only when they are empty.
        for empty in (hosts, hosts.parent, hosts.parent.parent if "/" in folder else None):
            if empty is None or empty == support_folder():
                continue
            try:
                empty.rmdir()
            except OSError:
                break  # not empty, or not there: leave it and everything above it


# ---- Starting at login --------------------------------------------------------------

def autostart_on() -> bool:
    return AGENT_FILE.exists()


def set_autostart(on: bool) -> None:
    """Start Sec-Mail at login, or not. What is running now is left as it is."""
    if not on:
        AGENT_FILE.unlink(missing_ok=True)
        return
    AGENT_FILE.parent.mkdir(parents=True, exist_ok=True)
    agent = {
        "Label": AGENT_NAME,
        "ProgramArguments": [sys.executable, "-m", "mailcode.menubar"],
        "WorkingDirectory": str(RECEIVER),
        "RunAtLoad": True,
        "ProcessType": "Interactive",
        "LimitLoadToSessionType": "Aqua",  # only when someone is logged in at the screen
        "StandardErrorPath": str(settings.DATA_DIR / "menubar.log"),
    }
    with open(AGENT_FILE, "wb") as file:
        plistlib.dump(agent, file)


def _mailcode_processes() -> list[int]:
    """Sec-Mail's own service and menu-bar icon, started from this folder's Python."""
    listing = subprocess.run(["/bin/ps", "-axo", "pid=,command="], capture_output=True, text=True).stdout
    found = []
    for line in listing.splitlines():
        pid, _, command = line.strip().partition(" ")
        if str(RECEIVER) in command and ("mailcode.server" in command or "mailcode.menubar" in command):
            if pid.isdigit() and int(pid) != os.getpid():
                found.append(int(pid))
    return found


def stop_everything() -> None:
    domain = f"gui/{os.getuid()}"
    subprocess.run(["/bin/launchctl", "bootout", f"{domain}/{AGENT_NAME}"], capture_output=True)
    for pid in _mailcode_processes():
        try:
            os.kill(pid, signal.SIGTERM)
        except OSError:
            pass
    time.sleep(0.5)


def start_everything() -> None:
    """Start the menu-bar icon (which starts the service) the way a login would."""
    (settings.DATA_DIR / "stopped").unlink(missing_ok=True)
    domain = f"gui/{os.getuid()}"
    loaded = subprocess.run(["/bin/launchctl", "bootstrap", domain, str(AGENT_FILE)], capture_output=True)
    if loaded.returncode != 0:
        # No screen session (for example over SSH), or macOS refused: start them directly.
        subprocess.Popen([sys.executable, "-m", "mailcode.menubar"], cwd=RECEIVER, start_new_session=True, **_QUIET)
    port = settings.load()["port"]
    for attempt in range(120):  # up to 30 seconds; the very first start is the slow one
        if running(port):
            return
        if attempt == 40:
            start_service(port)  # the icon could not start (no screen?): the service alone is enough to work
        time.sleep(0.25)


# ---- Small things the menu-bar icon needs -------------------------------------------

def copy_text(text: str) -> bool:
    try:
        return subprocess.run(["/usr/bin/pbcopy"], input=text.encode("utf-8"), timeout=5).returncode == 0
    except (OSError, subprocess.SubprocessError):
        return False


def notice(title: str, text: str) -> None:
    """A notice at the top right of the screen."""
    quote = lambda value: '"' + value.replace("\\", "\\\\").replace('"', '\\"') + '"'  # noqa: E731
    script = f"display notification {quote(text)} with title {quote(title)}"
    try:
        subprocess.Popen(["/usr/bin/osascript", "-e", script], **_QUIET)
    except OSError:
        pass


def installed_browser() -> str:
    for name in BROWSER_FOLDERS:
        if any((place / f"{name}.app").exists() for place in (Path("/Applications"), Path.home() / "Applications")):
            return name
    return ""


def open_in_browser(address: str) -> bool:
    browser = installed_browser()
    if not browser:
        return False
    return subprocess.run(["/usr/bin/open", "-a", browser, address], capture_output=True).returncode == 0


def open_settings() -> None:
    """Open the extension's settings page."""
    try:
        manifest = json.loads((settings.DATA_DIR / "native" / f"{HOST_NAME}.json").read_text(encoding="utf-8"))
        open_in_browser(manifest["allowed_origins"][0] + "options.html")
    except (OSError, ValueError, KeyError, IndexError):
        pass


# ---- Install and uninstall ----------------------------------------------------------

def install() -> None:
    from mailcode import protect

    settings.load()  # makes the settings file, with its secret, on first use
    os.chmod(settings.DATA_DIR, 0o700)
    protect.protect("ready")  # makes the key in the Keychain now, once, before anything needs it
    told = register_helper()
    stop_everything()
    set_autostart(True)
    start_everything()
    print(f"Helper registered for: {', '.join(told)}")
    print(f"Extension folder: {EXTENSION}")
    if not running(settings.load()["port"]):
        sys.exit(f"Sec-Mail's service did not start. The reason is in {settings.DATA_DIR / 'mailcode.log'}")


def uninstall(delete_data: bool) -> None:
    from mailcode import protect

    stop_everything()
    set_autostart(False)
    unregister_helper()
    if delete_data:
        protect.forget_key()
        shutil.rmtree(settings.DATA_DIR, ignore_errors=True)


def main() -> None:
    if sys.platform != "darwin":
        sys.exit("This part of Sec-Mail is for macOS. On Windows, use Install.cmd.")
    command = sys.argv[1] if len(sys.argv) > 1 else ""
    if command == "install":
        install()
    elif command == "uninstall":
        uninstall(delete_data="--delete-data" in sys.argv)
    elif command == "restart":
        stop_everything()
        start_everything()
    elif command == "id":
        print(extension_id())
    else:
        sys.exit(__doc__)


if __name__ == "__main__":
    main()
