"""Look through every mailbox for the code the browser is waiting for."""

import json
import logging
import secrets
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass

from mailcode import config as settings
from mailcode import sources
from mailcode.extract import find_code, find_link
from mailcode.match import SAME_DOMAIN, main_domain, match_level
from mailcode.sources import Message, SourceError

POLL_SECONDS = 3
# Several tabs may be waiting at once; one look at the mailboxes serves them all.
SHARE_SECONDS = 2.5
# While waiting for a site whose mailbox is known, only that mailbox is looked
# at each time; all of them are looked at again at least this often.
FULL_EVERY_SECONDS = 9
PRACTICE = "practice"  # the pretend mailbox behind the practice page
PRACTICE_SECONDS = 300
log = logging.getLogger("mailcode")


@dataclass
class Found:
    code: str | None  # the sign-in code, or
    link: str | None  # the link to click when the email has no code
    link_kind: str | None  # "verify" (confirm an address) or "signin"
    message: Message
    site_match: int

    @property
    def key(self) -> str:
        return f"{self.message.account}:{self.message.id}"


class Finder:
    def __init__(self, config: dict):
        self.config = config
        self.sources = [sources.build(account, config) for account in config["accounts"]]
        self._pool = ThreadPoolExecutor(max_workers=8)
        # Codes already worked out, so an email is only parsed once.
        self._codes: dict[str, tuple[str | None, tuple[str, str] | None]] = {}
        self._lock = threading.Lock()
        self._last: tuple[float, list[Message], dict[str, str]] | None = None
        self._full_at = 0.0
        self._practice: list[Message] = []
        self.paused_until = 0.0  # "pause for an hour": no code is handed out before this time
        # Which mailbox each site's codes arrive in, learned as codes are found.
        self._sites_file = settings.DATA_DIR / "sites.json"
        try:
            self._sites: dict[str, str] = json.loads(self._sites_file.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            self._sites = {}

    def reload(self) -> None:
        """Take up the account list again after a mailbox was added or removed."""
        with self._lock:
            self.sources = [sources.build(account, self.config) for account in self.config["accounts"]]
            self._last = None

    # ---- Pausing ---------------------------------------------------------------

    def pause(self, minutes: float) -> float:
        """Hand out nothing for `minutes` (0 ends a pause). Returns when the pause ends, or 0."""
        self.paused_until = time.time() + minutes * 60 if minutes > 0 else 0.0
        return self.paused_until

    @property
    def paused(self) -> bool:
        return time.time() < self.paused_until

    # ---- The practice page ------------------------------------------------------

    def practice(self, host: str) -> str:
        """Make a pretend email with a fresh code, as if `host` had just sent it."""
        code = f"{secrets.randbelow(900000) + 100000}"
        now = time.time()
        self._practice = [m for m in self._practice if now - m.received < PRACTICE_SECONDS]
        self._practice.append(
            Message(
                id=f"{int(now * 1000)}",
                account=PRACTICE,
                sender_name="Mailcode practice",
                sender_email=f"practice@{host}",
                subject="Your practice code",
                text=f"Your verification code is {code}. This is only a practice run.",
                received=now,
            )
        )
        return code

    # ---- Reading the mailboxes ---------------------------------------------------

    def _preferred(self, site: str) -> str | None:
        name = self._sites.get(main_domain(site)) if site else None
        return name if any(source.name == name for source in self.sources) else None

    def _remember(self, site: str, account: str) -> None:
        domain = main_domain(site)
        if account == PRACTICE or self._sites.get(domain) == account:
            return
        self._sites[domain] = account
        try:
            self._sites_file.write_text(json.dumps(self._sites, indent=2), encoding="utf-8")
        except OSError:
            pass

    def _read_all(self, since: float, prefer: str | None = None) -> tuple[list[Message], dict[str, str]]:
        """Recent messages from every mailbox, plus the mailboxes that failed and why.

        With `prefer`, only that mailbox is read afresh when all of them were
        read a moment ago; the others' messages are kept from that reading.
        """
        with self._lock:
            now = time.time()
            if self._last is None or now - self._last[0] > SHARE_SECONDS:
                window = now - self.config["max_age_minutes"] * 60
                only = [s for s in self.sources if s.name == prefer] if prefer else []
                if only and self._last is not None and now - self._full_at < FULL_EVERY_SECONDS:
                    found, problems = self._read_mailboxes(window, only)
                    kept = [m for m in self._last[1] if m.account != prefer]
                    others = {name: why for name, why in self._last[2].items() if name != prefer}
                    self._last = (now, kept + found, {**others, **problems})
                else:
                    self._last = (now, *self._read_mailboxes(window, self.sources))
                    self._full_at = now
            _, messages, problems = self._last
        pretend = [m for m in self._practice if time.time() - m.received < PRACTICE_SECONDS]
        return [m for m in messages + pretend if m.received >= since], problems

    def _read_mailboxes(self, since: float, which: list) -> tuple[list[Message], dict[str, str]]:

        def read(source):
            try:
                return source.recent(since), None
            except SourceError as error:
                return [], str(error)
            except Exception:  # one broken mailbox must not take the others down
                log.exception("Reading mailbox '%s' failed", source.name)
                return [], "could not be read (see mailcode.log)."

        messages, problems = [], {}
        for source, (found, problem) in zip(which, self._pool.map(read, which)):
            messages += found
            if problem:
                problems[source.name] = problem
        return messages, problems

    # ---- Finding codes -------------------------------------------------------------

    def _best(self, messages: list[Message], site: str, exclude: set[str]) -> Found | None:
        found = self._all(messages, site, exclude)
        return found[0] if found else None

    def _all(self, messages: list[Message], site: str, exclude: set[str]) -> list[Found]:
        """Every code or sign-in link in `messages`, best first."""
        found = []
        for message in messages:
            key = f"{message.account}:{message.id}"
            if key in exclude:
                continue
            if key not in self._codes:
                code = find_code(message.subject, message.text)
                link = None if code else find_link(message.subject, message.links)
                self._codes[key] = (code, link)
            code, link = self._codes[key]
            if code or link:
                level = match_level(site, message.sender_email, message.sender_name)
                address, kind = link or (None, None)
                found.append(Found(code, address, kind, message, level))
        # A sender that fits the site wins, then a code over a link, then the newest email.
        found.sort(key=lambda f: (f.site_match, f.code is not None, f.message.received), reverse=True)
        return found

    def find(self, site: str, wait: float, exclude: set[str]) -> tuple[Found | None, dict[str, str]]:
        """The best code for `site`, waiting up to `wait` seconds for a fresh email.

        A code that arrived in the last `fresh_seconds` is returned at once. An
        older one (up to `max_age_minutes`) is only returned when nothing newer
        shows up while waiting.
        """
        if self.paused:
            return None, {}
        deadline = time.time() + wait
        prefer = self._preferred(site)
        while True:
            now = time.time()
            messages, problems = self._read_all(now - self.config["max_age_minutes"] * 60, prefer)
            best = self._best(messages, site, exclude)
            is_fresh = best and now - best.message.received <= self.config["fresh_seconds"]
            if is_fresh or now + POLL_SECONDS > deadline:
                if is_fresh and site and best.site_match >= SAME_DOMAIN:
                    self._remember(site, best.message.account)
                return best, problems
            time.sleep(POLL_SECONDS)

    def recent(self, site: str, limit: int = 6) -> list[Found]:
        """The codes and sign-in links of the last few minutes, newest first."""
        if self.paused:
            return []
        messages, _ = self._read_all(time.time() - self.config["max_age_minutes"] * 60)
        found = [f for f in self._all(messages, site, set()) if f.message.account != PRACTICE]
        found.sort(key=lambda f: f.message.received, reverse=True)
        return found[:limit]

    def status(self) -> dict[str, str]:
        """Each mailbox and whether it can be read right now ('ok' or the reason)."""
        _, problems = self._read_all(time.time() - 60)
        return {source.name: problems.get(source.name, "ok") for source in self.sources}
