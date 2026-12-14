"""Look through every mailbox for the code the browser is waiting for."""

import logging
import time
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass

from mailcode import sources
from mailcode.extract import find_code, find_link
from mailcode.match import match_level
from mailcode.sources import Message, SourceError

POLL_SECONDS = 3
log = logging.getLogger("mailcode")


@dataclass
class Found:
    code: str | None  # the sign-in code, or
    link: str | None  # the "click to sign in" link when the email has no code
    message: Message
    site_match: int

    @property
    def key(self) -> str:
        return f"{self.message.account}:{self.message.id}"


class Finder:
    def __init__(self, config: dict):
        self.config = config
        self.sources = [sources.build(account, config) for account in config["accounts"]]
        self._pool = ThreadPoolExecutor(max_workers=max(4, len(self.sources)))
        # Codes already worked out, so an email is only parsed once.
        self._codes: dict[str, tuple[str | None, str | None]] = {}

    def _read_all(self, since: float) -> tuple[list[Message], dict[str, str]]:
        """Recent messages from every mailbox, plus the mailboxes that failed and why."""

        def read(source):
            try:
                return source.recent(since), None
            except SourceError as error:
                return [], str(error)
            except Exception:  # one broken mailbox must not take the others down
                log.exception("Reading mailbox '%s' failed", source.name)
                return [], "could not be read (see mailcode.log)."

        messages, problems = [], {}
        for source, (found, problem) in zip(self.sources, self._pool.map(read, self.sources)):
            messages += found
            if problem:
                problems[source.name] = problem
        return messages, problems

    def _best(self, messages: list[Message], site: str, exclude: set[str]) -> Found | None:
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
                found.append(Found(code, link, message, level))
        # A sender that fits the site wins, then a code over a link, then the newest email.
        found.sort(key=lambda f: (f.site_match, f.code is not None, f.message.received), reverse=True)
        return found[0] if found else None

    def find(self, site: str, wait: float, exclude: set[str]) -> tuple[Found | None, dict[str, str]]:
        """The best code for `site`, waiting up to `wait` seconds for a fresh email.

        A code that arrived in the last `fresh_seconds` is returned at once. An
        older one (up to `max_age_minutes`) is only returned when nothing newer
        shows up while waiting.
        """
        deadline = time.time() + wait
        while True:
            now = time.time()
            messages, problems = self._read_all(now - self.config["max_age_minutes"] * 60)
            best = self._best(messages, site, exclude)
            is_fresh = best and now - best.message.received <= self.config["fresh_seconds"]
            if is_fresh or now + POLL_SECONDS > deadline:
                return best, problems
            time.sleep(POLL_SECONDS)

    def status(self) -> dict[str, str]:
        """Each mailbox and whether it can be read right now ('ok' or the reason)."""
        _, problems = self._read_all(time.time() - 60)
        return {source.name: problems.get(source.name, "ok") for source in self.sources}
