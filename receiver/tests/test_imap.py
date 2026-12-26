"""The app-password (IMAP) mailbox, against a tiny mail server that lives inside the test."""

import json
import os
import socketserver
import tempfile
import threading
import time
import unittest
from email.utils import formatdate

MAIL = (
    b"From: Example <noreply@example.com>\r\nTo: me@example.com\r\n"
    b"Subject: Your sign-in code\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n"
    b"Your verification code is 482913. It expires in 10 minutes.\r\n"
)


class FakeImap(socketserver.StreamRequestHandler):
    """Just enough IMAP for one mailbox with one fresh message."""

    def handle(self):
        self.wfile.write(b"* OK ready\r\n")
        for raw in self.rfile:
            tag, _, rest = raw.decode().strip().partition(" ")
            command = rest.upper()
            out = self.wfile.write
            if command.startswith("CAPABILITY"):
                out(b"* CAPABILITY IMAP4rev1\r\n")
            elif command.startswith("LOGIN"):
                if "right-password" not in rest:
                    out(f"{tag} NO wrong password\r\n".encode())
                    continue
            elif command.startswith("LIST"):
                out(b'* LIST (\\HasNoChildren) "/" "INBOX"\r\n* LIST (\\HasNoChildren \\All) "/" "[Gmail]/Alle Nachrichten"\r\n')
            elif command.startswith(("EXAMINE", "SELECT")):
                self.server.selected = rest
                out(b"* 1 EXISTS\r\n")
            elif command.startswith("UID SEARCH"):
                out(b"* SEARCH 7\r\n")
            elif command.startswith("UID FETCH"):
                when = time.strftime("%d-%b-%Y %H:%M:%S +0000", time.gmtime())
                out(f'* 1 FETCH (UID 7 INTERNALDATE "{when}" BODY[] {{{len(MAIL)}}}\r\n'.encode() + MAIL + b")\r\n")
            elif command.startswith("LOGOUT"):
                out(f"* BYE\r\n{tag} OK\r\n".encode())
                return
            out(f"{tag} OK done\r\n".encode())


class ImapMailbox(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.folder = tempfile.TemporaryDirectory()
        os.environ["MAILCODE_DATA"] = cls.folder.name
        cls.server = socketserver.ThreadingTCPServer(("127.0.0.1", 0), FakeImap)
        cls.server.daemon_threads = True
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()
        cls.host = f"127.0.0.1:{cls.server.server_address[1]}"
        # The data folder is read when the module loads, so load it only now.
        import importlib

        import mailcode.config

        importlib.reload(mailcode.config)

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.folder.cleanup()

    def test_password_is_saved_unreadable(self):
        from mailcode.protect import protect, unprotect

        saved = protect("abcd efgh ijkl mnop")
        self.assertNotIn("abcd", saved)
        self.assertEqual(unprotect(saved), "abcd efgh ijkl mnop")

    def test_add_read_and_remove(self):
        from mailcode import accounts, config
        from mailcode.finder import Finder

        settings = config.load()
        with self.assertRaises(accounts.AccountError):
            accounts.add_with_password(settings, "me@example.com", "wrong", self.host)
        self.assertEqual(settings["accounts"], [])

        entry = accounts.add_with_password(settings, "Me@Example.com", "right -password", self.host)
        self.assertEqual((entry["name"], entry["address"], entry["type"]), ("me", "me@example.com", "imap"))
        saved = config.token_file("imap", "me").read_text(encoding="utf-8")
        self.assertNotIn("right-password", saved)
        self.assertIn("password", json.loads(saved))

        found, problems = Finder(settings).find("example.com", wait=0, exclude=set())
        self.assertEqual(problems, {})
        self.assertEqual((found.code, found.message.sender_email, found.site_match), ("482913", "noreply@example.com", 2))
        # Opened read-only, in the folder that holds all mail whatever its language.
        self.assertIn("EXAMINE", self.server.selected.upper())
        self.assertIn("Alle Nachrichten", self.server.selected)

        # A name given to it is kept when it is signed in again, and can be taken away.
        accounts.set_label(settings, "me", "  My   work ")
        accounts.add_with_password(settings, "me@example.com", "right-password", self.host)
        self.assertEqual(accounts.label_of(config.load(), "me"), "My work")
        accounts.set_label(settings, "me", "")
        self.assertEqual(accounts.label_of(config.load(), "me"), "")
        with self.assertRaises(accounts.AccountError):
            accounts.set_label(settings, "nobody", "x")

        accounts.remove("me", settings)
        self.assertEqual(settings["accounts"], [])
        self.assertFalse(config.token_file("imap", "me").exists())


if __name__ == "__main__":
    unittest.main()
