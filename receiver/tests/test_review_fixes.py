"""Cases found in the December 2026 review."""

import tempfile
import unittest
from pathlib import Path

from mailcode.extract import find_code
from mailcode.files import write_safely
from mailcode.match import NO_MATCH, SAME_DOMAIN, match_level


class SplitCodes(unittest.TestCase):
    def test_codes_split_by_spaces_or_a_dash_are_read_whole(self):
        for body in ["Your code is 4829-1376", "Your code: 4829 1376"]:
            self.assertEqual(find_code("Your code", body), "48291376", body)
        for body in ["Your code is 48 29 13", "Your code is 4 8 2 9 1 3", "Enter this code\n4\n8\n2\n9\n1\n3\n"]:
            self.assertEqual(find_code("Verify", body), "482913", body)

    def test_id_numbers_are_not_codes(self):
        self.assertIsNone(find_code("Password reset", "We got a request to reset your password. Request ID 5512879"))
        self.assertEqual(find_code("Login code", "Your login code is 640915. Device ID 883921"), "640915")


class CountryDomains(unittest.TestCase):
    def test_two_sites_under_one_country_ending_are_not_the_same_site(self):
        for site, sender in [("secure.bank.co.id", "x@evil.co.id"), ("login.shop.com.cn", "x@phish.com.cn"),
                             ("bank.gov.au", "x@other.gov.au"), ("www.bank.co.kr", "x@evil.co.kr")]:
            self.assertEqual(match_level(site, sender), NO_MATCH, site)
        self.assertEqual(match_level("login.bank.co.kr", "otp@mail.bank.co.kr"), SAME_DOMAIN)
        self.assertEqual(match_level("account.id.me", "help@id.me"), SAME_DOMAIN)


class SafeWrites(unittest.TestCase):
    def test_a_file_is_replaced_whole(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "config.json"
            write_safely(path, "old")
            write_safely(path, "new")
            self.assertEqual(path.read_text(encoding="utf-8"), "new")
            self.assertEqual([p.name for p in Path(folder).iterdir()], ["config.json"])


if __name__ == "__main__":
    unittest.main()
