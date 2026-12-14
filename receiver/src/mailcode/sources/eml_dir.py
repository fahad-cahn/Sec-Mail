"""A folder of .eml files, for trying things out without a real mailbox.

A file counts as "received" at the time it was last saved.
"""

import email
import email.policy
from email.utils import parseaddr
from pathlib import Path

from mailcode.extract import read_html, text_links
from mailcode.sources import Message, SourceError


class EmlDirSource:
    def __init__(self, name: str, path: str):
        self.name = name
        self._dir = Path(path)

    def recent(self, since: float) -> list[Message]:
        if not self._dir.is_dir():
            raise SourceError(f"the folder {self._dir} does not exist.")
        messages = []
        for file in self._dir.glob("*.eml"):
            received = file.stat().st_mtime
            if received < since:
                continue
            parsed = email.message_from_bytes(file.read_bytes(), policy=email.policy.default)
            body = parsed.get_body(preferencelist=("plain", "html"))
            text = body.get_content() if body else ""
            if body and body.get_content_type() == "text/html":
                text, links = read_html(text)
            else:
                links = text_links(text)
            sender_name, sender_email = parseaddr(str(parsed.get("from", "")))
            messages.append(
                Message(
                    id=file.name,
                    account=self.name,
                    sender_name=sender_name,
                    sender_email=sender_email.lower(),
                    subject=str(parsed.get("subject", "")),
                    text=text,
                    received=received,
                    links=links,
                )
            )
        return sorted(messages, key=lambda m: m.received, reverse=True)
