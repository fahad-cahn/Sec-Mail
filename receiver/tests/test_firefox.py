"""The Firefox copy of the extension, and which Firefox addresses the service listens to."""

import json
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from mailcode import firefox
from mailcode.server import Handler


class FirefoxTests(unittest.TestCase):
    def test_manifest_is_rewritten_for_firefox(self):
        source = json.loads((firefox.SOURCE / "manifest.json").read_text(encoding="utf-8"))
        changed = firefox.manifest_for_firefox(source)
        self.assertEqual(changed["background"], {"scripts": ["background.js"], "type": "module"})
        self.assertNotIn("offscreen", changed["permissions"])
        self.assertIn("nativeMessaging", changed["permissions"])
        self.assertEqual(changed["browser_specific_settings"]["gecko"]["id"], firefox.EXTENSION_ID)
        self.assertNotIn("upgrade-insecure-requests", changed["content_security_policy"]["extension_pages"])
        self.assertEqual(changed["version"], source["version"])
        # The Chrome manifest itself is left as it was.
        self.assertIn("service_worker", source["background"])

    def test_build_makes_a_loadable_folder(self):
        with tempfile.TemporaryDirectory() as folder:
            target = firefox.build(Path(folder) / "extension-firefox")
            self.assertTrue((target / "background.js").exists())
            self.assertTrue((target / "icons" / "48.png").exists())
            self.assertFalse((target / "offscreen.html").exists())
            packed = firefox.pack(Path(folder) / "mailcode.zip", target)
            self.assertGreater(packed.stat().st_size, 10_000)

    def test_helper_manifest_names_the_extension(self):
        manifest = json.loads(firefox.host_manifest(Path("/somewhere/host.sh")))
        self.assertEqual(manifest["allowed_extensions"], [firefox.EXTENSION_ID])
        self.assertNotIn("allowed_origins", manifest)

    def test_only_addresses_the_helper_wrote_down_are_listened_to(self):
        with tempfile.TemporaryDirectory() as folder:
            with mock.patch.object(firefox, "ORIGINS_FILE", Path(folder) / "native" / "firefox-origins.json"):
                ours = "moz-extension://5c0de5c0-de5c-4de5-8de5-c0de5c0de5c0"
                self.assertFalse(Handler._is_our_firefox(ours))
                firefox.remember_origin(ours)
                firefox.remember_origin(ours)  # twice is once
                self.assertEqual(firefox.known_origins(), [ours])
                self.assertTrue(Handler._is_our_firefox(ours))
                self.assertFalse(Handler._is_our_firefox("moz-extension://00000000-0000-4000-8000-000000000000"))
                # Nothing but a Firefox extension address is ever written down.
                for bad in ("chrome-extension://abc", "https://example.com", "moz-extension://" + "x" * 200, None, 7):
                    firefox.remember_origin(bad)
                self.assertEqual(firefox.known_origins(), [ours])


if __name__ == "__main__":
    unittest.main()
