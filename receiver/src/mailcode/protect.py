"""Keeps a saved sign-in unreadable to anyone but the user it belongs to.

On Windows this is Windows' own data protection (DPAPI): the text is
encrypted with a key tied to the signed-in Windows account.

On a Mac the text is encrypted with a key that lives in the user's login
Keychain, not next to the file.

Either way the saved file is useless when copied to another computer or read
by another user of this one.
"""

import base64
import subprocess
import sys

if sys.platform == "win32":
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
        """Encrypt `text` for the current user; returns text safe to put in a file."""
        return base64.b64encode(_call(ctypes.windll.crypt32.CryptProtectData, text.encode("utf-8"))).decode("ascii")

    def unprotect(saved: str) -> str:
        return _call(ctypes.windll.crypt32.CryptUnprotectData, base64.b64decode(saved)).decode("utf-8")

elif sys.platform == "darwin":
    _SECURITY = "/usr/bin/security"  # macOS's own tool for the Keychain
    _SERVICE = "Mailcode"
    _ACCOUNT = "sign-in key"
    _key_cache = ""

    def _read_key() -> str:
        found = subprocess.run(
            [_SECURITY, "find-generic-password", "-s", _SERVICE, "-a", _ACCOUNT, "-w"], capture_output=True, text=True
        )
        return found.stdout.strip() if found.returncode == 0 else ""

    def _key() -> str:
        """The key the sign-ins are encrypted with. Made once, kept in the Keychain."""
        global _key_cache
        if _key_cache:
            return _key_cache
        key = _read_key()
        if not key:
            from cryptography.fernet import Fernet

            key = Fernet.generate_key().decode("ascii")
            # Handed over on the tool's input, not as an argument, so it never
            # shows up in the list of running programs.
            subprocess.run(
                [_SECURITY, "-i"],
                input=f'add-generic-password -U -s "{_SERVICE}" -a "{_ACCOUNT}" -l "Sec-Mail sign-in key" -w "{key}"\n',
                capture_output=True,
                text=True,
            )
            if _read_key() != key:
                raise OSError("The Mac's Keychain did not accept Sec-Mail's key. Is the login Keychain unlocked?")
        _key_cache = key
        return key

    def protect(text: str) -> str:
        """Encrypt `text` for the current user; returns text safe to put in a file."""
        from cryptography.fernet import Fernet

        return Fernet(_key().encode("ascii")).encrypt(text.encode("utf-8")).decode("ascii")

    def unprotect(saved: str) -> str:
        from cryptography.fernet import Fernet, InvalidToken

        try:
            return Fernet(_key().encode("ascii")).decrypt(saved.encode("ascii")).decode("utf-8")
        except InvalidToken:
            raise OSError("This sign-in was saved on another computer or by another user. Add the mailbox again.") from None

    def forget_key() -> None:
        """Remove the key from the Keychain (the uninstaller does this)."""
        subprocess.run([_SECURITY, "delete-generic-password", "-s", _SERVICE, "-a", _ACCOUNT], capture_output=True)

else:

    def protect(text: str) -> str:
        raise OSError("Sec-Mail cannot save sign-ins safely on this kind of computer yet (Windows and macOS only).")

    def unprotect(saved: str) -> str:
        raise OSError("Sec-Mail cannot read saved sign-ins on this kind of computer yet (Windows and macOS only).")


_MARK = "protected:"


def save_secret(path, text: str) -> None:
    """Write a sign-in to disk, encrypted for the current user."""
    from mailcode.files import write_safely

    write_safely(path, _MARK + protect(text))


def load_secret(path) -> str:
    """Read a sign-in written by save_secret. A file from an older version,
    saved as plain text, is still read; it is encrypted the next time it is saved."""
    text = path.read_text(encoding="utf-8")
    return unprotect(text[len(_MARK):]) if text.startswith(_MARK) else text
