"""The Mailcode icon near the clock.

A small program of its own. It shows whether the service is running and offers
Start, Stop, Pause and Settings from a right-click menu. It starts the service
when it starts (so "start with Windows" launches this), and starts it again if
it ever stops without being asked to.

It also brings codes to programs outside the browser: "Copy the newest code"
in the menu, and, when "watch all the time" is switched on in the settings, a
Windows notice whenever a code arrives that no browser page took. Ctrl+Alt+O
types the newest code into the program in front.

    pythonw -m mailcode.tray

It talks to Windows directly (no extra library), which is why it is long.
"""

import ctypes
import json
import os
import socket
import subprocess
import sys
import threading
import time
import urllib.parse
import urllib.request
from ctypes import wintypes
from pathlib import Path

from mailcode import config as settings
from mailcode import typing_out, updates

RECEIVER = Path(__file__).resolve().parents[2]
ICON_FILE = Path(__file__).with_name("mailcode.ico")

user32 = ctypes.WinDLL("user32", use_last_error=True)
shell32 = ctypes.WinDLL("shell32", use_last_error=True)
kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)

LRESULT = ctypes.c_ssize_t
WNDPROC = ctypes.WINFUNCTYPE(LRESULT, wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM)

WM_DESTROY, WM_TIMER, WM_HOTKEY, WM_APP = 0x0002, 0x0113, 0x0312, 0x8000
WM_LBUTTONUP, WM_RBUTTONUP = 0x0202, 0x0205
NOTICE_CLICKED = 0x0405  # the user clicked the notice
TRAY_MESSAGE = WM_APP + 1
NEWEST_READY = WM_APP + 2  # "Copy the newest code" has its answer
TYPE_READY = WM_APP + 3  # the shortcut has its answer
MOD_ALT, MOD_CONTROL, MOD_NOREPEAT = 0x0001, 0x0002, 0x4000
TYPE_KEYS, TYPE_KEY = "Ctrl+Alt+O", ord("O")
NIM_ADD, NIM_MODIFY, NIM_DELETE = 0, 1, 2
NIF_MESSAGE, NIF_ICON, NIF_TIP, NIF_INFO = 1, 2, 4, 0x10
MF_STRING, MF_GRAYED, MF_SEPARATOR = 0x0, 0x1, 0x800
TPM_RIGHTBUTTON, TPM_RETURNCMD = 0x0002, 0x0100
IMAGE_ICON, LR_LOADFROMFILE, LR_DEFAULTSIZE = 1, 0x0010, 0x0040
CF_UNICODETEXT, GMEM_MOVEABLE = 13, 0x0002
START_STOP, OPEN_SETTINGS, QUIT, PAUSE, NEWEST = 1, 2, 3, 4, 5


class WNDCLASS(ctypes.Structure):
    _fields_ = [
        ("style", wintypes.UINT), ("lpfnWndProc", WNDPROC), ("cbClsExtra", ctypes.c_int),
        ("cbWndExtra", ctypes.c_int), ("hInstance", wintypes.HINSTANCE), ("hIcon", wintypes.HICON),
        ("hCursor", wintypes.HANDLE), ("hbrBackground", wintypes.HBRUSH),
        ("lpszMenuName", wintypes.LPCWSTR), ("lpszClassName", wintypes.LPCWSTR),
    ]


class NOTIFYICONDATA(ctypes.Structure):
    _fields_ = [
        ("cbSize", wintypes.DWORD), ("hWnd", wintypes.HWND), ("uID", wintypes.UINT),
        ("uFlags", wintypes.UINT), ("uCallbackMessage", wintypes.UINT), ("hIcon", wintypes.HICON),
        ("szTip", wintypes.WCHAR * 128), ("dwState", wintypes.DWORD), ("dwStateMask", wintypes.DWORD),
        ("szInfo", wintypes.WCHAR * 256), ("uVersion", wintypes.UINT), ("szInfoTitle", wintypes.WCHAR * 64),
        ("dwInfoFlags", wintypes.DWORD), ("guidItem", ctypes.c_byte * 16), ("hBalloonIcon", wintypes.HICON),
    ]


# Without these, 64-bit Windows would cut handles and pointers in half.
user32.DefWindowProcW.argtypes = [wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM]
user32.DefWindowProcW.restype = LRESULT
user32.CreateWindowExW.argtypes = [
    wintypes.DWORD, wintypes.LPCWSTR, wintypes.LPCWSTR, wintypes.DWORD, ctypes.c_int, ctypes.c_int,
    ctypes.c_int, ctypes.c_int, wintypes.HWND, wintypes.HMENU, wintypes.HINSTANCE, wintypes.LPVOID,
]
user32.CreateWindowExW.restype = wintypes.HWND
user32.RegisterClassW.argtypes = [ctypes.POINTER(WNDCLASS)]
user32.LoadImageW.argtypes = [wintypes.HINSTANCE, wintypes.LPCWSTR, wintypes.UINT, ctypes.c_int, ctypes.c_int, wintypes.UINT]
user32.LoadImageW.restype = wintypes.HANDLE
user32.LoadIconW.argtypes = [wintypes.HINSTANCE, wintypes.LPCWSTR]
user32.LoadIconW.restype = wintypes.HICON
user32.CreatePopupMenu.restype = wintypes.HMENU
user32.AppendMenuW.argtypes = [wintypes.HMENU, wintypes.UINT, ctypes.c_size_t, wintypes.LPCWSTR]
user32.TrackPopupMenu.argtypes = [wintypes.HMENU, wintypes.UINT, ctypes.c_int, ctypes.c_int, ctypes.c_int, wintypes.HWND, wintypes.LPVOID]
user32.TrackPopupMenu.restype = wintypes.BOOL
user32.DestroyMenu.argtypes = [wintypes.HMENU]
user32.SetForegroundWindow.argtypes = [wintypes.HWND]
user32.GetCursorPos.argtypes = [ctypes.POINTER(wintypes.POINT)]
user32.SetTimer.argtypes = [wintypes.HWND, ctypes.c_size_t, wintypes.UINT, wintypes.LPVOID]
user32.RegisterHotKey.argtypes = [wintypes.HWND, ctypes.c_int, wintypes.UINT, wintypes.UINT]
user32.UnregisterHotKey.argtypes = [wintypes.HWND, ctypes.c_int]
user32.PostMessageW.argtypes = [wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM]
user32.DestroyWindow.argtypes = [wintypes.HWND]
user32.RegisterWindowMessageW.argtypes = [wintypes.LPCWSTR]
user32.RegisterWindowMessageW.restype = wintypes.UINT
user32.GetMessageW.argtypes = [ctypes.POINTER(wintypes.MSG), wintypes.HWND, wintypes.UINT, wintypes.UINT]
user32.TranslateMessage.argtypes = [ctypes.POINTER(wintypes.MSG)]
user32.DispatchMessageW.argtypes = [ctypes.POINTER(wintypes.MSG)]
user32.OpenClipboard.argtypes = [wintypes.HWND]
user32.SetClipboardData.argtypes = [wintypes.UINT, wintypes.HANDLE]
user32.SetClipboardData.restype = wintypes.HANDLE
shell32.Shell_NotifyIconW.argtypes = [wintypes.DWORD, ctypes.POINTER(NOTIFYICONDATA)]
kernel32.GetModuleHandleW.argtypes = [wintypes.LPCWSTR]
kernel32.GetModuleHandleW.restype = wintypes.HMODULE
kernel32.CreateMutexW.argtypes = [wintypes.LPVOID, wintypes.BOOL, wintypes.LPCWSTR]
kernel32.CreateMutexW.restype = wintypes.HANDLE
kernel32.CloseHandle.argtypes = [wintypes.HANDLE]
kernel32.GlobalAlloc.argtypes = [wintypes.UINT, ctypes.c_size_t]
kernel32.GlobalAlloc.restype = wintypes.HGLOBAL
kernel32.GlobalLock.argtypes = [wintypes.HGLOBAL]
kernel32.GlobalLock.restype = wintypes.LPVOID
kernel32.GlobalUnlock.argtypes = [wintypes.HGLOBAL]


def copy_text(text: str) -> bool:
    """Put `text` on the clipboard."""
    data = text.encode("utf-16-le") + b"\x00\x00"
    if not user32.OpenClipboard(None):
        return False
    try:
        user32.EmptyClipboard()
        block = kernel32.GlobalAlloc(GMEM_MOVEABLE, len(data))
        target = kernel32.GlobalLock(block)
        if not target:
            return False
        ctypes.memmove(target, data, len(data))
        kernel32.GlobalUnlock(block)
        return bool(user32.SetClipboardData(CF_UNICODETEXT, block))
    finally:
        user32.CloseClipboard()


# ---- The service ------------------------------------------------------------------

def running(port: int) -> bool:
    try:
        with socket.create_connection(("127.0.0.1", port), timeout=0.4):
            return True
    except OSError:
        return False


def start_service(port: int) -> None:
    if running(port):
        return
    subprocess.Popen(
        [str(Path(sys.executable).with_name("pythonw.exe")), "-m", "mailcode.server"],
        cwd=RECEIVER,
        creationflags=0x00000008 | 0x00000200,  # on its own, so it outlives this icon
        stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )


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


def stopped_on_purpose() -> bool:
    """Did someone ask for the service to stop (as opposed to it having crashed)?"""
    return (settings.DATA_DIR / "stopped").exists()


def sender_of(item: dict) -> str:
    return item.get("sender_name") or item.get("sender_email", "").split("@")[-1] or "an email"


def open_settings() -> None:
    """Open the extension's settings page in the browser it is installed in."""
    try:
        manifest = json.loads((settings.DATA_DIR / "native" / "com.mailcode.host.json").read_text(encoding="utf-8-sig"))
        page = manifest["allowed_origins"][0] + "options.html"
    except (OSError, ValueError, KeyError, IndexError):
        return
    places = [
        os.path.expandvars(r"%ProgramFiles%\Google\Chrome\Application\chrome.exe"),
        os.path.expandvars(r"%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe"),
        os.path.expandvars(r"%LOCALAPPDATA%\Google\Chrome\Application\chrome.exe"),
        os.path.expandvars(r"%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe"),
        os.path.expandvars(r"%ProgramFiles%\Microsoft\Edge\Application\msedge.exe"),
    ]
    browser = next((place for place in places if os.path.exists(place)), None)
    if browser:
        subprocess.Popen([browser, page])


# ---- The icon ---------------------------------------------------------------------

class Tray:
    def __init__(self):
        self.config = settings.load()
        self.is_running = False
        self.was_running = False
        self.restarted_at = 0.0
        self.noticed: set[str] = set()  # codes already shown in a notice
        self.notice_code = ""  # what a click on the current notice copies
        self.newest: dict | None = None  # the answer to "Copy the newest code", handed over by its thread
        self.typing = False  # the shortcut was pressed and its code is still being looked for
        self.told_waiting = False
        self.to_type: dict = {}  # the answer for the shortcut, handed over by its thread
        self.typed = ""  # the key of the code typed last: pressing again types it again
        self.ticks = 0
        self._procedure = WNDPROC(self._on_message)  # kept, or Windows would call into freed memory
        self._taskbar_created = user32.RegisterWindowMessageW("TaskbarCreated")

        instance = kernel32.GetModuleHandleW(None)
        window_class = WNDCLASS()
        window_class.lpfnWndProc = self._procedure
        window_class.hInstance = instance
        window_class.lpszClassName = "MailcodeTray"
        user32.RegisterClassW(ctypes.byref(window_class))
        self.window = user32.CreateWindowExW(0, "MailcodeTray", "Mailcode", 0, 0, 0, 0, 0, None, None, instance, None)

        icon = user32.LoadImageW(None, str(ICON_FILE), IMAGE_ICON, 0, 0, LR_LOADFROMFILE | LR_DEFAULTSIZE)
        self.icon = icon or user32.LoadIconW(None, ctypes.cast(32512, wintypes.LPCWSTR))  # Windows' plain icon as a fallback
        self._show(NIM_ADD)
        user32.SetTimer(self.window, 1, 3000, None)
        # Fails when another program has the shortcut already; the menu then does not mention it.
        self.newer = updates.Watcher("mailcode.tray")
        self.busy = False  # the menu is open, or "Copy the newest code" is still looking
        self.restarting = False
        self.can_type = bool(user32.RegisterHotKey(self.window, 1, MOD_ALT | MOD_CONTROL | MOD_NOREPEAT, TYPE_KEY))

    def _data(self) -> NOTIFYICONDATA:
        data = NOTIFYICONDATA()
        data.cbSize = ctypes.sizeof(NOTIFYICONDATA)
        data.hWnd = self.window
        data.uID = 1
        data.uFlags = NIF_MESSAGE | NIF_ICON | NIF_TIP
        data.uCallbackMessage = TRAY_MESSAGE
        data.hIcon = self.icon
        data.szTip = "Mailcode is running" if self.is_running else "Mailcode is stopped"
        return data

    def _show(self, action: int) -> bool:
        self.is_running = running(self.config["port"])
        return bool(shell32.Shell_NotifyIconW(action, ctypes.byref(self._data())))

    def notice(self, title: str, text: str, code: str = "") -> None:
        """A Windows notice from the icon. Clicking it copies `code`, when there is one."""
        self.notice_code = code
        data = self._data()
        data.uFlags |= NIF_INFO
        data.szInfoTitle = title[:63]
        data.szInfo = text[:255]
        shell32.Shell_NotifyIconW(NIM_MODIFY, ctypes.byref(data))

    def _tick(self) -> None:
        """Every three seconds: keep the tooltip true, bring a crashed service
        back, and show a code that arrived for a program outside the browser."""
        if self.newer.ready and not self.busy and not self.typing:
            self.restarting = True  # main() starts the new version once this icon is gone
            user32.DestroyWindow(self.window)
            return
        self._show(NIM_MODIFY)
        self.ticks += 1
        if self.typing and not self.told_waiting:
            self.told_waiting = True
            self.notice("Waiting for the code…", "It is typed when it arrives. Stay in the same window.")
        if self.is_running:
            self.was_running = True
            if self.ticks % 10 == 0:
                self.config = settings.load()  # "watch all the time" may have been switched on or off
            if self.config.get("always_watch"):
                item = ask(self.config, "/v1/unseen", timeout=2).get("item")
                if item and item["key"] not in self.noticed:
                    self.noticed.add(item["key"])
                    self.notice(f"Code {item['code']}", f"From {sender_of(item)}. Click to copy it.", item["code"])
        elif self.was_running and not stopped_on_purpose() and time.time() - self.restarted_at > 30:
            # It was running and nobody asked it to stop: it crashed. Bring it back.
            self.restarted_at = time.time()
            start_service(self.config["port"])

    def _fetch_newest(self) -> None:
        # Runs on a thread of its own: waiting for an email must not freeze the icon.
        self.newest = ask(self.config, "/v1/code?site=&wait=45", timeout=60)
        user32.PostMessageW(self.window, NEWEST_READY, 0, 0)

    def _newest_ready(self) -> None:
        self.busy = False
        item = self.newest or {}
        if item.get("code"):
            self.typed = item.get("key", "")  # the shortcut may still type this one
            self.noticed.add(self.typed)
            copied = copy_text(item["code"])
            self.notice(f"Code {item['code']}" + (" copied" if copied else ""), f"From {sender_of(item)}.", item["code"])
        elif item.get("paused_until"):
            self.notice("Mailcode is paused", "Resume it from this menu first.")
        else:
            self.notice("No new code", "No email with a code arrived in the last few minutes.")

    def _type_pressed(self) -> None:
        """The shortcut: find the newest code for the program that is in front now."""
        if self.typing:
            return
        window = typing_out.window_in_front()
        if typing_out.is_browser(window):
            self.notice("Use Mailcode in the browser", "This shortcut is for other programs. Click the Mailcode button on the page.")
        elif not self.is_running:
            self.notice("Mailcode is stopped", "Start it from this icon first.")
        else:
            self.typing, self.told_waiting = True, False
            threading.Thread(target=self._fetch_to_type, args=(window,), daemon=True).start()

    def _fetch_to_type(self, window: int) -> None:
        # On a thread of its own, like _fetch_newest.
        again = urllib.parse.urlencode({"again": self.typed})
        item = ask(self.config, f"/v1/code?site=&wait=45&outside=1&{again}", timeout=60)
        done = bool(item.get("code")) and typing_out.type_text(item["code"], window)
        self.to_type = {**item, "done": done}
        user32.PostMessageW(self.window, TYPE_READY, 0, 0)

    def _type_ready(self) -> None:
        self.typing = False
        item = self.to_type
        if not item.get("code"):
            self.newest = item
            self._newest_ready()  # says that it is paused, or that there is no code
            return
        self.typed = item.get("key", "")
        self.noticed.add(self.typed)
        if item["done"]:
            # Windows does not say whether a program that runs as administrator took it.
            text = f"From {sender_of(item)}. Nothing there? Click to copy it."
            self.notice(f"Code {item['code']} typed", text, item["code"])
        else:
            text = f"From {sender_of(item)}. Not typed: the window changed or a key was held down. Click to copy it."
            self.notice(f"Code {item['code']}", text, item["code"])

    def _menu(self) -> None:
        paused = float(ask(self.config, "/v1/ping", timeout=3).get("paused_until") or 0) if self.is_running else 0.0
        state = "Mailcode is stopped"
        if self.is_running:
            state = f"Paused until {time.strftime('%H:%M', time.localtime(paused))}" if paused else "Mailcode is running"
        menu = user32.CreatePopupMenu()
        user32.AppendMenuW(menu, MF_STRING | MF_GRAYED, 0, state)
        user32.AppendMenuW(menu, MF_SEPARATOR, 0, None)
        if self.is_running:
            user32.AppendMenuW(menu, MF_STRING, NEWEST, "Copy the newest code")
            if self.can_type:
                user32.AppendMenuW(menu, MF_STRING | MF_GRAYED, 0, f"Type it into a program: {TYPE_KEYS}")
            user32.AppendMenuW(menu, MF_STRING, PAUSE, "Resume" if paused else "Pause for an hour")
        user32.AppendMenuW(menu, MF_STRING, START_STOP, "Stop" if self.is_running else "Start")
        user32.AppendMenuW(menu, MF_STRING, OPEN_SETTINGS, "Settings")
        user32.AppendMenuW(menu, MF_SEPARATOR, 0, None)
        user32.AppendMenuW(menu, MF_STRING, QUIT, "Hide this icon")
        point = wintypes.POINT()
        user32.GetCursorPos(ctypes.byref(point))
        user32.SetForegroundWindow(self.window)  # so the menu closes when you click elsewhere
        self.busy = True  # Windows keeps the timer going while the menu is open
        choice = user32.TrackPopupMenu(menu, TPM_RIGHTBUTTON | TPM_RETURNCMD, point.x, point.y, 0, self.window, None)
        self.busy = choice == NEWEST
        user32.DestroyMenu(menu)
        if choice == START_STOP:
            if self.is_running:
                ask(self.config, "/v1/shutdown", "POST")
                self.was_running = False
            else:
                (settings.DATA_DIR / "stopped").unlink(missing_ok=True)
                start_service(self.config["port"])
            time.sleep(1.5)
            self._show(NIM_MODIFY)
        elif choice == PAUSE:
            ask(self.config, f"/v1/pause?minutes={0 if paused else 60}", "POST")
        elif choice == NEWEST:
            self.notice("Looking for the newest code…", "This can take up to 45 seconds.")
            threading.Thread(target=self._fetch_newest, daemon=True).start()
        elif choice == OPEN_SETTINGS:
            open_settings()
        elif choice == QUIT:
            user32.DestroyWindow(self.window)

    def _on_message(self, window, message, wparam, lparam):
        if message == TRAY_MESSAGE and lparam in (WM_RBUTTONUP, WM_LBUTTONUP):
            self._menu()
        elif message == TRAY_MESSAGE and lparam == NOTICE_CLICKED:
            if self.notice_code:
                copy_text(self.notice_code)
        elif message == NEWEST_READY:
            self._newest_ready()
        elif message == WM_HOTKEY:
            self._type_pressed()
        elif message == TYPE_READY:
            self._type_ready()
        elif message == WM_TIMER:
            self._tick()
        elif message == self._taskbar_created:
            self._show(NIM_ADD)  # Explorer restarted and forgot every icon
        elif message == WM_DESTROY:
            user32.UnregisterHotKey(self.window, 1)
            shell32.Shell_NotifyIconW(NIM_DELETE, ctypes.byref(self._data()))
            user32.PostQuitMessage(0)
        else:
            return user32.DefWindowProcW(window, message, wparam, lparam)
        return 0

    def run(self) -> None:
        message = wintypes.MSG()
        while user32.GetMessageW(ctypes.byref(message), None, 0, 0) > 0:
            user32.TranslateMessage(ctypes.byref(message))
            user32.DispatchMessageW(ctypes.byref(message))


def main() -> None:
    # One icon only: a second copy leaves at once.
    only_one = kernel32.CreateMutexW(None, False, "MailcodeTrayIcon")
    if ctypes.get_last_error() == 183:  # it exists already
        return
    if "--restarted" not in sys.argv:
        (settings.DATA_DIR / "stopped").unlink(missing_ok=True)  # starting Mailcode means it should run
    if not stopped_on_purpose():
        start_service(settings.load()["port"])
    tray = Tray()
    tray.run()
    if tray.restarting:
        kernel32.CloseHandle(only_one)  # or the new icon would think this one is still here
        updates.start("mailcode.tray", "--restarted")


if __name__ == "__main__":
    main()
