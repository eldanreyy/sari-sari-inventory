"""Run with: python -m unittest discover tests"""
import contextlib
import hashlib
import http.server
import json
import sqlite3
import sys
import tempfile
import threading
import time
import unittest
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT), str(ROOT / "tools")]
import build_off_index
import off_download
import server


class GitHub(http.server.BaseHTTPRequestHandler):
    """Stands in for GitHub: a latest release, and the file attached to it."""

    def do_GET(self):
        s = self.server
        if self.path == "/latest":
            body = json.dumps({"tag_name": "v1.0.10", "assets": s.assets}).encode()
        else:
            s.downloads += 1
            body = s.sent
        self.send_response(s.status)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body[:len(body) // 2])
        if self.path != "/latest":
            s.halfway.set()
            s.go_on.wait(10)
        with contextlib.suppress(ConnectionError):  # The app hangs up when the answer is an error.
            self.wfile.write(body[len(body) // 2:])

    def log_message(self, *args):
        pass


class DownloadTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)
        self.file = self.folder / "off_products.db"
        self.github = self.start(http.server.ThreadingHTTPServer(("127.0.0.1", 0), GitHub))
        self.github.status, self.github.assets, self.github.downloads = 200, [], 0
        self.github.halfway, self.github.go_on = threading.Event(), threading.Event()
        self.github.go_on.set()
        self.web = self.start(server.Server(0, self.folder / "test.db"))
        latest = off_download.LATEST
        off_download.LATEST = f"http://127.0.0.1:{self.github.server_port}/latest"
        self.addCleanup(setattr, off_download, "LATEST", latest)

    def start(self, site):
        threading.Thread(target=site.serve_forever, daemon=True).start()
        self.addCleanup(site.server_close)
        self.addCleanup(site.shutdown)
        return site

    def make(self, path, date, name="Tuna"):
        with contextlib.closing(sqlite3.connect(path)) as db, db:
            db.executescript(build_off_index.SCHEMA)
            db.execute("INSERT INTO products VALUES (NULL, '1', ?, '', '', '', '')", (name,))
            db.execute("INSERT INTO products_fts(products_fts) VALUES ('rebuild')")
            db.execute("INSERT INTO info VALUES ('updated', ?)", (date,))
        return path.read_bytes()

    def release(self, date, uploaded, name="Tuna", sent=None, digest=True):
        data = self.make(self.folder / f"release-{name}.db", date, name)
        self.github.sent = data if sent is None else sent
        self.github.assets = [{
            "name": "off_products.db", "size": len(data), "updated_at": uploaded + "T08:00:00Z",
            "digest": "sha256:" + hashlib.sha256(data).hexdigest() if digest else None,
            "browser_download_url": f"http://127.0.0.1:{self.github.server_port}/file"}]
        return data

    def ask(self, data=None):
        request = urllib.request.Request(
            f"http://127.0.0.1:{self.web.server_port}/api/off-products", data, {"Content-Type": "application/json"})
        with urllib.request.urlopen(request, timeout=10) as r:
            return json.load(r)

    def update(self):
        """Start a check, as the page does, and return how it ended."""
        return self.finish(self.ask(b"{}"))

    def finish(self, now):
        for _ in range(200):
            if now["state"] not in ("checking", "downloading"):
                return now
            time.sleep(0.05)
            now = self.ask()
        self.fail("It never finished.")

    def leftovers(self):
        return [f.name for f in self.folder.iterdir() if f.name.startswith("off_products.db.")]

    def test_downloads_a_missing_file(self):
        data = self.release("2026-12-28", "2026-12-29")
        now = self.update()
        self.assertEqual((now["state"], now["updated"]), ("done", "2026-12-28"))
        self.assertEqual(self.file.read_bytes(), data)
        self.assertEqual(self.leftovers(), [])

    def test_replaces_an_older_file(self):
        self.make(self.file, "2026-10-01")
        self.release("2026-12-28", "2026-12-29", "New")
        self.assertEqual(self.update()["updated"], "2026-12-28")

    def test_does_not_download_the_same_file_again(self):
        self.release("2026-12-28", "2026-12-29")
        self.update()
        self.assertEqual(self.update()["state"], "current")
        self.assertEqual(self.github.downloads, 1)

    def test_does_not_download_when_your_own_copy_is_newer(self):
        self.make(self.file, "2027-03-01")
        self.release("2026-12-28", "2026-12-29", "New")
        self.assertEqual(self.update(), {"updated": "2027-03-01", "state": "current", "done": 0, "size": 0})
        self.assertEqual(self.github.downloads, 0)

    def test_keeps_a_newer_copy_when_an_old_file_was_attached_later(self):
        self.make(self.file, "2027-03-01")
        self.release("2026-12-28", "2027-04-01", "New")
        now = self.update()
        self.assertEqual((now["state"], now["updated"]), ("current", "2027-03-01"))

    def check_old_file_stays(self):
        old = self.make(self.file, "2026-10-01", "Old")
        now = self.update()
        self.assertEqual((now["state"], now["updated"]), ("failed", "2026-10-01"))
        self.assertEqual(self.file.read_bytes(), old)
        self.assertEqual(self.leftovers(), [])

    def test_old_file_stays_when_github_fails(self):
        self.github.status = 503
        self.check_old_file_stays()

    def test_old_file_stays_when_offline(self):
        off_download.LATEST = "http://127.0.0.1:9/latest"
        self.check_old_file_stays()

    def test_old_file_stays_when_the_download_stops_early(self):
        data = self.release("2026-12-28", "2026-12-29", "New")
        self.github.sent = data[:len(data) // 2]
        self.check_old_file_stays()

    def test_old_file_stays_when_the_download_is_altered(self):
        data = self.release("2026-12-28", "2026-12-29", "New")
        self.github.sent = data[:-1] + bytes([data[-1] ^ 1])
        self.check_old_file_stays()

    def test_old_file_stays_when_the_release_has_a_file_we_cannot_use(self):
        self.release("2026-12-28", "2026-12-29", "New", sent=b"x" * 5000, digest=False)
        self.github.assets[0]["size"] = 5000
        self.check_old_file_stays()

    def test_a_release_without_the_file_changes_nothing(self):
        old = self.make(self.file, "2026-10-01")
        self.assertEqual(self.update()["state"], "none")
        self.assertEqual(self.file.read_bytes(), old)

    def test_shows_progress_and_the_app_answers_meanwhile(self):
        data = self.release("2026-12-28", "2026-12-29")
        self.github.go_on.clear()
        self.ask(b"{}")
        self.github.halfway.wait(5)
        for _ in range(100):
            now = self.ask()
            if now["done"]:
                break
            time.sleep(0.02)
        self.ask(b"{}")  # A second click doesn't start a second download.
        self.assertEqual((now["state"], now["size"], now["updated"]), ("downloading", len(data), None))
        self.assertTrue(0 < now["done"] < len(data))
        self.github.go_on.set()
        self.assertEqual(self.finish(now)["state"], "done")
        self.assertEqual(self.github.downloads, 1)


if __name__ == "__main__":
    unittest.main()
