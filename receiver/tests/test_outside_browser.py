"""The emails without a code, and typing a code into a program outside the browser."""

import json
import os
import sys
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request
from unittest import mock

from mailcode.sources import Message


def mail(name, text, age=0.0, subject="Hello"):
    return Message(id=name, account="work", sender_name=name, sender_email=f"{name}@example.com",
                   subject=subject, text=text, received=time.time() - age)


class Box:
    name = "work"

    def __init__(self, *messages):
        self.messages = messages

    def recent(self, since):
        return [m for m in self.messages if m.received >= since]


class ServiceTests(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        os.environ["MAILCODE_DATA"] = self.folder.name
        import importlib

        import mailcode.config

        importlib.reload(mailcode.config)  # or it would use the real settings folder
        from mailcode.server import make_server

        config = {"accounts": [], "max_age_minutes": 10, "fresh_seconds": 180, "port": 0, "token": "t"}
        self.server = make_server(config)
        handler = self.server.RequestHandlerClass
        handler.port = self.server.server_port  # requests must name the port
        self.finder = handler.finder
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        for pace in ("HOT_SECONDS", "COLD_SECONDS"):  # look often, so the tests do not wait
            fast = mock.patch(f"mailcode.finder.{pace}", 0.05)
            fast.start()
            self.addCleanup(fast.stop)
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)

    def ask(self, path, token="t"):
        request = urllib.request.Request(
            f"http://127.0.0.1:{self.server.server_port}{path}", headers={"Authorization": f"Bearer {token}"}
        )
        with urllib.request.urlopen(request, timeout=20) as answer:
            return json.load(answer)

    def test_only_emails_without_a_code_are_listed_newest_first(self):
        self.finder.sources = [Box(
            mail("older", "Nothing here", 60), mail("newer", "\u200b\u034f  Hi \n there " + "x" * 5000, 5),
            mail("coded", "Your verification code is 482913."), mail("ancient", "Long ago", 3600),
        )]
        items = self.ask("/v1/emails")["items"]
        self.assertEqual([i["sender_name"] for i in items], ["newer", "older"])
        self.assertTrue(items[0]["text"].startswith("Hi there x"))
        self.assertLessEqual(len(items[0]["text"]), 1200)

    def test_the_list_needs_the_token_and_stays_empty_while_paused(self):
        self.finder.sources = [Box(mail("someone", "Nothing here"))]
        with self.assertRaises(urllib.error.HTTPError) as refused:
            self.ask("/v1/emails", token="wrong")
        self.assertEqual(refused.exception.code, 401)
        refused.exception.close()
        self.finder.pause(5)
        self.assertEqual(self.ask("/v1/emails")["items"], [])

    def test_outside_gets_no_code_a_page_was_given_but_may_repeat_its_own(self):
        self.finder.sources = [Box(mail("shop", "Your verification code is 482913.", 5))]
        self.assertEqual(self.ask("/v1/code?site=shop.test&wait=0")["code"], "482913")
        self.assertIsNone(self.ask("/v1/code?site=&wait=0&outside=1")["code"])
        self.finder.handed.clear()
        first = self.ask("/v1/code?site=&wait=0&outside=1&again=")
        self.assertEqual(first["code"], "482913")
        self.assertIsNone(self.ask("/v1/code?site=&wait=0&outside=1")["code"])
        self.assertEqual(self.ask(f"/v1/code?site=&wait=0&outside=1&again={first['key']}")["code"], "482913")

    def test_outside_passes_over_a_newer_email_with_only_a_link(self):
        link = mail("link", "Click to verify your email", 1, "Verify your email")
        link.links = [("Verify email", "https://example.com/verify?token=abc")]
        self.finder.sources = [Box(link, mail("shop", "Your verification code is 482913.", 5))]
        self.assertEqual(self.ask("/v1/code?site=&wait=0&outside=1")["code"], "482913")


@unittest.skipUnless(sys.platform == "win32", "typing into programs is for Windows")
class TypingTests(unittest.TestCase):
    def setUp(self):
        from mailcode import typing_out

        self.module = typing_out
        self.sent = []

        def send(count, events, size):
            self.sent += [(chr(events[i].either.ki.wScan), events[i].either.ki.dwFlags) for i in range(count)]
            return count

        self.fake = mock.patch.object(typing_out, "user32", mock.Mock(
            SendInput=send, GetAsyncKeyState=lambda key: 0, GetForegroundWindow=mock.Mock(return_value=7)))
        self.fake.start()
        self.addCleanup(self.fake.stop)

    def test_each_character_goes_down_and_up(self):
        self.assertTrue(self.module.type_text("A1b", 7))
        self.assertEqual(self.sent, [(c, flags) for c in "A1b" for flags in (4, 6)])

    def test_it_stops_when_another_window_comes_in_front(self):
        self.module.user32.GetForegroundWindow = mock.Mock(side_effect=[7, 7, 9])
        self.assertFalse(self.module.type_text("123456", 7))
        self.assertEqual("".join(c for c, flags in self.sent if flags == 4), "12")

    def test_nothing_but_letters_and_digits_is_ever_typed(self):
        for text in ("12\n34", "12 34", "", "\u0661\u0662"):
            self.assertFalse(self.module.type_text(text, 7))
        self.assertFalse(self.module.type_text("1234", 0))
        self.assertEqual(self.sent, [])

    def test_held_keys_stop_it(self):
        self.module.user32.GetAsyncKeyState = lambda key: -32768 if key == 0x11 else 0
        self.assertFalse(self.module.keys_let_go(0.05))

    def test_windows_accepts_the_size_of_an_input(self):
        import ctypes

        self.assertEqual(ctypes.sizeof(self.module.INPUT), 40 if ctypes.sizeof(ctypes.c_void_p) == 8 else 28)


if __name__ == "__main__":
    unittest.main()
