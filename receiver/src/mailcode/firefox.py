"""Firefox, and the browsers built on it (Zen, LibreWolf, Waterfox, Floorp).

    python -m mailcode.firefox            make the extension-firefox folder
    python -m mailcode.firefox --zip X    also pack it into the file X (for signing)

Firefox runs the same extension as Chrome and Edge, but wants a few lines of
its manifest written differently. So the installer makes a copy of the
`extension` folder, named `extension-firefox`, with those lines changed. The
copy is made again every time the installer runs; do not edit it by hand.

Firefox also names an extension differently: not by its folder but by a fixed
ID, and each Firefox gives the extension's pages an address of its own
(moz-extension://…) that cannot be known beforehand. The helper writes that
address down the first time the extension asks it something, and the service
then listens to it. Only Sec-Mail's extension can reach the helper, so only
its address ends up on that list.
"""

import json
import shutil
import sys
import zipfile
from pathlib import Path

from mailcode import config as settings

ROOT = Path(__file__).resolve().parents[3]
SOURCE = ROOT / "extension"
TARGET = ROOT / "extension-firefox"
EXTENSION_ID = "mailcode@fahad-cahn.github.io"
HOST_NAME = "com.mailcode.host"
ORIGINS_FILE = settings.DATA_DIR / "native" / "firefox-origins.json"

# Only needed by Chrome: the hidden page it uses to reach the clipboard.
CHROME_ONLY = ("offscreen.html", "offscreen.js")


def manifest_for_firefox(manifest: dict) -> dict:
    changed = dict(manifest)
    # Firefox runs the background script as a page, not as a service worker.
    changed["background"] = {"scripts": ["background.js"], "type": "module"}
    changed["permissions"] = [name for name in manifest["permissions"] if name != "offscreen"]
    changed["browser_specific_settings"] = {
        "gecko": {
            "id": EXTENSION_ID,
            "strict_min_version": "128.0",
            # Sec-Mail sends nothing to its maker or anyone else.
            "data_collection_permissions": {"required": ["none"]},
        }
    }
    # Firefox would otherwise turn the extension's http:// calls to the service
    # on this computer into https:// ones, which the service does not speak.
    changed["content_security_policy"] = {"extension_pages": "script-src 'self'; object-src 'self'"}
    return changed


def build(target: Path = TARGET) -> Path:
    """Make (again) the folder Firefox loads the extension from."""
    if target.exists():
        shutil.rmtree(target)
    shutil.copytree(SOURCE, target, ignore=shutil.ignore_patterns(*CHROME_ONLY))
    manifest = json.loads((SOURCE / "manifest.json").read_text(encoding="utf-8"))
    (target / "manifest.json").write_text(json.dumps(manifest_for_firefox(manifest), indent=2) + "\n", encoding="utf-8")
    return target


def pack(file: Path, folder: Path = TARGET) -> Path:
    """Pack the folder into one file, the form Mozilla signs and Firefox installs."""
    with zipfile.ZipFile(file, "w", zipfile.ZIP_DEFLATED) as archive:
        for path in sorted(folder.rglob("*")):
            if path.is_file():
                archive.write(path, path.relative_to(folder).as_posix())
    return file


def host_manifest(wrapper: Path) -> str:
    """What tells Firefox where Sec-Mail's helper is and who may use it."""
    return json.dumps(
        {
            "name": HOST_NAME,
            "description": "Sec-Mail: lets the extension find and start its local service",
            "path": str(wrapper),
            "type": "stdio",
            "allowed_extensions": [EXTENSION_ID],
        },
        indent=2,
    )


# ---- The addresses of Sec-Mail's extension in the Firefoxes on this computer -------

def known_origins() -> list[str]:
    try:
        saved = json.loads(ORIGINS_FILE.read_text(encoding="utf-8"))
        return [origin for origin in saved if isinstance(origin, str)]
    except (OSError, ValueError):
        return []


def remember_origin(origin) -> None:
    """Called by the helper: this Firefox's copy of the extension is at `origin`."""
    if not isinstance(origin, str) or not origin.startswith("moz-extension://") or len(origin) > 80:
        return
    origins = known_origins()
    if origin in origins:
        return
    ORIGINS_FILE.parent.mkdir(parents=True, exist_ok=True)
    # The newest twenty: one per Firefox profile is plenty.
    ORIGINS_FILE.write_text(json.dumps((origins + [origin])[-20:]), encoding="utf-8")


def main() -> None:
    folder = build()
    print(f"Firefox extension folder: {folder}")
    if "--zip" in sys.argv:
        print(f"Packed: {pack(Path(sys.argv[sys.argv.index('--zip') + 1]))}")


if __name__ == "__main__":
    main()
