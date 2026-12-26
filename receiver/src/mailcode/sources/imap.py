"""Any mailbox that speaks IMAP, signed in with an address and a password.

This is the route for Gmail without a registered Google app: the user makes
an "app password" in their Google account and gives it to Sec-Mail. It also
works for other providers (iCloud, Yahoo, Fastmail, a company server).

The mailbox is opened read-only, so nothing is marked as read or changed.
Unlike the Gmail and Outlook sign-ins, the password itself would allow more
than reading; Sec-Mail only ever reads.
"""

import imaplib
import re
import threading
import time
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime

from mailcode import config
from mailcode.sources import Message, SourceError
from mailcode.sources.parse import parse_email

TIMEOUT = 20
_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
# A connection is opened afresh after this long, whatever happens. Long-held
# IMAP connections go stale in ways a server does not always report.
MAX_CONNECTION_AGE = 600
_LOCAL_HOSTS = ("127.0.0.1", "localhost")  # only these may be reached without encryption (for tests)


def split_host(host: str) -> tuple[str, int]:
    """'imap.example.com:993' -> ('imap.example.com', 993); the port is optional."""
    name, _, port = host.strip().partition(":")
    return name, int(port) if port.isdigit() else 993


def connect(host: str, address: str, password: str) -> imaplib.IMAP4:
    """Sign in. Raises SourceError with a reason the user can act on."""
    name, port = split_host(host)
    try:
        if name in _LOCAL_HOSTS:
            connection = imaplib.IMAP4(name, port, timeout=TIMEOUT)
        else:
            connection = imaplib.IMAP4_SSL(name, port, timeout=TIMEOUT)
    except (OSError, imaplib.IMAP4.error) as error:  # unreachable, or not a mail server at all
        raise SourceError(f"could not reach the mail server {name}.") from error
    try:
        connection.login(address, password)
    except imaplib.IMAP4.error as error:
        raise SourceError(
            "the mail server did not accept the address and password. For Gmail it must be an "
            "app password, not your normal one."
        ) from error
    return connection


def _all_mail(connection: imaplib.IMAP4) -> str:
    """The folder that holds everything (Gmail's "All Mail", whatever its language), else the inbox."""
    try:
        status, folders = connection.list()
    except imaplib.IMAP4.error:
        return "INBOX"
    for line in folders if status == "OK" else []:
        text = line.decode("utf-8", "replace") if isinstance(line, bytes) else ""
        if "\\All" in text:
            match = re.search(r'"([^"]+)"\s*$', text)
            if match:
                return f'"{match.group(1)}"'
    return "INBOX"


class ImapSource:
    def __init__(self, name: str, address: str, host: str):
        self.name = name
        self._address = address
        self._host = host
        self._file = config.token_file("imap", name)
        self._lock = threading.Lock()
        self._connection: imaplib.IMAP4 | None = None
        self._seen: dict[bytes, Message] = {}
        self._last_uid = 0  # the newest email already seen on this connection
        self._opened_at = 0.0
        self._refused, self._refused_until = "", 0.0

    def _password(self) -> str:
        import json

        from mailcode.protect import unprotect

        if not self._file.exists():
            raise SourceError("its saved password is missing. Remove the mailbox and add it again.")
        try:
            return unprotect(json.loads(self._file.read_text(encoding="utf-8"))["password"])
        except (OSError, ValueError, KeyError) as error:
            raise SourceError("its saved password cannot be read. Remove the mailbox and add it again.") from error

    def _open(self) -> imaplib.IMAP4:
        if self._connection is not None and time.time() - self._opened_at < MAX_CONNECTION_AGE:
            try:
                # NOOP on every look. Gmail only lets an open connection see
                # mail that arrived after the folder was opened once it is
                # asked to catch up; a search alone does not. Without this, a
                # mailbox polled every second never saw a new email. (One
                # short round trip.)
                self._connection.noop()
                return self._connection
            except (imaplib.IMAP4.error, OSError):
                pass
        self._close()
        if time.time() < self._refused_until:
            raise SourceError(self._refused)
        try:
            connection = connect(self._host, self._address, self._password())
        except SourceError as error:
            if "did not accept" in str(error):
                # Trying a refused password again and again can get the mailbox
                # locked. Wait 15 minutes (or until the mailbox is added again).
                self._refused, self._refused_until = str(error), time.time() + 900
            raise
        connection.select(_all_mail(connection), readonly=True)
        self._connection = connection
        self._opened_at = time.time()
        self._last_uid = 0
        return connection

    def _close(self) -> None:
        if self._connection is not None:
            try:
                self._connection.logout()
            except (imaplib.IMAP4.error, OSError):
                pass
        self._connection = None

    def recent(self, since: float) -> list[Message]:
        """Messages that arrived after `since`, newest first."""
        with self._lock:
            try:
                return self._recent(since)
            except (imaplib.IMAP4.error, OSError) as error:
                self._connection = None  # start afresh next time
                raise SourceError("the connection to the mail server broke.") from error

    def _recent(self, since: float) -> list[Message]:
        connection = self._open()
        if self._last_uid:
            # Every look after the first only asks for mail that is newer than
            # the newest one already seen. That is one short question.
            status, found = connection.uid("SEARCH", None, f"UID {self._last_uid + 1}:*")
            wanted = [uid for uid in (found[0].split() if status == "OK" else []) if int(uid) > self._last_uid]
        else:
            # The first look. IMAP can only search by day, so ask for the day,
            # then ask when each of the newest ones arrived, and read only the recent ones.
            day = datetime.fromtimestamp(since - 86400, timezone.utc)
            status, found = connection.uid("SEARCH", None, f"SINCE {day.day}-{_MONTHS[day.month - 1]}-{day.year}")
            if status != "OK":
                raise SourceError("the mail server refused the search.")
            newest = found[0].split()[-12:]
            wanted = []
            if newest:
                connection.untagged_responses.pop("FETCH", None)
                status, parts = connection.uid("FETCH", b",".join(newest), "(INTERNALDATE)")
                for part in parts if status == "OK" else []:
                    header = part[0] if isinstance(part, tuple) else part
                    uid = re.search(rb"UID (\d+)", header or b"")
                    if uid and _arrived(header) >= since:
                        wanted.append(uid.group(1))
                self._last_uid = max(int(uid) for uid in newest)
        for uid in wanted:
            if uid not in self._seen:
                message = self._read(connection, uid)
                if message is not None:
                    self._seen[uid] = message
            self._last_uid = max(self._last_uid, int(uid))
        self._seen = {uid: m for uid, m in self._seen.items() if m.received >= time.time() - 86400}
        recent = [m for m in self._seen.values() if m.received >= since]
        return sorted(recent, key=lambda m: m.received, reverse=True)

    def _read(self, connection: imaplib.IMAP4, uid: bytes) -> Message | None:
        # Codes are near the top of an email; the first part of a long one is enough.
        # NOOP can leave news about other emails (read on a phone, say) waiting
        # in the answer; take only the part that is this email.
        connection.untagged_responses.pop("FETCH", None)
        status, parts = connection.uid("FETCH", uid, "(INTERNALDATE BODY.PEEK[]<0.300000>)")
        wanted = re.compile(rb"\bUID %s\b" % uid)
        part = next((p for p in parts or [] if isinstance(p, tuple) and wanted.search(p[0] or b"")), None)
        if status != "OK" or part is None:
            return None
        header, raw = part
        return Message(id=uid.decode(), account=self.name, received=_arrived(header), **parse_email(raw))


def _arrived(header: bytes) -> float:
    """When the mail server took the email in, from a FETCH answer."""
    arrived = re.search(rb'INTERNALDATE "([^"]+)"', header or b"")
    try:
        return parsedate_to_datetime(arrived.group(1).decode().replace("-", " ", 2)).timestamp()
    except (AttributeError, TypeError, ValueError):
        return time.time()
