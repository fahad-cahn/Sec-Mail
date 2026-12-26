"""Used by the installers: is everything already installed, so the download can be skipped?

    python -m mailcode.installed check RECEIVER   exit 0 if nothing needs installing
    python -m mailcode.installed mark RECEIVER    note that installing just worked

Running the installer again (after moving the folder, say) then works without
internet, as long as Sec-Mail's list of packages has not changed.
"""

import hashlib
import importlib
import sys
from pathlib import Path

NEEDED = ["msal", "requests", "google.auth", "google_auth_oauthlib"] + (
    ["cryptography", "rumps"] if sys.platform == "darwin" else []
)


def _stamp(receiver: Path) -> Path:
    return Path(sys.prefix) / "mailcode-installed.txt"


def _wanted(receiver: Path) -> str:
    return hashlib.sha256((receiver / "pyproject.toml").read_bytes()).hexdigest() + "\n" + str(receiver.resolve())


def check(receiver: Path) -> bool:
    try:
        if _stamp(receiver).read_text(encoding="utf-8") != _wanted(receiver):
            return False
        import mailcode

        if not Path(mailcode.__file__).resolve().is_relative_to(receiver.resolve()):
            return False  # installed from another copy of the folder
        for name in NEEDED:
            importlib.import_module(name)
        return True
    except Exception:
        return False


def main() -> int:
    action, receiver = sys.argv[1], Path(sys.argv[2])
    if action == "mark":
        _stamp(receiver).write_text(_wanted(receiver), encoding="utf-8")
        return 0
    return 0 if check(receiver) else 1


if __name__ == "__main__":
    sys.exit(main())
