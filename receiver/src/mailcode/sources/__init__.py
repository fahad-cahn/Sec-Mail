"""Where emails come from. Each source reads one mailbox, read-only."""

from dataclasses import dataclass, field


@dataclass
class Message:
    id: str
    account: str
    sender_name: str
    sender_email: str
    subject: str
    text: str
    received: float  # seconds since 1970
    links: list[tuple[str, str]] = field(default_factory=list)  # (label, address)
    to: list[str] = field(default_factory=list)  # who it is addressed to (normalized); empty when it does not say


class SourceError(Exception):
    """A mailbox could not be read, with a reason worth showing to the user."""


def build(account: dict, config: dict):
    """Make the source for one entry of the account list."""
    kind = account["type"]
    if kind == "gmail":
        from mailcode.sources.gmail import GmailSource

        return GmailSource(account["name"])
    if kind == "outlook":
        from mailcode.sources.outlook import OutlookSource

        from mailcode.config import outlook_client_id

        return OutlookSource(account["name"], outlook_client_id(config))
    if kind == "imap":
        from mailcode.sources.imap import ImapSource

        return ImapSource(account["name"], account["address"], account["host"])
    if kind == "eml_dir":
        from mailcode.sources.eml_dir import EmlDirSource

        return EmlDirSource(account["name"], account["path"])
    raise SourceError(f"Unknown account type '{kind}'.")
