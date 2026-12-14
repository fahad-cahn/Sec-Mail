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

        return OutlookSource(account["name"], config["outlook_client_id"])
    if kind == "eml_dir":
        from mailcode.sources.eml_dir import EmlDirSource

        return EmlDirSource(account["name"], account["path"])
    raise SourceError(f"Unknown account type '{kind}'.")
