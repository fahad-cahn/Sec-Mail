"""The Mailcode icon near the clock.

A small program of its own: it shows whether the service is running and
offers Start, Stop and Settings from a right-click menu. It starts the service
when it starts, so "start with Windows" launches this.

    pythonw -m mailcode.tray

It talks to Windows directly (no extra library), which is why it is long.
"""

import ctypes
import socket
import subprocess
import sys
import time
import urllib.request
from ctypes import wintypes
from pathlib import Path

from mailcode import config as settings

RECEIVER = Path(__file__).resolve().parents[2]
ICON_FILE = Path(__file__).with_name("mailcode.ico")

user32 = ctypes.WinDLL("user32", use_last_error=True)
shell32 = ctypes.WinDLL("shell32", use_last_error=True)
kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)

LRESULT = ctypes.c_ssize_t
WNDPROC = ctypes.WINFUNCTYPE(LRESULT, wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM)

WM_DESTROY, WM_COMMAND, WM_TIMER, WM_APP = 0x0002, 0x0111, 0x0113, 0x8000
WM_LBUTTONUP, WM_RBUTTONUP = 0x0202, 0x0205
TRAY_MESSAGE = WM_APP + 1
NIM_ADD, NIM_MODIFY, NIM_DELETE = 0, 1, 2
NIF_MESSAGE, NIF_ICON, NIF_TIP = 1, 2, 4
MF_STRING, MF_GRAYED, MF_SEPARATOR = 0x0, 0x1, 0x800
TPM_RIGHTBUTTON, TPM_RETURNCMD = 0x0002, 0x0100
IMAGE_ICON, LR_LOADFROMFILE, LR_DEFAULTSIZE = 1, 0x0010, 0x0040
START_STOP, OPEN_SETTINGS, QUIT, PAUSE = 1, 2, 3, 4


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
user32.PostMessageW.argtypes = [wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM]
user32.DestroyWindow.argtypes = [wintypes.HWND]
user32.RegisterWindowMessageW.argtypes = [wintypes.LPCWSTR]
user32.RegisterWindowMessageW.restype = wintypes.UINT
user32.GetMessageW.argtypes = [ctypes.POINTER(wintypes.MSG), wintypes.HWND, wintypes.UINT, wintypes.UINT]
user32.TranslateMessage.argtypes = [ctypes.POINTER(wintypes.MSG)]
user32.DispatchMessageW.argtypes = [ctypes.POINTER(wintypes.MSG)]
shell32.Shell_NotifyIconW.argtypes = [wintypes.DWORD, ctypes.POINTER(NOTIFYICONDATA)]
kernel32.GetModuleHandleW.argtypes = [wintypes.LPCWSTR]
kernel32.GetModuleHandleW.restype = wintypes.HMODULE
kernel32.CreateMutexW.argtypes = [wintypes.LPVOID, wintypes.BOOL, wintypes.LPCWSTR]
kernel32.CreateMutexW.restype = wintypes.HANDLE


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


def stop_service(config: dict) -> None:
    request = urllib.request.Request(
        f"http://127.0.0.1:{config['port']}/v1/shutdown",
        method="POST",
        headers={"Authorization": f"Bearer {config['token']}"},
    )
    try:
        urllib.request.urlopen(request, timeout=5).close()
    except OSError:
        pass


def paused_until(config: dict) -> float:
    """When the current pause ends, or 0 when Mailcode is not paused (or not running)."""
    import json

    request = urllib.request.Request(
        f"http://127.0.0.1:{config['port']}/v1/ping", headers={"Authorization": f"Bearer {config['token']}"}
    )
    try:
        with urllib.request.urlopen(request, timeout=3) as answer:
            return float(json.load(answer).get("paused_until") or 0)
    except (OSError, ValueError):
        return 0.0


def pause(config: dict, minutes: int) -> None:
    request = urllib.request.Request(
        f"http://127.0.0.1:{config['port']}/v1/pause?minutes={minutes}",
        method="POST",
        headers={"Authorization": f"Bearer {config['token']}"},
    )
    try:
        urllib.request.urlopen(request, timeout=5).close()
    except OSError:
        pass


def open_settings() -> None:
    """Open the extension's settings page in the browser it is installed in."""
    import json
    import os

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

    def _menu(self) -> None:
        until = paused_until(self.config) if self.is_running else 0.0
        state = "Mailcode is stopped"
        if self.is_running:
            state = f"Paused until {time.strftime('%H:%M', time.localtime(until))}" if until else "Mailcode is running"
        menu = user32.CreatePopupMenu()
        user32.AppendMenuW(menu, MF_STRING | MF_GRAYED, 0, state)
        user32.AppendMenuW(menu, MF_SEPARATOR, 0, None)
        if self.is_running:
            user32.AppendMenuW(menu, MF_STRING, PAUSE, "Resume" if until else "Pause for an hour")
        user32.AppendMenuW(menu, MF_STRING, START_STOP, "Stop" if self.is_running else "Start")
        user32.AppendMenuW(menu, MF_STRING, OPEN_SETTINGS, "Settings")
        user32.AppendMenuW(menu, MF_SEPARATOR, 0, None)
        user32.AppendMenuW(menu, MF_STRING, QUIT, "Hide this icon")
        point = wintypes.POINT()
        user32.GetCursorPos(ctypes.byref(point))
        user32.SetForegroundWindow(self.window)  # so the menu closes when you click elsewhere
        choice = user32.TrackPopupMenu(menu, TPM_RIGHTBUTTON | TPM_RETURNCMD, point.x, point.y, 0, self.window, None)
        user32.DestroyMenu(menu)
        if choice == START_STOP:
            if self.is_running:
                stop_service(self.config)
            else:
                start_service(self.config["port"])
            time.sleep(1.5)
            self._show(NIM_MODIFY)
        elif choice == PAUSE:
            pause(self.config, 0 if until else 60)
        elif choice == OPEN_SETTINGS:
            open_settings()
        elif choice == QUIT:
            user32.DestroyWindow(self.window)

    def _on_message(self, window, message, wparam, lparam):
        if message == TRAY_MESSAGE and lparam in (WM_RBUTTONUP, WM_LBUTTONUP):
            self._menu()
        elif message == WM_TIMER:
            self._show(NIM_MODIFY)
        elif message == self._taskbar_created:
            self._show(NIM_ADD)  # Explorer restarted and forgot every icon
        elif message == WM_DESTROY:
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
    kernel32.CreateMutexW(None, False, "MailcodeTrayIcon")
    if ctypes.get_last_error() == 183:  # it exists already
        return
    start_service(settings.load()["port"])
    Tray().run()


if __name__ == "__main__":
    main()
