"""Outlook, through Microsoft Graph with read-only permission (Mail.Read)."""

import threading
from datetime import datetime, timezone

import msal
import requests

from mailcode import config
from mailcode.extract import read_html, text_links
from mailcode.sources import Message, SourceError

SCOPES = ["Mail.Read"]
# "consumers" means personal Microsoft accounts (outlook.com, hotmail.com, live.com).
AUTHORITY = "https://login.microsoftonline.com/consumers"
API = "https://graph.microsoft.com/v1.0/me/messages"
TIMEOUT = 15


def _iso(seconds: float) -> str:
    return datetime.fromtimestamp(seconds, timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


class OutlookSource:
    def __init__(self, name: str, client_id: str):
        self.name = name
        self._client_id = client_id
        self._file = config.token_file("outlook", name)
        self._lock = threading.Lock()

    def _access_token(self) -> str:
        hint = f"Run: python -m mailcode.signin outlook {self.name}"
        if not self._client_id or not self._file.exists():
            raise SourceError(f"not signed in. {hint}")
        cache = msal.SerializableTokenCache()
        cache.deserialize(self._file.read_text(encoding="utf-8"))
        app = msal.PublicClientApplication(self._client_id, authority=AUTHORITY, token_cache=cache)
        accounts = app.get_accounts()
        result = app.acquire_token_silent(SCOPES, account=accounts[0]) if accounts else None
        if cache.has_state_changed:
            self._file.write_text(cache.serialize(), encoding="utf-8")
        if not result or "access_token" not in result:
            raise SourceError(f"the sign-in has expired. {hint}")
        return result["access_token"]

    def recent(self, since: float) -> list[Message]:
        """Messages that arrived after `since`, newest first."""
        with self._lock:
            token = self._access_token()
            try:
                response = requests.get(
                    API,
                    params={
                        "$filter": f"receivedDateTime ge {_iso(since)}",
                        "$orderby": "receivedDateTime desc",
                        "$top": "10",
                        "$select": "id,subject,from,receivedDateTime,body",
                    },
                    headers={"Authorization": f"Bearer {token}"},
                    timeout=TIMEOUT,
                )
            except requests.RequestException as error:
                raise SourceError("could not reach Outlook.") from error
            if response.status_code != 200:
                raise SourceError(f"Outlook answered with error {response.status_code}.")

            messages = []
            for raw in response.json().get("value", []):
                address = (raw.get("from") or {}).get("emailAddress", {})
                body = raw.get("body") or {}
                text = body.get("content", "")
                if body.get("contentType", "").lower() == "html":
                    text, links = read_html(text)
                else:
                    links = text_links(text)
                received = datetime.fromisoformat(raw["receivedDateTime"].replace("Z", "+00:00"))
                messages.append(
                    Message(
                        id=raw["id"],
                        account=self.name,
                        sender_name=address.get("name", ""),
                        sender_email=address.get("address", "").lower(),
                        subject=raw.get("subject") or "",
                        text=text,
                        received=received.timestamp(),
                        links=links,
                    )
                )
            return messages
