"""The practice code, and reading only a site's own mailbox while waiting for it."""

import os
import tempfile
import time
import unittest

from mailcode.sources import Message


class CountingSource:
    """A pretend mailbox that counts how often it is read."""

    def __init__(self, name, messages=()):
        self.name, self.messages, self.reads = name, list(messages), 0

    def recent(self, since):
        self.reads += 1
        return [m for m in self.messages if m.received >= since]


def code_mail(account, sender, code):
    return Message(id=f"{account}-{code}", account=account, sender_name="", sender_email=sender,
                   subject="Your code", text=f"Your verification code is {code}.", received=time.time())


class FinderTests(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        os.environ["MAILCODE_DATA"] = self.folder.name
        import importlib

        import mailcode.config
        import mailcode.finder

        importlib.reload(mailcode.config)
        self.finder_module = importlib.reload(mailcode.finder)
        self.finder_module.POLL_SECONDS = 0.05
        self.finder_module.SHARE_SECONDS = 0.01
        self.finder_module.FULL_EVERY_SECONDS = 0.2
        self.finder = self.finder_module.Finder({"accounts": [], "max_age_minutes": 10, "fresh_seconds": 180})

    def tearDown(self):
        self.folder.cleanup()

    def test_practice_code_is_found_for_its_own_page_only(self):
        code = self.finder.practice("127.0.0.1")
        self.assertRegex(code, r"^\d{6}$")
        found, _ = self.finder.find("127.0.0.1", wait=0, exclude=set())
        self.assertEqual((found.code, found.site_match), (code, 2))
        elsewhere, _ = self.finder.find("example.com", wait=0, exclude=set())
        self.assertEqual(elsewhere.site_match, 0)
        self.assertEqual(self.finder.recent("example.com"), [], "practice codes stay out of the list of earlier codes")

    def test_a_sites_mailbox_is_remembered_and_read_more_often(self):
        work = CountingSource("work", [code_mail("work", "noreply@example.com", "482913")])
        home = CountingSource("home")
        self.finder.sources = [work, home]

        found, _ = self.finder.find("login.example.com", wait=0, exclude=set())
        self.assertEqual(found.message.account, "work")
        self.assertEqual(self.finder._preferred("www.example.com"), "work")

        # Nothing new arrives: while waiting, the remembered mailbox is read
        # every time and the other one only now and then.
        work.messages, work.reads, home.reads = [], 0, 0
        time.sleep(0.05)  # let the shared reading of a moment ago run out
        nothing, _ = self.finder.find("login.example.com", wait=0.6, exclude=set())
        self.assertIsNone(nothing)
        self.assertGreater(work.reads, home.reads + 2)
        self.assertGreaterEqual(home.reads, 1)

    def test_nothing_is_handed_out_while_paused(self):
        code = self.finder.practice("127.0.0.1")
        until = self.finder.pause(60)
        self.assertGreater(until, time.time() + 3500)
        self.assertEqual(self.finder.find("127.0.0.1", wait=0, exclude=set()), (None, {}))
        self.assertEqual(self.finder.pause(0), 0)
        found, _ = self.finder.find("127.0.0.1", wait=0, exclude=set())
        self.assertEqual(found.code, code)

    def test_a_removed_mailbox_is_no_longer_preferred(self):
        self.finder._remember("example.com", "gone")
        self.assertIsNone(self.finder._preferred("example.com"))


if __name__ == "__main__":
    unittest.main()
