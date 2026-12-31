"""Look through every mailbox for the code the browser is waiting for.

Each mailbox is watched by a reader of its own, and only while someone is
waiting for a code. A request looks at what the readers have brought in so
far; it never waits for a slow mailbox when the code is already there from a
fast one.
"""

import json
import logging
import re
import threading
import time
from dataclasses import dataclass

from mailcode import config as settings
from mailcode import sources
from mailcode.extract import find_code, find_link
from mailcode.files import write_safely
from mailcode.match import SAME_DOMAIN, main_domain, match_level, normalize_address
from mailcode.sources import Message, SourceError

# How often a mailbox is looked at while someone waits: the one the site's
# codes are known to arrive in, and the others.
HOT_SECONDS = 1.0
COLD_SECONDS = 2.0
TROUBLE_SECONDS = 5.0  # a mailbox that just failed is not hammered
IDLE_SECONDS = 10.0  # the pace when nobody is waiting but "watch all the time" is on
UNSEEN_AFTER_SECONDS = 4  # a browser page that is waiting gets the first go at a new code
AWAKE_SECONDS = 20  # the readers keep going this long after the last request
LOOK_SECONDS = 0.4  # how often a waiting request looks at what has come in
EMAIL_TEXT = 1200  # how much of an email's text the popup gets to show
# Characters that take up no room. Newsletters pad the start of an email with hundreds of them.
_INVISIBLE = re.compile("[\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180e\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u206f\ufeff]")
log = logging.getLogger("mailcode")


def readable(text: str, limit: int = EMAIL_TEXT) -> str:
    """The start of an email's text on one line, without padding."""
    return " ".join(_INVISIBLE.sub("", text).split())[:limit].strip()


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


class _Reader:
    """Keeps one mailbox's recent messages up to date while the finder is awake."""

    def __init__(self, source, finder: "Finder"):
        self.source = source
        self.finder = finder
        self.messages: list[Message] = []
        self.problem: str | None = None
        self.read_at = 0.0  # when the last look finished; 0 before the first one
        self._thread: threading.Thread | None = None
        self._guard = threading.Lock()
        self.nudge = threading.Event()  # set to cut a reader's wait short
        self.idle = False

    def wake(self) -> None:
        with self._guard:
            if self._thread is None or not self._thread.is_alive():
                self._thread = threading.Thread(target=self._run, daemon=True)
                self._thread.start()
            if self.idle:
                self.nudge.set()  # only a reader on its slow idle pace needs cutting short

    def _run(self) -> None:
        finder = self.finder
        while time.time() < finder.awake_until and self in finder.readers:
            started = time.time()
            try:
                self.messages = self.source.recent(started - finder.config["max_age_minutes"] * 60)
                self.problem = None
            except SourceError as error:
                self.problem = str(error)
            except Exception:  # one broken mailbox must not take the others down
                log.exception("Reading mailbox '%s' failed", self.source.name)
                self.problem = "could not be read (see mailcode.log)."
            if self.problem != getattr(self, "_logged", None):
                # One line when a mailbox starts or stops having trouble, not one per look.
                log.info("Mailbox '%s': %s", self.source.name, self.problem or "reading again")
                self._logged = self.problem
            self.read_at = time.time()
            finder.news.set()
            if self.problem:
                pace = TROUBLE_SECONDS
            elif time.time() >= finder.busy_until:
                pace = IDLE_SECONDS  # only kept going by "watch all the time"
                self.idle = True
            else:
                pace = HOT_SECONDS if self.source.name == finder.hot else COLD_SECONDS
            # Wait, but wake at once when a page starts waiting for a code
            # (an idle reader would otherwise sleep its full 10 seconds).
            self.idle = pace == IDLE_SECONDS
            self.nudge.clear()
            self.nudge.wait(max(0.05, pace - (time.time() - started)))


class Finder:
    def __init__(self, config: dict):
        self.config = config
        self.awake_until = 0.0
        self.busy_until = 0.0  # until when someone is actually waiting for a code
        self.handed: set[str] = set()  # emails whose code a browser page has been given
        self.hot: str | None = None  # the mailbox being looked at most often right now
        self.news = threading.Event()  # set whenever a reader has finished a look
        self.readers: list[_Reader] = []
        self.sources = [sources.build(account, config) for account in config["accounts"]]
        # Codes already worked out, so an email is only parsed once.
        self._codes: dict[str, tuple[str | None, tuple[str, str] | None]] = {}
        self.paused_until = 0.0  # "pause for an hour": no code is handed out before this time
        # Which mailbox each site's codes arrive in, learned as codes are found.
        self._sites_file = settings.DATA_DIR / "sites.json"
        try:
            self._sites: dict[str, str] = json.loads(self._sites_file.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            self._sites = {}

    @property
    def sources(self) -> list:
        return [reader.source for reader in self.readers]

    @sources.setter
    def sources(self, value: list) -> None:
        self.readers = [_Reader(source, self) for source in value]

    def take_up_changes(self) -> bool:
        """If config.json was changed by another program, read it again. Returns True if it was.

        The same dict object is kept (the sign-in helper shares it), so a later
        save by the service writes the new account list, not the old one.
        """
        if not settings.changed_elsewhere():
            return False
        try:
            fresh = settings.load()
        except (OSError, ValueError):
            return False  # half-written by the other program: try again later
        self.config.clear()
        self.config.update(fresh)
        self.reload()
        log.info("Settings changed outside the service; mailboxes now: %s",
                 ", ".join(a["name"] for a in self.config["accounts"]) or "none")
        return True

    def reload(self) -> None:
        """Take up the account list again after a mailbox was added or removed."""
        self.sources = [sources.build(account, self.config) for account in self.config["accounts"]]

    # ---- Pausing ---------------------------------------------------------------

    def pause(self, minutes: float) -> float:
        """Hand out nothing for `minutes` (0 ends a pause). Returns when the pause ends, or 0."""
        self.paused_until = time.time() + minutes * 60 if minutes > 0 else 0.0
        return self.paused_until

    @property
    def paused(self) -> bool:
        return time.time() < self.paused_until

    # ---- Reading the mailboxes ---------------------------------------------------

    def wake(self, seconds: float = AWAKE_SECONDS, waiting: bool = True) -> None:
        """Start (or keep) the readers looking at the mailboxes for a while.

        Called by every request, and ahead of time when the browser sees an
        email address being typed into a sign-in page, so that the mailboxes
        are already being watched when the code page appears.
        """
        if self.paused:
            return
        self.awake_until = max(self.awake_until, time.time() + seconds)
        if waiting:
            self.busy_until = max(self.busy_until, time.time() + seconds)
        for reader in self.readers:
            reader.wake()

    def _settle(self, seconds: float) -> None:
        """Wait until every mailbox has been looked at since now, or `seconds` have passed."""
        asked = time.time()
        while time.time() - asked < seconds:
            if all(reader.read_at >= asked for reader in self.readers):
                return
            self.wake()
            time.sleep(0.05)

    def _snapshot(self) -> tuple[list[Message], dict[str, str]]:
        """What the readers have brought in so far, plus the mailboxes in trouble and why."""
        since = time.time() - self.config["max_age_minutes"] * 60
        messages = [m for reader in self.readers for m in reader.messages]
        problems = {reader.source.name: reader.problem for reader in self.readers if reader.problem}
        return [m for m in messages if m.received >= since], problems

    def _preferred(self, site: str) -> str | None:
        name = self._sites.get(main_domain(site)) if site else None
        return name if any(reader.source.name == name for reader in self.readers) else None

    def _remember(self, site: str, account: str) -> None:
        domain = main_domain(site)
        if self._sites.get(domain) == account:
            return
        self._sites[domain] = account
        try:
            write_safely(self._sites_file, json.dumps(self._sites, indent=2))
        except OSError:
            pass

    # ---- Finding codes -------------------------------------------------------------

    def _known_address(self, to: str, messages: list[Message]) -> bool:
        """Is `to` an address Sec-Mail has reason to believe in: a connected
        mailbox, or one some recent email was really sent to? A page can show
        an address in ways that do not read back cleanly (i***n@example.com),
        and such a reading must not hide every code."""
        if any(normalize_address(account.get("address", "")) == to for account in self.config["accounts"]):
            return True
        return any(to in message.to for message in messages)

    def _all(self, messages: list[Message], site: str, exclude: set[str], to: str = "") -> list[Found]:
        """Every code or sign-in link in `messages`, best first.

        `to` is the address the page says the code was sent to. An email that
        is plainly addressed to someone else is then left out, so two tabs
        signing in to the same site with two addresses each get their own code.
        """
        to = normalize_address(to)
        if to and not self._known_address(to, messages):
            to = ""
        found = []
        for message in messages:
            key = f"{message.account}:{message.id}"
            if key in exclude:
                continue
            if to and message.to and to not in message.to:
                continue  # addressed to another of the user's addresses
            if key not in self._codes:
                code = find_code(message.subject, message.text)
                link = None if code else find_link(message.subject, message.links)
                self._codes[key] = (code, link)
            code, link = self._codes[key]
            if code or link:
                level = match_level(site, message.sender_email, message.sender_name)
                address, kind = link or (None, None)
                found.append(Found(code, address, kind, message, level))
        if len(self._codes) > 300 or len(self.handed) > 300:
            # Forget emails that are too old to be looked at again, so a
            # service that runs for weeks does not keep every one it ever saw.
            current = {f"{m.account}:{m.id}" for m in messages}
            self._codes = {key: value for key, value in self._codes.items() if key in current}
            self.handed &= current
        # A sender that fits the site wins, then a code over a link, then the newest email.
        found.sort(key=lambda f: (f.site_match, f.code is not None, f.message.received), reverse=True)
        return found

    def find(
        self, site: str, wait: float, exclude: set[str], to: str = "", codes_only: bool = False,
        older: bool = False,
    ) -> tuple[Found | None, dict[str, str]]:
        """The best code for `site`, waiting up to `wait` seconds for a fresh email.

        A code that arrived in the last `fresh_seconds` is returned the moment
        any mailbox's reader brings it in. An older one (up to
        `max_age_minutes`) is only returned when nothing newer shows up while
        waiting. `to` is the address the page says it emailed. With
        `codes_only`, an email that only has a link is passed over. With
        `older`, an older one from the site itself is returned without that
        wait, once every mailbox has been looked at: for the popup, where the
        user sees how old it is.
        """
        if self.paused:
            return None, {}
        asked = time.time()
        deadline = asked + wait
        self.hot = self._preferred(site)
        self.wake()
        if wait < 2:
            # No time to wait for news: make sure every mailbox has had one look first.
            self._settle(12)
        while True:
            self.news.clear()
            now = time.time()
            messages, problems = self._snapshot()
            best = next((f for f in self._all(messages, site, exclude, to) if f.code or not codes_only), None)
            is_fresh = best and now - best.message.received <= self.config["fresh_seconds"]
            will_do = (
                older and best and (not site or best.site_match >= SAME_DOMAIN)
                and all(reader.read_at >= asked for reader in self.readers)
            )
            if is_fresh or will_do or now >= deadline:
                if is_fresh and site and best.site_match >= SAME_DOMAIN:
                    self._remember(site, best.message.account)
                if best:
                    self.handed.add(best.key)
                return best, problems
            self.wake()
            self.news.wait(min(LOOK_SECONDS, max(0.01, deadline - now)))

    def unseen(self) -> Found | None:
        """The newest fresh code that no browser page has been given: one for a
        desktop app, most likely. For the icon near the clock to show."""
        if self.paused:
            return None
        messages, _ = self._snapshot()
        now = time.time()
        for found in sorted(self._all(messages, "", set()), key=lambda f: f.message.received, reverse=True):
            age = now - found.message.received
            if found.code and found.key not in self.handed:
                return found if UNSEEN_AFTER_SECONDS <= age <= 90 else None
        return None

    def recent(self, site: str, limit: int = 6) -> list[Found]:
        """The codes and sign-in links of the last few minutes, newest first."""
        if self.paused:
            return []
        self.wake()
        if any(reader.read_at == 0 for reader in self.readers):
            self._settle(4)
        messages, _ = self._snapshot()
        found = self._all(messages, site, set())
        found.sort(key=lambda f: f.message.received, reverse=True)
        return found[:limit]

    def links(self, site: str, waiting: bool) -> list[Found]:
        """The links that arrived in the last few minutes, newest first, for the browser
        to show without being asked. `waiting`: one is probably on its way, so the
        mailboxes are watched closely; otherwise each gets a single look.
        """
        if self.paused:
            return []
        asked = time.time()
        if waiting:
            self.wake()
        else:
            self.wake(4, waiting=False)
            while time.time() - asked < 8 and any(reader.read_at < asked for reader in self.readers):
                time.sleep(0.1)
        messages, _ = self._snapshot()
        since = time.time() - self.config["fresh_seconds"]
        found = [f for f in self._all(messages, site, set()) if f.link and f.message.received >= since]
        return sorted(found, key=lambda f: f.message.received, reverse=True)

    def emails(self, limit: int = 5) -> list[Message]:
        """The emails of the last few minutes in which no code was found, newest
        first, so the user can look for it with their own eyes."""
        if self.paused:
            return []
        self.wake()
        if any(reader.read_at == 0 for reader in self.readers):
            self._settle(4)
        messages, _ = self._snapshot()
        with_code = {f.key for f in self._all(messages, "", set()) if f.code}
        left = [m for m in messages if f"{m.account}:{m.id}" not in with_code]
        return sorted(left, key=lambda m: m.received, reverse=True)[:limit]

    def status(self) -> dict[str, str]:
        """Each mailbox and whether it can be read right now ('ok' or the reason)."""
        looked_lately = all(reader.read_at >= time.time() - 10 for reader in self.readers)
        if not self.paused and not looked_lately:
            self.wake()
            self._settle(25)
        return {reader.source.name: reader.problem or "ok" for reader in self.readers}
