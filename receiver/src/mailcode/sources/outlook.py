"""Outlook, through Microsoft Graph with read-only permission (Mail.Read)."""

import threading
import time
from datetime import datetime, timezone

import msal
import requests

from mailcode import config
from mailcode.extract import read_html, text_links
from mailcode.match import normalize_address
from mailcode.protect import load_secret, save_secret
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
        # One kept-open connection, and the access token held until shortly
        # before it runs out: each look is then a single quick request.
        self._session = requests.Session()
        self._token = ""
        self._token_until = 0.0

    def _access_token(self) -> str:
        if not self._client_id or not self._file.exists():
            self._token = ""
            raise SourceError("The sign-in is missing. Sign in again.")
        if self._token and time.time() < self._token_until:
            return self._token
        cache = msal.SerializableTokenCache()
        try:
            cache.deserialize(load_secret(self._file))
        except ValueError as error:
            raise SourceError("its saved sign-in cannot be read. Sign in again.") from error
        try:
            app = msal.PublicClientApplication(self._client_id, authority=AUTHORITY, token_cache=cache)
            accounts = app.get_accounts()
            result = app.acquire_token_silent(SCOPES, account=accounts[0]) if accounts else None
        except (requests.RequestException, ValueError) as error:
            raise SourceError("could not reach Outlook. Check the internet connection.") from error
        if cache.has_state_changed:
            save_secret(self._file, cache.serialize())
        if not result or "access_token" not in result:
            raise SourceError("The sign-in has expired. Sign in again.")
        self._token = result["access_token"]
        self._token_until = time.time() + min(int(result.get("expires_in", 300)) - 120, 1800)
        return self._token

    def recent(self, since: float) -> list[Message]:
        """Messages that arrived after `since`, newest first."""
        with self._lock:
            token = self._access_token()
            try:
                response = self._session.get(
                    API,
                    params={
                        "$filter": f"receivedDateTime ge {_iso(since)}",
                        "$orderby": "receivedDateTime desc",
                        "$top": "10",
                        "$select": "id,subject,from,toRecipients,receivedDateTime,body",
                    },
                    headers={"Authorization": f"Bearer {token}"},
                    timeout=TIMEOUT,
                )
            except requests.RequestException as error:
                raise SourceError("could not reach Outlook.") from error
            if response.status_code == 401:
                self._token = ""  # ask for a new one on the next look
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
                        to=[
                            a
                            for a in (
                                normalize_address((r.get("emailAddress") or {}).get("address", ""))
                                for r in raw.get("toRecipients") or []
                            )
                            if a
                        ],
                    )
                )
            return messages
