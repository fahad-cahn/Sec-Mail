"""Sec-Mail updating itself, tried for real: a pretend GitHub, a computer that cloned it, and its running service."""

import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.error
import urllib.request
from pathlib import Path

from mailcode import updates

QUICK = {
    "updates.py": [("LOOK_SECONDS = 20", "LOOK_SECONDS = 0.3"), ("SETTLED_SECONDS = 10", "SETTLED_SECONDS = 0.5")],
    "updater.py": [("seconds: float = 60) -> None", "seconds: float = 6) -> None")],
}


@unittest.skipUnless(shutil.which("git"), "needs Git")
class UpdateTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.root, ignore_errors=True)
        self.github, self.maker, self.here = self.root / "github.git", self.root / "maker", self.root / "here"
        self.git(self.root, "init", "--quiet", "--bare", "-b", "main", str(self.github))
        self.git(self.root, "init", "--quiet", "-b", "main", str(self.maker))
        self.git(self.maker, "remote", "add", "origin", str(self.github))
        self.code = self.maker / "receiver" / "src" / "mailcode"
        shutil.copytree(updates.CODE, self.code, ignore=shutil.ignore_patterns("__pycache__"))
        for name, changes in QUICK.items():
            text = (self.code / name).read_text(encoding="utf-8")
            for old, new in changes:
                self.assertIn(old, text)
                text = text.replace(old, new)
            (self.code / name).write_text(text, encoding="utf-8")
        self.publish("1.0.0")
        self.git(self.root, "clone", "--quiet", str(self.github), str(self.here))

        self.data = self.root / "data"
        self.data.mkdir()
        with socket.socket() as free:
            free.bind(("127.0.0.1", 0))
            self.port = free.getsockname()[1]
        (self.data / "config.json").write_text(json.dumps({"port": self.port, "token": "t", "accounts": []}), encoding="utf-8")
        environment = {**os.environ, "MAILCODE_DATA": str(self.data), "PYTHONPATH": str(self.here / "receiver" / "src")}
        self.first = subprocess.Popen(
            [sys.executable, "-m", "mailcode.server"], cwd=self.here / "receiver", env=environment,
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        )
        self.addCleanup(self.stop)
        self.wait_for(lambda: self.log().count("Started on port") == 1)

    def git(self, folder, *arguments):
        done = subprocess.run(
            ["git", "-c", "user.name=t", "-c", "user.email=t@example.test", "-C", str(folder), *arguments],
            capture_output=True, text=True,
        )
        self.assertEqual(done.returncode, 0, done.stderr)
        return done.stdout.strip()

    def publish(self, version, ready=True):
        (self.maker / "receiver" / "pyproject.toml").write_text(
            f'[project]\nname = "mailcode"\nversion = "{version}"\n', encoding="utf-8"
        )
        self.git(self.maker, "add", "-A")
        self.git(self.maker, "commit", "--quiet", "-m", version)
        self.git(self.maker, "push", "--quiet", "origin", "main", *(["main:ready"] if ready else []))

    def version_here(self):
        return (self.here / "receiver" / "pyproject.toml").read_text(encoding="utf-8").split('"')[3]

    def log(self):
        file = self.data / "mailcode.log"
        return file.read_text(encoding="utf-8") if file.exists() else ""

    def ask(self, path, method="GET"):
        request = urllib.request.Request(
            f"http://127.0.0.1:{self.port}{path}", method=method, headers={"Authorization": "Bearer t"}
        )
        with urllib.request.urlopen(request, timeout=5) as answer:
            return json.load(answer)

    def update(self):
        """What a click on Update does. Answers with the state it ends in."""
        self.ask("/v1/update", "POST")
        self.wait_for(lambda: not self.ask("/v1/status")["update"]["running"], 90)
        return self.ask("/v1/status")["update"]

    def stop(self):
        try:
            self.ask("/v1/shutdown", "POST")
        except OSError:
            pass
        try:
            self.first.wait(10)
        except subprocess.TimeoutExpired:
            self.first.kill()
        time.sleep(1)

    def wait_for(self, true, seconds=40):
        deadline = time.time() + seconds
        while True:
            try:
                if true():
                    return
            except OSError:
                pass  # restarting
            self.assertLess(time.time(), deadline, self.log())
            time.sleep(0.2)

    def test_a_ready_version_is_installed_and_started(self):
        self.assertEqual(self.update()["problem"], "", "nothing new is not a problem")
        self.publish("1.0.1", ready=False)
        self.assertEqual(self.update()["problem"], "")
        self.assertEqual(self.version_here(), "1.0.0", "a version whose tests have not passed is left alone")

        self.publish("1.0.2")
        state = self.update()
        self.assertEqual((state["problem"], state["updated"]["version"]), ("", "1.0.2"), self.log())
        self.assertEqual(self.version_here(), "1.0.2")
        self.wait_for(lambda: self.log().count("Started on port") == 2)
        self.assertEqual(self.ask("/v1/status")["update"]["updated"]["version"], "1.0.2")
        self.assertGreater(json.loads((self.data / "update.json").read_text(encoding="utf-8"))["next"], time.time() + 23 * 3600)

    def test_a_version_that_does_not_start_is_not_installed(self):
        server = self.code / "server.py"
        server.write_text(server.read_text(encoding="utf-8") + "\nthis is not python\n", encoding="utf-8")
        self.publish("1.0.1")
        self.assertIn("does not start", self.update()["problem"])
        self.assertEqual(self.version_here(), "1.0.0")

    def test_files_changed_by_hand_are_left_alone(self):
        changed = self.here / "receiver" / "src" / "mailcode" / "match.py"
        changed.write_text(changed.read_text(encoding="utf-8") + "\n# mine\n", encoding="utf-8")
        self.publish("1.0.1")
        self.assertIn("changed by hand", self.update()["problem"])
        self.assertEqual(self.version_here(), "1.0.0")
        self.assertTrue(changed.read_text(encoding="utf-8").endswith("# mine\n"))

    def test_the_old_version_comes_back_when_the_new_one_fails_after_all(self):
        server = self.code / "server.py"
        text = server.read_text(encoding="utf-8")
        fails = 'def main() -> None:\n    if not os.environ.get("MAILCODE_TRIAL"):\n        sys.exit(1)\n'
        server.write_text(text.replace("def main() -> None:\n", fails), encoding="utf-8")
        self.publish("1.0.1")
        self.update()
        self.wait_for(lambda: "going back" in self.log() and self.log().count("Started on port") == 2, 60)
        self.assertEqual(self.version_here(), "1.0.0")
        self.assertIsNone(self.ask("/v1/status")["update"]["updated"])

    def test_not_while_paused_and_a_missing_github_is_explained(self):
        self.ask("/v1/pause?minutes=5", "POST")
        with self.assertRaises(urllib.error.HTTPError) as refused:
            self.ask("/v1/update", "POST")
        self.assertIn("paused", json.load(refused.exception)["error"])
        self.ask("/v1/pause?minutes=0", "POST")
        self.github.rename(self.root / "gone.git")
        self.assertIn("GitHub", self.update()["problem"])


if __name__ == "__main__":
    unittest.main()
