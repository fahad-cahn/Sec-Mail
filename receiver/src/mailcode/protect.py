"""Keeps a saved password unreadable to anyone but the Windows user it belongs to.

Uses Windows' own data protection (DPAPI): the text is encrypted with a key
tied to the signed-in Windows account, so the saved file is useless when
copied to another computer or read by another user of this one.
"""

import base64
import ctypes
from ctypes import wintypes


class _Blob(ctypes.Structure):
    _fields_ = [("size", wintypes.DWORD), ("data", ctypes.POINTER(ctypes.c_char))]


def _call(function, data: bytes) -> bytes:
    source = _Blob(len(data), ctypes.cast(ctypes.create_string_buffer(data, len(data)), ctypes.POINTER(ctypes.c_char)))
    result = _Blob()
    if not function(ctypes.byref(source), None, None, None, None, 0, ctypes.byref(result)):
        raise OSError("Windows could not protect or unprotect the saved password.")
    try:
        return ctypes.string_at(result.data, result.size)
    finally:
        ctypes.windll.kernel32.LocalFree(result.data)


def protect(text: str) -> str:
    """Encrypt `text` for the current Windows user; returns text safe to put in a file."""
    return base64.b64encode(_call(ctypes.windll.crypt32.CryptProtectData, text.encode("utf-8"))).decode("ascii")


def unprotect(saved: str) -> str:
    return _call(ctypes.windll.crypt32.CryptUnprotectData, base64.b64decode(saved)).decode("utf-8")


_MARK = "protected:"


def save_secret(path, text: str) -> None:
    """Write a sign-in to disk, encrypted for the current Windows user."""
    path.write_text(_MARK + protect(text), encoding="utf-8")


def load_secret(path) -> str:
    """Read a sign-in written by save_secret. A file from an older version,
    saved as plain text, is still read; it is encrypted the next time it is saved."""
    text = path.read_text(encoding="utf-8")
    return unprotect(text[len(_MARK):]) if text.startswith(_MARK) else text
