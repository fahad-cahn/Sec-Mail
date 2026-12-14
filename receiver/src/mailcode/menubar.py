"""Mailcode's icon in the Mac's menu bar (the Mac's version of tray.py).

Click it to:
  - copy the newest emailed code, for a program that is not in the browser
  - pause Mailcode for an hour, or start and stop it
  - open the settings

It also brings the service back if it ever stops by accident and, when
"Show codes for other programs" is on, shows a notice for a code that arrives
without any page having asked for it.

    python -m mailcode.menubar
"""

import fcntl
import json
import sys
import threading
import time
import urllib.request
from pathlib import Path

from mailcode import config as settings
from mailcode import mac

ICON_FILE = mac.EXTENSION / "icons" / "48.png"


def ask(config: dict, path: str, method: str = "GET", timeout: float = 5) -> dict:
    """One question to the service. Answers {} when it cannot be reached."""
    request = urllib.request.Request(
        f"http://127.0.0.1:{config['port']}{path}", method=method, headers={"Authorization": f"Bearer {config['token']}"}
    )
    try:
        with urllib.request.urlopen(request, timeout=timeout) as answer:
            return json.load(answer)
    except (OSError, ValueError):
        return {}


def sender_of(item: dict) -> str:
    return item.get("sender_name") or item.get("sender_email", "").split("@")[-1] or "an email"


def stopped_on_purpose() -> bool:
    return (settings.DATA_DIR / "stopped").exists()


def build():
    import rumps

    class Menubar(rumps.App):
        def __init__(self):
            icon = str(ICON_FILE) if ICON_FILE.exists() else None
            super().__init__("Mailcode", title=None if icon else "Mailcode", icon=icon, quit_button=None)
            self.config = settings.load()
            self.is_running = False
            self.was_running = False
            self.paused = 0.0
            self.restarted_at = 0.0
            self.noticed: set[str] = set()  # codes already shown in a notice
            self.newest: dict | None = None  # the answer to "Copy the newest code", handed over by its thread
            self.ticks = 0

            self.state = rumps.MenuItem("Mailcode is starting…")
            self.copy_item = rumps.MenuItem("Copy the newest code", callback=self.copy_newest)
            self.pause_item = rumps.MenuItem("Pause for an hour", callback=self.pause)
            self.power_item = rumps.MenuItem("Stop", callback=self.start_or_stop)
            self.menu = [
                self.state,
                None,
                self.copy_item,
                self.pause_item,
                self.power_item,
                rumps.MenuItem("Settings", callback=lambda _: mac.open_settings()),
                None,
                rumps.MenuItem("Hide this icon", callback=lambda _: rumps.quit_application()),
            ]
            self.timer = rumps.Timer(self.tick, 1)
            self.timer.start()

        def refresh(self) -> None:
            self.is_running = mac.running(self.config["port"])
            if self.is_running:
                when = time.strftime("%H:%M", time.localtime(self.paused))
                self.state.title = f"Paused until {when}" if self.paused else "Mailcode is running"
            else:
                self.state.title = "Mailcode is stopped"
            self.copy_item.set_callback(self.copy_newest if self.is_running else None)
            self.pause_item.set_callback(self.pause if self.is_running else None)
            self.pause_item.title = "Resume" if self.paused else "Pause for an hour"
            self.power_item.title = "Stop" if self.is_running else "Start"

        def tick(self, _) -> None:
            """Once a second: hand over a code that was fetched. Every third
            second: keep the menu true, bring a crashed service back, and show
            a code that arrived for a program outside the browser."""
            if self.newest is not None:
                item, self.newest = self.newest, None
                self.show_newest(item)
            self.ticks += 1
            if self.ticks % 3:
                return
            self.refresh()
            if self.is_running:
                self.was_running = True
                if self.ticks % 30 == 0:
                    self.config = settings.load()  # "watch all the time" may have been switched on or off
                    self.paused = float(ask(self.config, "/v1/ping", timeout=2).get("paused_until") or 0)
                if self.config.get("always_watch"):
                    item = ask(self.config, "/v1/unseen", timeout=2).get("item")
                    if item and item["key"] not in self.noticed:
                        self.noticed.add(item["key"])
                        mac.notice(f"Code {item['code']}", f"From {sender_of(item)}. Copy it from the Mailcode icon in the menu bar.")
            elif self.was_running and not stopped_on_purpose() and time.time() - self.restarted_at > 30:
                # It was running and nobody asked it to stop: it crashed. Bring it back.
                self.restarted_at = time.time()
                mac.start_service(self.config["port"])

        def copy_newest(self, _) -> None:
            mac.notice("Looking for the newest code…", "This can take up to 45 seconds.")

            def fetch():  # on a thread of its own: waiting for an email must not freeze the menu
                self.newest = ask(self.config, "/v1/code?site=&wait=45", timeout=60)

            threading.Thread(target=fetch, daemon=True).start()

        def show_newest(self, item: dict) -> None:
            if item.get("code"):
                self.noticed.add(item.get("key", ""))
                copied = mac.copy_text(item["code"])
                mac.notice(f"Code {item['code']}" + (" copied" if copied else ""), f"From {sender_of(item)}.")
            elif item.get("paused_until"):
                mac.notice("Mailcode is paused", "Resume it from this menu first.")
            else:
                mac.notice("No new code", "No email with a code arrived in the last few minutes.")

        def pause(self, _) -> None:
            ask(self.config, f"/v1/pause?minutes={0 if self.paused else 60}", "POST")
            self.paused = float(ask(self.config, "/v1/ping", timeout=2).get("paused_until") or 0)
            self.refresh()

        def start_or_stop(self, _) -> None:
            if self.is_running:
                ask(self.config, "/v1/shutdown", "POST")
                self.was_running = False
            else:
                (settings.DATA_DIR / "stopped").unlink(missing_ok=True)
                mac.start_service(self.config["port"])
            time.sleep(1.5)
            self.refresh()

    return Menubar()


def main() -> None:
    if sys.platform != "darwin":
        sys.exit("The menu-bar icon is for macOS. On Windows, run mailcode.tray.")
    # One icon only: a second copy leaves at once.
    settings.DATA_DIR.mkdir(parents=True, exist_ok=True)
    lock = open(settings.DATA_DIR / "menubar.lock", "w")
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        return
    (settings.DATA_DIR / "stopped").unlink(missing_ok=True)  # starting Mailcode means it should run
    mac.start_service(settings.load()["port"])
    try:
        # A menu-bar program, not one with a Dock icon.
        from AppKit import NSBundle

        details = NSBundle.mainBundle().localizedInfoDictionary() or NSBundle.mainBundle().infoDictionary()
        details["LSUIElement"] = "1"
    except Exception:
        pass
    build().run()


if __name__ == "__main__":
    main()
