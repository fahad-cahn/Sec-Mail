"""Signing in to a mailbox from the settings page, without a real browser or account."""

import builtins
import symtable
import threading
import unittest
from pathlib import Path
from unittest import mock

import mailcode
from mailcode import accounts


class SignIn(unittest.TestCase):
    def finish(self, signins):
        for thread in threading.enumerate():
            if thread is not threading.current_thread() and thread.name.endswith("(_run)"):
                thread.join(5)
        self.assertFalse(signins.state["running"])

    def test_gmail_and_outlook_start_and_finish(self):
        for kind in ("gmail", "outlook"):
            changed = mock.Mock()
            signins = accounts.SignIns({"accounts": []}, changed)
            with mock.patch.object(accounts, "add", return_value={"name": "ada"}) as add:
                signins.start(kind)
                self.finish(signins)
            self.assertEqual(add.call_args.args[0], kind)
            self.assertEqual((signins.state["added"], signins.state["error"]), ("ada", None))
            changed.assert_called_once()

    def test_a_second_sign_in_waits_for_the_first_and_works_after_a_failure(self):
        signins = accounts.SignIns({"accounts": []}, mock.Mock())
        hold = threading.Event()

        def abandoned(*_):
            hold.wait(5)
            raise accounts.AccountError("The sign-in was not finished. Try again.")

        with mock.patch.object(accounts, "add", side_effect=abandoned):
            signins.start("gmail")
            with self.assertRaisesRegex(accounts.AccountError, "already open"):
                signins.start("outlook")
            hold.set()
            self.finish(signins)
        self.assertIn("not finished", signins.state["error"])
        with mock.patch.object(accounts, "add", return_value={"name": "ada"}):
            signins.start("outlook")
            self.finish(signins)
        self.assertEqual(signins.state["added"], "ada")


class NoMissingNames(unittest.TestCase):
    def test_every_name_the_service_uses_exists(self):
        """A forgotten import only shows when its line runs; this finds it without running it."""
        for file in Path(mailcode.__file__).parent.rglob("*.py"):
            top = symtable.symtable(file.read_text(encoding="utf-8"), str(file), "exec")
            known = {s.get_name() for s in top.get_symbols() if s.is_assigned() or s.is_imported() or s.is_namespace()}
            known |= set(dir(builtins)) | {"__file__", "__name__", "__doc__", "__annotations__", "__conditional_annotations__"}
            missing, tables = set(), [top]
            while tables:
                table = tables.pop()
                tables += table.get_children()
                known |= {s.get_name() for s in table.get_symbols() if s.is_declared_global() and s.is_assigned()}
                missing |= {s.get_name() for s in table.get_symbols() if s.is_global() and s.is_referenced()}
            self.assertEqual(missing - known, set(), file.name)


if __name__ == "__main__":
    unittest.main()
