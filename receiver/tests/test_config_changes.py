"""The service takes up settings that another program changed, and forgets old emails."""

import importlib
import json
import os
import tempfile
import time
import unittest


class OutsideChanges(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        os.environ["MAILCODE_DATA"] = self.folder.name
        import mailcode.config
        import mailcode.finder

        self.config = importlib.reload(mailcode.config)
        self.finder_module = importlib.reload(mailcode.finder)

    def tearDown(self):
        self.folder.cleanup()

    def test_a_mailbox_added_by_another_program_is_kept(self):
        settings = self.config.load()
        finder = self.finder_module.Finder(settings)
        self.assertFalse(finder.take_up_changes())
        # python -m mailcode.signin, in another process, adds a mailbox.
        time.sleep(0.02)
        on_disk = json.loads(self.config.CONFIG_FILE.read_text(encoding="utf-8"))
        on_disk["accounts"].append({"name": "test", "type": "eml_dir", "path": self.folder.name})
        self.config.CONFIG_FILE.write_text(json.dumps(on_disk, indent=2), encoding="utf-8")
        self.assertTrue(finder.take_up_changes())
        self.assertEqual([a["name"] for a in settings["accounts"]], ["test"])
        # A later save by the service keeps it.
        settings["always_watch"] = True
        self.config.save(settings)
        saved = json.loads(self.config.CONFIG_FILE.read_text(encoding="utf-8"))
        self.assertEqual([a["name"] for a in saved["accounts"]], ["test"])
        self.assertFalse(finder.take_up_changes())

    def test_a_deleted_settings_file_is_not_made_again(self):
        settings = self.config.load()
        finder = self.finder_module.Finder(settings)
        self.config.CONFIG_FILE.unlink()  # the uninstaller deletes Sec-Mail's data
        self.assertFalse(finder.take_up_changes())
        self.assertFalse(self.config.CONFIG_FILE.exists())

    def test_old_emails_are_forgotten(self):
        finder = self.finder_module.Finder({"accounts": [], "max_age_minutes": 10, "fresh_seconds": 180})
        finder._codes = {f"x:{n}": (None, None) for n in range(400)}
        finder.handed = {f"x:{n}" for n in range(400)}
        finder._all([], "example.com", set())
        self.assertEqual((finder._codes, finder.handed), ({}, set()))


if __name__ == "__main__":
    unittest.main()
