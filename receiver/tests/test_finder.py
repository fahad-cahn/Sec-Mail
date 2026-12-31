"""Finding codes, and reading only a site's own mailbox while waiting for it."""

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
        self.finder_module.HOT_SECONDS = 0.02
        self.finder_module.COLD_SECONDS = 0.2
        self.finder_module.LOOK_SECONDS = 0.02
        self.finder = self.finder_module.Finder({"accounts": [], "max_age_minutes": 10, "fresh_seconds": 180})

    def tearDown(self):
        self.folder.cleanup()

    def test_a_sites_mailbox_is_remembered_and_read_more_often(self):
        work = CountingSource("work", [code_mail("work", "noreply@example.com", "482913")])
        home = CountingSource("home")
        self.finder.sources = [work, home]

        found, _ = self.finder.find("login.example.com", wait=0, exclude=set())
        self.assertEqual(found.message.account, "work")
        self.assertEqual(self.finder._preferred("www.example.com"), "work")

        # Nothing new arrives: while waiting, the remembered mailbox is looked
        # at much more often than the other one.
        work.messages, work.reads, home.reads = [], 0, 0
        nothing, _ = self.finder.find("login.example.com", wait=2.2, exclude={found.key})
        self.assertIsNone(nothing)
        self.assertGreater(work.reads, home.reads + 2)
        self.assertGreaterEqual(home.reads, 1)

    def test_a_slow_mailbox_does_not_hold_up_a_fast_one(self):
        class Slow(CountingSource):
            def recent(self, since):
                time.sleep(3)
                return super().recent(since)

        fast = CountingSource("fast", [code_mail("fast", "noreply@example.com", "482913")])
        self.finder.sources = [fast, Slow("slow")]
        started = time.time()
        found, _ = self.finder.find("example.com", wait=10, exclude=set())
        self.assertEqual(found.code, "482913")
        self.assertLess(time.time() - started, 1.0, "the code is handed over without waiting for the slow mailbox")

    def test_an_older_code_is_shown_at_once_in_the_popup_only(self):
        mail = code_mail("home", "noreply@example.com", "482913")
        mail.received -= 300
        self.finder.sources = [CountingSource("home", [mail])]
        started = time.time()
        found, _ = self.finder.find("example.com", wait=10, exclude=set(), older=True)
        self.assertEqual(found.code, "482913")
        self.assertLess(time.time() - started, 1.0)
        # A page that fills in by itself still waits for a newer one first.
        started = time.time()
        self.finder.find("example.com", wait=2.2, exclude=set())
        self.assertGreater(time.time() - started, 2.0)
        # And so does the popup when the old code is from someone else.
        started = time.time()
        self.finder.find("other.example", wait=2.2, exclude=set(), older=True)
        self.assertGreater(time.time() - started, 2.0)

    def test_links_that_just_arrived(self):
        def link_mail(number, sender, age):
            return Message(id=f"link-{number}", account="box", sender_name="", sender_email=sender,
                           subject="Verify your email", text="Click the button.", received=time.time() - age,
                           links=[("Verify email", f"https://example.com/verify?token={number}abcdef")])

        box = CountingSource("box", [
            link_mail(1, "noreply@example.com", 60), link_mail(2, "noreply@other.test", 5),
            link_mail(3, "noreply@example.com", 400), code_mail("box", "noreply@example.com", "482913"),
        ])
        self.finder.sources = [box]
        found = self.finder.links("example.com", waiting=False)
        # Newest first, no codes, nothing older than three minutes.
        self.assertEqual([f.message.id for f in found], ["link-2", "link-1"])
        self.assertEqual([f.site_match for f in found], [0, 2])
        self.assertLess(self.finder.busy_until, time.time())  # a single look, not a close watch
        self.finder.pause(5)
        self.assertEqual(self.finder.links("example.com", waiting=False), [])

    def test_nothing_is_handed_out_while_paused(self):
        self.finder.sources = [CountingSource("home", [code_mail("home", "noreply@example.com", "482913")])]
        until = self.finder.pause(60)
        self.assertGreater(until, time.time() + 3500)
        self.assertEqual(self.finder.find("example.com", wait=0, exclude=set()), (None, {}))
        self.assertEqual(self.finder.pause(0), 0)
        found, _ = self.finder.find("example.com", wait=0, exclude=set())
        self.assertEqual(found.code, "482913")

    def test_two_addresses_on_one_site_each_get_their_own_code(self):
        from mailcode.match import normalize_address

        first = code_mail("home", "noreply@example.com", "111111")
        first.to = [normalize_address("Ada.Lovelace+shop@gmail.com")]
        first.received -= 30
        second = code_mail("work", "noreply@example.com", "222222")
        second.to = [normalize_address("ada@outlook.com")]
        self.finder.sources = [CountingSource("home", [first]), CountingSource("work", [second])]

        ask = lambda to: self.finder.find("example.com", wait=0, exclude=set(), to=to)[0]
        self.assertEqual(ask("").code, "222222", "without an address: the newest")
        self.assertEqual(ask("adalovelace@gmail.com").code, "111111", "Gmail ignores dots and +tags")
        self.assertEqual(ask("ADA@outlook.com").code, "222222")
        # An address read badly off the page (a masked one) must not hide every code.
        self.assertEqual(ask("n@gmail.com").code, "222222")
        # An email that does not say who it is for is never left out.
        second.to = []
        self.assertEqual(ask("adalovelace@gmail.com").code, "222222")

    def test_a_connected_mailbox_waits_for_its_own_email(self):
        other = code_mail("work", "noreply@example.com", "222222")
        other.to = ["ada@outlook.com"]
        self.finder.sources = [CountingSource("work", [other])]
        self.finder.config["accounts"] = [{"name": "home", "type": "gmail", "address": "ada.lovelace@gmail.com"}]
        found, _ = self.finder.find("example.com", wait=0, exclude=set(), to="ada.lovelace@gmail.com")
        self.assertIsNone(found, "the other address's code is not taken while this one's email is still on its way")

    def test_a_code_no_page_took_is_offered_to_the_tray_icon(self):
        mail = code_mail("home", "noreply@game.example", "909090")
        mail.received -= 10
        self.finder.sources = [CountingSource("home", [mail])]
        self.finder.wake()
        self.finder._settle(2)
        self.assertEqual(self.finder.unseen().code, "909090")
        # Once a browser page has been given it, the tray icon keeps quiet about it.
        self.finder.find("game.example", wait=0, exclude=set())
        self.assertIsNone(self.finder.unseen())

    def test_a_brand_new_code_waits_a_moment_for_the_browser(self):
        self.finder.sources = [CountingSource("home", [code_mail("home", "noreply@game.example", "909090")])]
        self.finder.wake()
        self.finder._settle(2)
        self.assertIsNone(self.finder.unseen())

    def test_a_removed_mailbox_is_no_longer_preferred(self):
        self.finder._remember("example.com", "gone")
        self.assertIsNone(self.finder._preferred("example.com"))


if __name__ == "__main__":
    unittest.main()
