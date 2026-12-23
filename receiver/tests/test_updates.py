"""The service restarting itself, tried on a copy of the code in a folder of its own."""

import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.request
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

from mailcode import updates


class RestartTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.root, ignore_errors=True)
        shutil.copytree(updates.CODE, self.root / "src" / "mailcode", ignore=shutil.ignore_patterns("__pycache__"))
        self.code = self.root / "src" / "mailcode" / "updates.py"
        text = self.code.read_text(encoding="utf-8")
        quick = text.replace("LOOK_SECONDS = 20", "LOOK_SECONDS = 0.3").replace("SETTLED_SECONDS = 10", "SETTLED_SECONDS = 0.5")
        self.assertNotEqual(text, quick)
        self.code.write_text(quick, encoding="utf-8")
        self.set_version("1.0.0")
        self.data = self.root / "data"
        self.data.mkdir()
        with socket.socket() as free:
            free.bind(("127.0.0.1", 0))
            self.port = free.getsockname()[1]
        (self.data / "config.json").write_text(json.dumps({"port": self.port, "token": "t", "accounts": []}), encoding="utf-8")
        environment = {**os.environ, "MAILCODE_DATA": str(self.data), "PYTHONPATH": str(self.root / "src")}
        self.first = subprocess.Popen(
            [sys.executable, "-m", "mailcode.server"], cwd=self.root, env=environment,
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        )
        self.addCleanup(self.stop)
        self.wait_for(lambda: self.log().count("Started on port") == 1)

    def set_version(self, version):
        (self.root / "pyproject.toml").write_text(f'[project]\nversion = "{version}"\n', encoding="utf-8")

    def log(self):
        file = self.data / "mailcode.log"
        return file.read_text(encoding="utf-8") if file.exists() else ""

    def ask(self, path, method="GET"):
        request = urllib.request.Request(
            f"http://127.0.0.1:{self.port}{path}", method=method, headers={"Authorization": "Bearer t"}
        )
        with urllib.request.urlopen(request, timeout=5) as answer:
            return json.load(answer)

    def stop(self):
        try:
            self.ask("/v1/shutdown", "POST")
        except OSError:
            pass
        if self.first.poll() is None:
            try:
                self.first.wait(5)
            except subprocess.TimeoutExpired:
                self.first.kill()
        time.sleep(0.5)  # the restarted one lets go of its files

    def wait_for(self, true, seconds=25):
        deadline = time.time() + seconds
        while not true():
            self.assertLess(time.time(), deadline, self.log())
            time.sleep(0.1)

    def test_a_new_version_is_started_but_a_broken_one_is_not(self):
        server = self.root / "src" / "mailcode" / "server.py"
        good = server.read_text(encoding="utf-8")
        server.write_text(good + "\nthis is not python\n", encoding="utf-8")
        self.set_version("1.0.1")
        self.wait_for(lambda: "does not load" in self.log())
        self.assertIsNone(self.first.poll())
        self.assertEqual(self.ask("/v1/ping")["paused_until"], 0)

        self.ask("/v1/pause?minutes=5", "POST")  # a pause is not cut short
        server.write_text(good, encoding="utf-8")
        self.set_version("1.0.2")
        time.sleep(5)
        self.assertIsNone(self.first.poll())

        self.ask("/v1/pause?minutes=0", "POST")
        self.wait_for(lambda: self.log().count("Started on port") == 2)
        self.assertEqual(self.first.wait(5), 0)
        self.assertEqual(self.ask("/v1/ping")["paused_until"], 0)
        time.sleep(3)
        self.assertEqual(self.log().count("Started on port"), 2, "it restarts once, not again and again")


class WhenToRestart(unittest.TestCase):
    def test_not_while_someone_waits_signs_in_or_paused(self):
        from mailcode import server

        def may(paused=False, busy=0.0, signing_in=False):
            finder = SimpleNamespace(paused=paused, busy_until=busy)
            signins = SimpleNamespace(state={"running": signing_in})
            with mock.patch.object(server.Handler, "finder", finder, create=True), \
                    mock.patch.object(server.Handler, "signins", signins, create=True):
                return server.may_restart()

        self.assertTrue(may())
        self.assertFalse(may(paused=True))
        self.assertFalse(may(busy=time.time() + 5))
        self.assertFalse(may(signing_in=True))


if __name__ == "__main__":
    unittest.main()
