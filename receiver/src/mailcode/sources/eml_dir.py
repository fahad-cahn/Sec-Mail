"""A folder of .eml files, for trying things out without a real mailbox.

A file counts as "received" at the time it was last saved.
"""

from pathlib import Path

from mailcode.sources import Message, SourceError
from mailcode.sources.parse import parse_email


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
            messages.append(
                Message(id=file.name, account=self.name, received=received, **parse_email(file.read_bytes()))
            )
        return sorted(messages, key=lambda m: m.received, reverse=True)
