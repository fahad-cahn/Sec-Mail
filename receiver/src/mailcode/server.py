"""The local service the browser extension talks to.

It listens on this computer only (127.0.0.1) and answers four questions:

    GET /v1/status                   which mailboxes are connected
    GET /v1/code?site=example.com    the fresh sign-in code, if there is one
    GET /v1/recent?site=example.com  the codes of the last few minutes
    GET /v1/links?site=example.com   the links that just arrived
    GET /v1/emails                   the emails of the last few minutes without a code

Every request needs the pairing token. Requests from web pages are refused,
so a site you visit cannot ask for your codes.

Start it with:  python -m mailcode.server
To have it start hidden with Windows, run scripts\\autostart.ps1 once.

Problems are written to data/mailcode.log. Codes, email text and site names
are never logged.
"""

import hmac
import json
import logging
import os
import socketserver
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from logging.handlers import RotatingFileHandler
from urllib.parse import parse_qs, urlsplit

from mailcode import config as settings
from mailcode import firefox
from mailcode.accounts import AccountError, SignIns, add_with_password, label_of, set_label
from mailcode.accounts import remove as remove_account
from mailcode.finder import Finder, readable
from mailcode import updates
from mailcode.updater import Trouble, Updater

MAX_WAIT = 60
log = logging.getLogger("mailcode")
EXTENSION_ORIGINS = ("chrome-extension://", "moz-extension://")


def _answering(handle):
    """Whatever goes wrong inside a request, the browser gets an answer it can show."""

    def wrapped(self):
        try:
            self.finder.take_up_changes()
            handle(self)
        except ConnectionError:
            raise  # the browser went away; nothing to answer
        except Exception:
            log.exception("A request failed")
            try:
                self._send(500, {"error": "Something went wrong in Sec-Mail (see mailcode.log)."})
            except OSError:
                pass

    return wrapped


class Handler(BaseHTTPRequestHandler):
    finder: Finder
    signins: SignIns
    # The extension allowed to call, e.g. "chrome-extension://abc…". More than one ID after its
    # folder was renamed; none before installing.
    extensions: tuple[str, ...] = ()
    token: str
    port: int

    server_version = "mailcode"

    def log_message(self, format, *args):
        pass  # request lines would put site names in the console; stay quiet

    def _send(self, status: int, body: dict) -> None:
        data = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        origin = self.headers.get("Origin", "")
        if origin.startswith(EXTENSION_ORIGINS):
            self.send_header("Access-Control-Allow-Origin", origin)
        self.end_headers()
        self.wfile.write(data)

    @staticmethod
    def _is_our_firefox(origin: str) -> bool:
        # In Firefox the extension's address differs on every computer; the
        # helper wrote down the ones that are Sec-Mail's (see firefox.py).
        return origin.startswith("moz-extension://") and origin in firefox.known_origins()

    def _allowed(self) -> bool:
        # The Host check stops a web page from reaching us under another name
        # (DNS rebinding); the Origin check stops ordinary pages outright.
        host = self.headers.get("Host", "")
        if host not in (f"127.0.0.1:{self.port}", f"localhost:{self.port}"):
            self._send(403, {"error": "forbidden"})
            return False
        origin = self.headers.get("Origin")
        if origin and not origin.startswith(EXTENSION_ORIGINS):
            self._send(403, {"error": "forbidden"})
            return False
        # Once installed, only the Sec-Mail extension itself is listened to,
        # not any other extension that might have got hold of the token.
        if origin and self.extensions and origin not in self.extensions and not self._is_our_firefox(origin):
            self._send(403, {"error": "forbidden"})
            return False
        sent = self.headers.get("Authorization", "").removeprefix("Bearer ").strip()
        if not hmac.compare_digest(sent.encode(), self.token.encode()):
            self._send(401, {"error": "wrong_token"})
            return False
        return True

    def do_OPTIONS(self):
        # A browser asks first before it sends a request that changes something.
        origin = self.headers.get("Origin", "")
        self.send_response(204 if origin.startswith(EXTENSION_ORIGINS) else 403)
        if origin.startswith(EXTENSION_ORIGINS):
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Access-Control-Allow-Methods", "GET, POST, DELETE")
            self.send_header("Access-Control-Allow-Headers", "authorization, content-type")
        self.send_header("Content-Length", "0")
        self.end_headers()

    @_answering
    def do_POST(self):
        url = urlsplit(self.path)
        if not self._allowed():
            return
        if url.path == "/v1/mailboxes":
            # Opens the browser for the sign-in; the settings page then watches /v1/status.
            kind = parse_qs(url.query).get("kind", [""])[0]
            try:
                if kind == "password":
                    # An address and an app password, sent in the request's body.
                    body = self._body()
                    entry = add_with_password(
                        self.finder.config,
                        str(body.get("address", "")),
                        str(body.get("password", "")),
                        str(body.get("host", "")),
                        str(body.get("label", "")),
                    )
                    self.finder.reload()
                    log.info("Mailbox added: %s (app password)", entry["name"])
                    self._send(200, {"added": entry["name"]})
                else:
                    self.signins.start(kind)
                    self._send(202, {"started": True})
            except AccountError as error:
                self._send(409, {"error": str(error)})
        elif url.path == "/v1/mailboxes/name":
            body = self._body()
            try:
                set_label(self.finder.config, str(body.get("name", "")), str(body.get("label", "")))
                self._send(200, {"named": True})
            except AccountError as error:
                self._send(409, {"error": str(error)})
        elif url.path == "/v1/pause":
            # "Pause for an hour", from the tray icon. 0 minutes resumes.
            try:
                minutes = min(max(float(parse_qs(url.query).get("minutes", ["60"])[0]), 0), 24 * 60)
            except ValueError:
                minutes = 60
            self._send(200, {"paused_until": self.finder.pause(minutes)})
        elif url.path == "/v1/settings":
            # Settings that live with the service, not with the browser.
            wanted = parse_qs(url.query).get("always_watch", [""])[0]
            if wanted in ("0", "1"):
                self.finder.config["always_watch"] = wanted == "1"
                settings.save(self.finder.config)
            self._send(200, {"always_watch": bool(self.finder.config.get("always_watch"))})
        elif url.path == "/v1/update":
            # "Update" in the settings; the page then watches /v1/status.
            try:
                if self.finder.paused:
                    raise Trouble("Sec-Mail is paused. Resume it first.")
                self.updater.start()
                self._send(202, {"started": True})
            except Trouble as trouble:
                self._send(409, {"error": str(trouble)})
        elif url.path == "/v1/shutdown":
            # Leave a note that this stop was asked for, so the icon near the
            # clock does not take it for a crash and start the service again.
            (settings.DATA_DIR / "stopped").write_text("stopped on purpose", encoding="utf-8")
            self._send(200, {"stopping": True})
            log.info("Stopped from the settings page.")
            threading.Thread(target=self.server.shutdown, daemon=True).start()
        else:
            self._send(404, {"error": "not_found"})

    def _body(self) -> dict:
        try:
            size = min(int(self.headers.get("Content-Length", "0")), 10_000)
            body = json.loads(self.rfile.read(size) or b"{}")
            return body if isinstance(body, dict) else {}
        except ValueError:
            return {}

    @_answering
    def do_DELETE(self):
        url = urlsplit(self.path)
        if not self._allowed():
            return
        if url.path == "/v1/mailboxes":
            try:
                remove_account(parse_qs(url.query).get("name", [""])[0], self.finder.config)
                self.finder.reload()
                self._send(200, {"removed": True})
            except AccountError as error:
                self._send(404, {"error": str(error)})
        elif url.path == "/v1/signin":
            self._send(200, {"cancelled": self.signins.cancel()})
        else:
            self._send(404, {"error": "not_found"})

    @_answering
    def do_GET(self):
        url = urlsplit(self.path)
        query = parse_qs(url.query)
        if not self._allowed():
            return
        if url.path == "/v1/ping":
            # A quick "are you there, are you paused". With warm=1 the mailboxes
            # start being watched now: the browser sends that when an email
            # address is typed into a sign-in page, a few seconds before the
            # code is asked for.
            if query.get("warm"):
                self.finder.wake(45)
            self._send(
                200,
                {
                    "paused_until": self.finder.paused_until if self.finder.paused else 0,
                    "always_watch": bool(self.finder.config.get("always_watch")),
                },
            )
        elif url.path == "/v1/unseen":
            # For the icon near the clock: a fresh code no browser page took.
            found = self.finder.unseen()
            self._send(200, {"item": self._describe(found) if found else None})
        elif url.path == "/v1/status":
            config = self.finder.config
            self._send(
                200,
                {
                    "accounts": self.finder.status(),
                    "kinds": {a["name"]: a["type"] for a in config["accounts"]},
                    "addresses": {a["name"]: a.get("address", "") for a in config["accounts"]},
                    "labels": {a["name"]: a["label"] for a in config["accounts"] if a.get("label")},
                    "hosts": {a["name"]: a.get("host", "") for a in config["accounts"] if a["type"] == "imap"},
                    # Which kinds of mailbox can be added with a click right now.
                    "can_add": {
                        "gmail": bool(config.get("google_credentials_file")),
                        "outlook": bool(settings.outlook_client_id(config)),
                    },
                    "signin": self.signins.state,
                    "always_watch": bool(config.get("always_watch")),
                    "update": self.updater.state,
                    "paused_until": self.finder.paused_until if self.finder.paused else 0,
                },
            )
        elif url.path == "/v1/code":
            self._code(query)
        elif url.path == "/v1/recent":
            site = query.get("site", [""])[0][:255]
            self._send(200, {"items": [self._describe(f) for f in self.finder.recent(site)]})
        elif url.path == "/v1/links":
            # Links that just arrived. With waiting=1 one is expected any moment.
            site = query.get("site", [""])[0][:255]
            found = self.finder.links(site, waiting=bool(query.get("waiting")))
            self._send(200, {"items": [self._describe(f) for f in found]})
        elif url.path == "/v1/emails":
            # For the popup, when no code was found: the user may see it themself.
            self._send(
                200,
                {
                    "items": [
                        {
                            "account": m.account,
                            "mailbox": label_of(self.finder.config, m.account),
                            "sender_name": m.sender_name,
                            "sender_email": m.sender_email,
                            "subject": readable(m.subject, 200),
                            "text": readable(m.text),
                            "age_seconds": max(0, int(time.time() - m.received)),
                        }
                        for m in self.finder.emails()
                    ]
                },
            )
        else:
            self._send(404, {"error": "not_found"})

    def _describe(self, found) -> dict:
        message = found.message
        return {
            "code": found.code,
            "link": found.link,
            "link_kind": found.link_kind,
            "key": found.key,
            "account": message.account,
            "mailbox": label_of(self.finder.config, message.account),
            "sender_name": message.sender_name,
            "sender_email": message.sender_email,
            "subject": message.subject,
            "age_seconds": max(0, int(time.time() - message.received)),
            "site_match": found.site_match,
        }

    def _code(self, query: dict) -> None:
        site = query.get("site", [""])[0][:255]
        try:
            wait = min(max(float(query.get("wait", ["0"])[0]), 0), MAX_WAIT)
        except ValueError:
            wait = 0
        exclude = set(query.get("exclude", []))
        to = query.get("to", [""])[0][:254]  # the address the page says it emailed, when it says
        # For typing into a program outside the browser: only a code, and not one
        # a page has already been given. `again` is the one typed last, which may
        # be typed once more.
        outside = bool(query.get("outside"))
        if outside:
            exclude |= self.finder.handed - set(query.get("again", []))
        found, problems = self.finder.find(site, wait, exclude, to, codes_only=outside, older=bool(query.get("older")))
        if not found:
            paused = self.finder.paused_until if self.finder.paused else 0
            self._send(200, {"code": None, "link": None, "problems": problems, "paused_until": paused})
            return
        self._send(200, {**self._describe(found), "problems": problems})


class Server(ThreadingHTTPServer):
    # On Windows, address reuse would let a second copy listen on the same
    # port instead of failing. One copy at a time. On a Mac it means the
    # opposite: without it the port cannot be taken again for a while after a
    # stop, and a second copy fails either way.
    allow_reuse_address = os.name != "nt"
    daemon_threads = True

    def server_bind(self):
        # The usual version also looks up this computer's network name. That
        # is slow on some networks, and on a Mac it makes macOS ask whether
        # "Python" may find devices on the local network. The name is not needed.
        socketserver.TCPServer.server_bind(self)
        self.server_name, self.server_port = self.server_address[:2]

    def handle_error(self, request, client_address):
        # A tab that was closed while waiting drops its connection; that is not a problem.
        if isinstance(sys.exc_info()[1], ConnectionError):
            return
        log.exception("A request failed")


def make_server(config: dict) -> ThreadingHTTPServer:
    Handler.finder = Finder(config)
    Handler.signins = SignIns(config, on_change=Handler.finder.reload)
    Handler.updater = Updater(may_restart)
    Handler.token = config["token"]
    try:
        # install.ps1 writes down which extension the helper may talk to; hold the service to the same one.
        registered = json.loads((settings.DATA_DIR / "native" / "com.mailcode.host.json").read_text(encoding="utf-8-sig"))
        Handler.extensions = tuple(origin.rstrip("/") for origin in registered["allowed_origins"])
    except (OSError, ValueError, KeyError):
        Handler.extensions = ()
    Handler.port = config["port"]
    return Server(("127.0.0.1", config["port"]), Handler)


def _say(text: str) -> None:
    # Started hidden (pythonw) there is no console to print to.
    if sys.stdout:
        print(text)


def may_restart() -> bool:
    """Not while someone waits for a code or signs in, and not during a pause, which a restart would end."""
    finder = Handler.finder
    return not (finder.paused or time.time() < finder.busy_until or Handler.signins.state["running"])


def main() -> None:
    config = settings.load()
    handler = RotatingFileHandler(
        settings.DATA_DIR / "mailcode.log", maxBytes=200_000, backupCount=1, encoding="utf-8"
    )
    handler.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(message)s"))
    log.addHandler(handler)
    log.setLevel(logging.INFO)

    try:
        server = make_server(config)
    except OSError:
        # The port is taken: almost always Sec-Mail is already running.
        log.info("Not started: port %s is already in use.", config["port"])
        _say(f"Sec-Mail seems to be running already (port {config['port']} is in use).")
        return
    (settings.DATA_DIR / "stopped").unlink(missing_ok=True)  # running again: forget the note of a stop asked for

    def keep_watching():
        # "Watch all the time": keep the readers going, at their slow pace, while nobody is waiting.
        while True:
            for _ in range(5):
                # A mailbox added with python -m mailcode.signin is picked up within seconds.
                Handler.finder.take_up_changes()
                time.sleep(3)
            if Handler.finder.config.get("always_watch"):
                Handler.finder.wake(30, waiting=False)

    threading.Thread(target=keep_watching, daemon=True).start()
    threading.Thread(target=Handler.updater.watch, daemon=True).start()
    newer = updates.Watcher("mailcode.server")
    restarting = threading.Event()

    def restart_when_updated():
        while not (newer.ready and may_restart()):
            time.sleep(2)
        restarting.set()
        server.shutdown()

    threading.Thread(target=restart_when_updated, daemon=True).start()
    names = ", ".join(a["name"] for a in config["accounts"]) or "none yet (run mailcode.signin)"
    log.info("Started on port %s with mailboxes: %s", config["port"], names)
    _say(f"Sec-Mail is running on http://127.0.0.1:{config['port']}")
    _say(f"Mailboxes: {names}")
    _say("To connect the extension, run:  python -m mailcode.pair")
    _say("Press Ctrl+C to stop.")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        _say("\nStopped.")
    except Exception:
        log.exception("Sec-Mail stopped because of an error")
        raise
    server.server_close()  # gives the port free
    # A stop that was asked for in the same moment wins.
    if restarting.is_set() and not (settings.DATA_DIR / "stopped").exists():
        log.info("A newer version is in the folder: restarting.")
        Handler.updater.make_sure(updates.start("mailcode.server"), config["port"])


if __name__ == "__main__":
    main()
