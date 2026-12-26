"""Adding and removing mailboxes.

Signing in opens the browser on Google's or Microsoft's own page; the
permission asked for is read-only. Used by the settings page (through the
service) and by the `mailcode.signin` command.
"""

import logging
import re
import threading

import requests

from mailcode import config as settings
from mailcode.protect import load_secret, save_secret

log = logging.getLogger("mailcode")
SIGN_IN_SECONDS = 180  # an abandoned sign-in gives up after this long


class AccountError(Exception):
    """Something the user can fix, in words worth showing them."""


def _name_for(address: str, taken: set[str]) -> str:
    """A short name for a mailbox, from its address: 'ada@example.com' -> 'ada'."""
    base = re.sub(r"[^a-z0-9._-]", "", address.split("@")[0].lower()) or "mailbox"
    name, number = base, 2
    while name in taken:
        name, number = f"{base}-{number}", number + 1
    return name


def _sign_in_gmail(config: dict) -> tuple[str, str]:
    """Returns (what to save as the sign-in, the mailbox's address)."""
    from google_auth_oauthlib.flow import InstalledAppFlow

    from mailcode.sources.gmail import API, SCOPE

    if not config.get("google_credentials_file"):
        raise AccountError(
            "Gmail needs a Google OAuth client file first. Run once: "
            "python -m mailcode.signin gmail --google-credentials FILE"
        )
    flow = InstalledAppFlow.from_client_secrets_file(config["google_credentials_file"], [SCOPE])
    # prompt="consent" makes Google hand out a long-lived refresh token every time.
    creds = flow.run_local_server(
        port=0, prompt="consent", authorization_prompt_message="", timeout_seconds=SIGN_IN_SECONDS
    )
    profile = requests.get(
        f"{API}/profile", headers={"Authorization": f"Bearer {creds.token}"}, timeout=15
    )
    return creds.to_json(), profile.json().get("emailAddress", "")


def _sign_in_outlook(config: dict) -> tuple[str, str]:
    import msal

    from mailcode.sources.outlook import AUTHORITY, SCOPES

    client_id = settings.outlook_client_id(config)
    if not client_id:
        raise AccountError(
            "Outlook needs the client ID of an Azure app registration first. Run once: "
            "python -m mailcode.signin outlook --client-id ID"
        )
    # Start from an empty cache so each mailbox file only ever holds one account.
    cache = msal.SerializableTokenCache()
    app = msal.PublicClientApplication(client_id, authority=AUTHORITY, token_cache=cache)
    result = app.acquire_token_interactive(SCOPES, prompt="select_account", timeout=SIGN_IN_SECONDS)
    if "access_token" not in result:
        reason = result.get("error_description") or result.get("error") or "it was not finished"
        raise AccountError(f"The Microsoft sign-in did not work: {reason}")
    return cache.serialize(), result.get("id_token_claims", {}).get("preferred_username", "")


def add(kind: str, config: dict, name: str | None = None, cancelled=lambda: False) -> dict:
    """Sign in to a mailbox and save it. Blocks until the browser sign-in is done.

    Returns the new entry of the account list. Signing in again to a mailbox
    that is already there replaces its sign-in instead of adding it twice.
    When `cancelled()` is true by the time the sign-in is done, nothing is saved.
    """
    if kind not in ("gmail", "outlook"):
        raise AccountError(f"Unknown kind of mailbox '{kind}'.")
    try:
        saved, address = (_sign_in_gmail if kind == "gmail" else _sign_in_outlook)(config)
    except AccountError:
        raise
    except Exception as error:  # a closed browser tab, a timeout, no network
        # Google's library reports a sign-in nobody finished in time as an
        # AttributeError; that is an ordinary outcome, not a crash worth a trace.
        if isinstance(error, (AttributeError, TimeoutError)):
            log.info("Sign-in to %s was not finished in time", kind)
        else:
            log.exception("Sign-in to %s failed", kind)
        raise AccountError("The sign-in was not finished. Try again.") from error

    if cancelled():
        raise AccountError("The sign-in was cancelled.")
    address = address.lower()
    existing = next(
        (a for a in config["accounts"] if a["type"] == kind and address and a.get("address") == address),
        None,
    )
    if not name:
        name = existing["name"] if existing else _name_for(address, {a["name"] for a in config["accounts"]})
    settings.DATA_DIR.mkdir(parents=True, exist_ok=True)
    save_secret(settings.token_file(kind, name), saved)
    entry = {"name": name, "type": kind, "address": address}
    label = label_of(config, name)
    if label:
        entry["label"] = label
    config["accounts"] = [a for a in config["accounts"] if a["name"] != name] + [entry]
    settings.save(config)
    return entry


def label_of(config: dict, name: str) -> str:
    """The name the user gave a mailbox, such as "Work"; "" when it has none."""
    return next((a.get("label", "") for a in config["accounts"] if a["name"] == name), "")


def set_label(config: dict, name: str, label: str) -> None:
    """Give a mailbox a name to show. Its own name, which its files use, stays."""
    entry = next((a for a in config["accounts"] if a["name"] == name), None)
    if not entry:
        raise AccountError(f"There is no mailbox called '{name}'.")
    label = " ".join(label.split())[:40]
    if label:
        entry["label"] = label
    else:
        entry.pop("label", None)
    settings.save(config)


def add_with_password(config: dict, address: str, password: str, host: str = "", label: str = "") -> dict:
    """Add a mailbox that is signed in with an address and an (app) password.

    The sign-in is tried first, so a wrong password is reported at once. The
    password is saved encrypted for this Windows user only.
    """
    import json

    from mailcode.protect import protect
    from mailcode.sources import SourceError
    from mailcode.sources.imap import connect

    address = address.strip().lower()
    password = password.replace(" ", "")  # Google shows app passwords in groups of four
    if "@" not in address or not password:
        raise AccountError("Give the mailbox's address and its app password.")
    if not host:
        domain = address.rsplit("@", 1)[1]
        host = "imap.gmail.com" if domain in ("gmail.com", "googlemail.com") else f"imap.{domain}"
    try:
        connect(host, address, password).logout()
    except SourceError as error:
        text = str(error)
        raise AccountError(text[:1].upper() + text[1:]) from error

    existing = next((a for a in config["accounts"] if a["type"] == "imap" and a.get("address") == address), None)
    name = existing["name"] if existing else _name_for(address, {a["name"] for a in config["accounts"]})
    settings.DATA_DIR.mkdir(parents=True, exist_ok=True)
    from mailcode.files import write_safely

    write_safely(settings.token_file("imap", name), json.dumps({"password": protect(password)}))
    entry = {"name": name, "type": "imap", "address": address, "host": host}
    label = " ".join(label.split())[:40] or label_of(config, name)
    if label:
        entry["label"] = label
    config["accounts"] = [a for a in config["accounts"] if a["name"] != name] + [entry]
    settings.save(config)
    return entry


def remove(name: str, config: dict) -> None:
    """Forget a mailbox: its entry and its saved sign-in on this computer."""
    entry = next((a for a in config["accounts"] if a["name"] == name), None)
    if not entry:
        raise AccountError(f"There is no mailbox called '{name}'.")
    file = settings.token_file(entry["type"], name)
    if entry["type"] == "gmail" and file.exists():
        _revoke_google(file)
    if entry["type"] in ("gmail", "outlook", "imap"):
        file.unlink(missing_ok=True)
    config["accounts"] = [a for a in config["accounts"] if a["name"] != name]
    settings.save(config)


def _revoke_google(file) -> None:
    """Also take the permission back at Google, so nothing is left behind there."""
    import json

    try:
        token = json.loads(load_secret(file)).get("refresh_token")
        if token:
            requests.post("https://oauth2.googleapis.com/revoke", data={"token": token}, timeout=10)
    except Exception:
        log.info("Could not take back the Google permission; the sign-in file is deleted anyway.")


class SignIns:
    """Runs one browser sign-in at a time in the background, for the settings page."""

    def __init__(self, config: dict, on_change):
        self._config = config
        self._on_change = on_change  # called after the account list changed
        self._lock = threading.Lock()
        self._attempt = 0  # goes up with every start and cancel; an older attempt no longer counts
        self.state = {"running": False, "kind": None, "error": None, "added": None}

    def start(self, kind: str) -> None:
        with self._lock:
            if self.state["running"]:
                raise AccountError(
                    "A sign-in is already open in your browser. Finish it there, or press Cancel first if you closed it."
                )
            self._attempt += 1
            attempt = self._attempt
            self.state = {"running": True, "kind": kind, "error": None, "added": None}
        threading.Thread(target=self._run, args=(kind, attempt), daemon=True).start()

    def cancel(self) -> bool:
        """Give up on the open sign-in. Returns False when there was none.

        Google's and Microsoft's libraries cannot be interrupted: they go on
        listening until their time is up. Whatever they still bring is dropped.
        """
        with self._lock:
            if not self.state["running"]:
                return False
            self._attempt += 1
            self.state = {"running": False, "kind": self.state["kind"], "error": None, "added": None, "cancelled": True}
        log.info("Sign-in cancelled.")
        return True

    def _finish(self, attempt: int, **state) -> None:
        with self._lock:
            if attempt == self._attempt:
                self.state = {"running": False, "error": None, "added": None, **state}

    def _run(self, kind: str, attempt: int) -> None:
        try:
            entry = add(kind, self._config, cancelled=lambda: attempt != self._attempt)
            self._on_change()
            log.info("Mailbox added: %s (%s)", entry["name"], kind)
            self._finish(attempt, kind=kind, added=entry["name"])
        except AccountError as error:
            self._finish(attempt, kind=kind, error=str(error))
        except Exception:
            log.exception("Adding a mailbox failed")
            self._finish(attempt, kind=kind, error="Something went wrong (see mailcode.log).")
