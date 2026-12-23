"""Type a code into the program in front (Windows only), as if from the keyboard.

Used by the icon near the clock when its shortcut is pressed. Enter is never
pressed: the user looks at the code and confirms it.
"""

import ctypes
import os
import time
from ctypes import wintypes

user32 = ctypes.WinDLL("user32", use_last_error=True)
kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)

INPUT_KEYBOARD = 1
KEYEVENTF_KEYUP, KEYEVENTF_UNICODE = 0x0002, 0x0004
HELD_KEYS = (0x10, 0x11, 0x12, 0x5B, 0x5C)  # Shift, Ctrl, Alt and the two Windows keys
PROCESS_QUERY_LIMITED_INFORMATION = 0x1000

# In a browser the extension does the typing: it checks that the email comes
# from the site that is open, which cannot be seen from out here.
BROWSERS = {
    "chrome.exe", "msedge.exe", "firefox.exe", "zen.exe", "brave.exe", "opera.exe", "vivaldi.exe",
    "chromium.exe", "librewolf.exe", "waterfox.exe", "arc.exe",
}


class KEYBDINPUT(ctypes.Structure):
    _fields_ = [
        ("wVk", wintypes.WORD), ("wScan", wintypes.WORD), ("dwFlags", wintypes.DWORD),
        ("time", wintypes.DWORD), ("dwExtraInfo", ctypes.c_size_t),
    ]


class MOUSEINPUT(ctypes.Structure):  # never sent, but it gives INPUT the size Windows checks for
    _fields_ = [
        ("dx", wintypes.LONG), ("dy", wintypes.LONG), ("mouseData", wintypes.DWORD),
        ("dwFlags", wintypes.DWORD), ("time", wintypes.DWORD), ("dwExtraInfo", ctypes.c_size_t),
    ]


class _Either(ctypes.Union):
    _fields_ = [("ki", KEYBDINPUT), ("mi", MOUSEINPUT)]


class INPUT(ctypes.Structure):
    _fields_ = [("type", wintypes.DWORD), ("either", _Either)]


user32.SendInput.argtypes = [wintypes.UINT, ctypes.POINTER(INPUT), ctypes.c_int]
user32.SendInput.restype = wintypes.UINT
user32.GetForegroundWindow.restype = wintypes.HWND
user32.GetWindowThreadProcessId.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.DWORD)]
user32.GetAsyncKeyState.argtypes = [ctypes.c_int]
user32.GetAsyncKeyState.restype = ctypes.c_short
kernel32.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
kernel32.OpenProcess.restype = wintypes.HANDLE
kernel32.QueryFullProcessImageNameW.argtypes = [
    wintypes.HANDLE, wintypes.DWORD, wintypes.LPWSTR, ctypes.POINTER(wintypes.DWORD),
]
kernel32.CloseHandle.argtypes = [wintypes.HANDLE]


def window_in_front() -> int:
    return user32.GetForegroundWindow() or 0


def program_of(window: int) -> str:
    """The file name of the program a window belongs to, such as "steam.exe"; "" when it cannot be seen."""
    number = wintypes.DWORD()
    user32.GetWindowThreadProcessId(window, ctypes.byref(number))
    process = kernel32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, number.value)
    if not process:
        return ""
    try:
        name = ctypes.create_unicode_buffer(1024)
        size = wintypes.DWORD(len(name))
        if not kernel32.QueryFullProcessImageNameW(process, 0, name, ctypes.byref(size)):
            return ""
        return os.path.basename(name.value).lower()
    finally:
        kernel32.CloseHandle(process)


def is_browser(window: int) -> bool:
    return program_of(window) in BROWSERS


def keys_let_go(seconds: float = 3) -> bool:
    """Wait until Ctrl, Alt, Shift and Windows are up: held down, they would turn the code into shortcuts."""
    deadline = time.time() + seconds
    while any(user32.GetAsyncKeyState(key) & 0x8000 for key in HELD_KEYS):
        if time.time() > deadline:
            return False
        time.sleep(0.02)
    return True


def type_text(text: str, window: int) -> bool:
    """Type `text` into `window`, but only while it is still the one in front."""
    if not window or not text.isalnum() or not text.isascii() or not keys_let_go():
        return False
    for char in text:
        if window_in_front() != window:
            return False  # the user went elsewhere: the rest must not land there
        pair = (INPUT * 2)()
        for event, flags in zip(pair, (KEYEVENTF_UNICODE, KEYEVENTF_UNICODE | KEYEVENTF_KEYUP)):
            event.type = INPUT_KEYBOARD
            event.either.ki = KEYBDINPUT(0, ord(char), flags, 0, 0)
        if user32.SendInput(2, pair, ctypes.sizeof(INPUT)) != 2:
            return False
        time.sleep(0.01)  # some programs move to the next box after each character
    return True
