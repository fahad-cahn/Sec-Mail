"""Gmail, through the Gmail API with read-only permission."""

import base64
import json
import threading
from email.utils import parseaddr

import requests
from google.auth.exceptions import RefreshError, TransportError
from google.auth.transport.requests import Request
from google.oauth2.credentials import Credentials

from mailcode import config
from mailcode.extract import read_html, text_links
from mailcode.match import addresses_in
from mailcode.protect import load_secret, save_secret
from mailcode.sources import Message, SourceError

SCOPE = "https://www.googleapis.com/auth/gmail.readonly"
API = "https://gmail.googleapis.com/gmail/v1/users/me"
TIMEOUT = 15


def _decode(data: str) -> str:
    return base64.urlsafe_b64decode(data + "=" * (-len(data) % 4)).decode("utf-8", "replace")


def _body(payload: dict) -> tuple[str, list[tuple[str, str]]]:
    """All readable text of a message (the plain part, then the HTML part) and its links."""
    plain, html, links = [], [], []

    def walk(part: dict) -> None:
        data = part.get("body", {}).get("data")
        mime = part.get("mimeType", "")
        if data and mime == "text/plain":
            plain.append(_decode(data))
        elif data and mime == "text/html":
            text, found = read_html(_decode(data))
            html.append(text)
            links.extend(found)
        for child in part.get("parts", []):
            walk(child)

    walk(payload)
    if not links:
        links = text_links("\n".join(plain))
    return "\n".join(plain + html), links


class GmailSource:
    def __init__(self, name: str):
        self.name = name
        self._file = config.token_file("gmail", name)
        self._lock = threading.Lock()
        self._seen: dict[str, Message] = {}
        # One kept-open connection and the sign-in held in memory: each look
        # is then a single quick request instead of a fresh start.
        self._session = requests.Session()
        self._creds: Credentials | None = None

    def _access_token(self) -> str:
        if not self._file.exists():
            self._creds = None
            raise SourceError("The sign-in is missing. Sign in again.")
        if self._creds is None:
            self._creds = Credentials.from_authorized_user_info(json.loads(load_secret(self._file)))
            if not self._file.read_text(encoding="utf-8").startswith("protected:"):
                save_secret(self._file, self._creds.to_json())  # a file from an older version: encrypt it now
        creds = self._creds
        if not creds.valid:
            try:
                creds.refresh(Request())
            except TransportError as error:
                raise SourceError("could not reach Gmail. Check the internet connection.") from error
            except RefreshError as error:
                # Only a refused sign-in means "sign in again"; Google having a
                # bad moment is tried again on the next look.
                if "invalid_grant" not in str(error) and "unauthorized" not in str(error).lower():
                    raise SourceError("Gmail did not answer properly. Trying again.") from error
                self._creds = None
                raise SourceError(
                    "The sign-in has expired. Sign in again."
                ) from error
            save_secret(self._file, creds.to_json())
        return creds.token

    def _get(self, path: str, token: str, **params) -> dict:
        response = self._session.get(
            f"{API}/{path}",
            params=params,
            headers={"Authorization": f"Bearer {token}"},
            timeout=TIMEOUT,
        )
        if response.status_code != 200:
            raise SourceError(f"Gmail answered with error {response.status_code}.")
        return response.json()

    def recent(self, since: float) -> list[Message]:
        """Messages that arrived after `since`, newest first."""
        with self._lock:
            try:
                token = self._access_token()
                # A minute of slack: Gmail's search rounds times.
                listing = self._get("messages", token, q=f"after:{int(since) - 60}", maxResults=10)
                messages = []
                for item in listing.get("messages", []):
                    message = self._seen.get(item["id"])
                    if message is None:
                        message = self._read(item["id"], token)
                        self._seen[item["id"]] = message
                    if message.received >= since:
                        messages.append(message)
            except requests.RequestException as error:
                raise SourceError("could not reach Gmail.") from error
            # Forget what is no longer recent, so nothing piles up in memory.
            self._seen = {k: m for k, m in self._seen.items() if m.received >= since - 3600}
            return sorted(messages, key=lambda m: m.received, reverse=True)

    def _read(self, message_id: str, token: str) -> Message:
        raw = self._get(f"messages/{message_id}", token, format="full")
        headers = {h["name"].lower(): h["value"] for h in raw["payload"].get("headers", [])}
        sender_name, sender_email = parseaddr(headers.get("from", ""))
        text, links = _body(raw["payload"])
        return Message(
            id=message_id,
            account=self.name,
            sender_name=sender_name,
            sender_email=sender_email.lower(),
            subject=headers.get("subject", ""),
            text=text,
            received=int(raw["internalDate"]) / 1000,
            links=links,
            to=addresses_in(headers.get("to", "")),
        )
