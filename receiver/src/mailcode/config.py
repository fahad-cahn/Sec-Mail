"""Settings and private files.

Everything private sits in one folder, `receiver/data/` (ignored by git):
`config.json` with the pairing token and the account list, and one sign-in
file per mailbox. Set MAILCODE_DATA to use another folder.
"""

import json
import os
import secrets
from pathlib import Path

DATA_DIR = Path(os.environ.get("MAILCODE_DATA") or Path(__file__).resolve().parents[2] / "data")
CONFIG_FILE = DATA_DIR / "config.json"

DEFAULTS = {
    "port": 8377,
    # A code older than this is never handed out.
    "max_age_minutes": 10,
    # A code younger than this is handed out at once; otherwise the service
    # waits for a newer email first.
    "fresh_seconds": 180,
    # Keep an eye on the mailboxes all the time (slowly), so a code for a
    # desktop app can be shown by the icon near the clock. Off unless asked for.
    "always_watch": False,
    "google_credentials_file": "",
    "outlook_client_id": "",
    "accounts": [],
}

# The Microsoft app that Sec-Mail itself is registered as, so that "Add
# Outlook" works for everyone without a setup of their own. A client ID of
# this kind is not a secret: it is meant to be shipped inside the program,
# and each person still signs in to their own account. It is registered for
# personal Microsoft accounts with read-only mail access (Mail.Read) and has
# no secret. A client ID in config.json wins over it.
BUILT_IN_OUTLOOK_CLIENT_ID = "5158d896-995d-454a-92c3-18d6798b9fa0"


def outlook_client_id(config: dict) -> str:
    return config.get("outlook_client_id") or BUILT_IN_OUTLOOK_CLIENT_ID


def load() -> dict:
    """Read the settings, creating them (with a new pairing token) on first use."""
    if CONFIG_FILE.exists():
        # "utf-8-sig" also reads a file that Notepad or PowerShell saved with a marker at its start.
        config = {**DEFAULTS, **json.loads(CONFIG_FILE.read_text(encoding="utf-8-sig"))}
    else:
        config = dict(DEFAULTS)
    if not config.get("token"):
        config["token"] = secrets.token_urlsafe(32)
        save(config)
    _remember_version()
    return config


# The file's last change as this process saw it, to notice a change made by
# someone else (python -m mailcode.signin while the service runs).
_seen_version = None


def _version():
    try:
        stat = CONFIG_FILE.stat()
        return (stat.st_mtime_ns, stat.st_size)
    except OSError:
        return None


def _remember_version() -> None:
    global _seen_version
    _seen_version = _version()


def changed_elsewhere() -> bool:
    """Has config.json been changed by another program since this one last read or wrote it?"""
    now = _version()
    # A file that is gone is not a change to take up: Sec-Mail is being
    # removed, and reading it again would make a new one.
    return _seen_version is not None and now is not None and now != _seen_version


def save(config: dict) -> None:
    from mailcode.files import write_safely

    # Written in one step (a cut-off save never leaves a broken file); on a Mac
    # the file is readable by this user only.
    write_safely(CONFIG_FILE, json.dumps(config, indent=2))
    _remember_version()


def token_file(kind: str, name: str) -> Path:
    """Where the sign-in for one mailbox is saved, e.g. data/gmail_work.json."""
    return DATA_DIR / f"{kind}_{name}.json"


def add_account(config: dict, kind: str, name: str) -> None:
    accounts = [a for a in config["accounts"] if a["name"] != name]
    accounts.append({"name": name, "type": kind})
    config["accounts"] = accounts
    save(config)
