"""The local service the browser extension talks to.

It listens on this computer only (127.0.0.1) and answers two questions:

    GET /v1/status                   which mailboxes are connected
    GET /v1/code?site=example.com    the fresh sign-in code, if there is one

Every request needs the pairing token. Requests from web pages are refused,
so a site you visit cannot ask for your codes.

Start it with:  python -m mailcode.server
"""

import hmac
import json
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit

from mailcode import config as settings
from mailcode.finder import Finder

MAX_WAIT = 60
EXTENSION_ORIGINS = ("chrome-extension://", "moz-extension://")


class Handler(BaseHTTPRequestHandler):
    finder: Finder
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
        self.end_headers()
        self.wfile.write(data)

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
        sent = self.headers.get("Authorization", "").removeprefix("Bearer ").strip()
        if not hmac.compare_digest(sent.encode(), self.token.encode()):
            self._send(401, {"error": "wrong_token"})
            return False
        return True

    def do_GET(self):
        url = urlsplit(self.path)
        query = parse_qs(url.query)
        if not self._allowed():
            return
        if url.path == "/v1/status":
            self._send(200, {"accounts": self.finder.status()})
        elif url.path == "/v1/code":
            self._code(query)
        else:
            self._send(404, {"error": "not_found"})

    def _code(self, query: dict) -> None:
        site = query.get("site", [""])[0][:255]
        try:
            wait = min(max(float(query.get("wait", ["0"])[0]), 0), MAX_WAIT)
        except ValueError:
            wait = 0
        exclude = set(query.get("exclude", []))
        found, problems = self.finder.find(site, wait, exclude)
        if not found:
            self._send(200, {"code": None, "problems": problems})
            return
        message = found.message
        self._send(
            200,
            {
                "code": found.code,
                "key": found.key,
                "account": message.account,
                "sender_name": message.sender_name,
                "sender_email": message.sender_email,
                "subject": message.subject,
                "age_seconds": max(0, int(time.time() - message.received)),
                "site_match": found.site_match,
                "problems": problems,
            },
        )


def make_server(config: dict) -> ThreadingHTTPServer:
    Handler.finder = Finder(config)
    Handler.token = config["token"]
    Handler.port = config["port"]
    return ThreadingHTTPServer(("127.0.0.1", config["port"]), Handler)


def main() -> None:
    config = settings.load()
    server = make_server(config)
    names = ", ".join(a["name"] for a in config["accounts"]) or "none yet (run mailcode.signin)"
    print(f"Mailcode is running on http://127.0.0.1:{config['port']}")
    print(f"Mailboxes: {names}")
    print("To connect the extension, run:  python -m mailcode.pair")
    print("Press Ctrl+C to stop.")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopped.")


if __name__ == "__main__":
    main()
