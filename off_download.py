"""Gets the local copy of Open Food Facts from the latest GitHub release of the app.

tools/build_off_index.py makes the copy, and RELEASING.md says how it gets into a release.
"""
import hashlib
import http.client
import json
import os
import sqlite3
import threading
import time
import urllib.request
from contextlib import closing, suppress
from pathlib import Path

LATEST = "https://api.github.com/repos/eldanreyy/sari-sari-inventory/releases/latest"
FILE = "off_products.db"


def copy_date(path):
    """The date of the local copy of Open Food Facts, such as 2026-12-28, or None if it can't be used."""
    with suppress(sqlite3.Error), closing(
            sqlite3.connect(Path(path).resolve().as_uri() + "?mode=ro", uri=True, timeout=5)) as db:
        row = db.execute("SELECT value FROM info WHERE key = 'updated'").fetchone()
        # Also fails if the file is damaged or has no products to search.
        if row and db.execute("SELECT 1 FROM products_fts JOIN products p ON p.id = products_fts.rowid").fetchone():
            return row[0]
    return None


def is_same(path, asset):
    """Whether the file is exactly the one in the release."""
    if path.stat().st_size != asset["size"]:
        return False
    digest = asset.get("digest")  # GitHub leaves it empty for some files.
    return not digest or digest == "sha256:" + hashlib.sha256(path.read_bytes()).hexdigest()


class Updater:
    """Downloads the copy in the background when the one here is missing or older than the release's."""

    def __init__(self, path):
        self.path = Path(path)
        self.lock = threading.Lock()
        self.state, self.done, self.size = "", 0, 0

    def status(self):
        """state is empty before the first check, then checking, downloading, done, current, none or failed."""
        return {"updated": copy_date(self.path), "state": self.state, "done": self.done, "size": self.size}

    def start(self):
        with self.lock:
            if self.state in ("checking", "downloading"):
                return
            self.state, self.done, self.size = "checking", 0, 0
        threading.Thread(target=self.run, daemon=True).start()

    def run(self):
        try:
            self.state = self.update()
        except (OSError, http.client.HTTPException, ValueError, KeyError, TypeError):
            self.state = "failed"  # Offline, or something is wrong with the release. The old copy is still there.

    def update(self):
        with urllib.request.urlopen(LATEST, timeout=10) as reply:
            assets = json.load(reply)["assets"]
        asset = next((asset for asset in assets if asset["name"] == FILE), None)
        if not asset:
            return "none"
        here = copy_date(self.path)
        # A copy is always older than its upload, so one from that day or later can't be behind it.
        if here and (here >= asset["updated_at"][:10] or is_same(self.path, asset)):
            return "current"
        self.size, self.state = asset["size"], "downloading"
        new = self.path.with_name(FILE + ".download")
        try:
            with urllib.request.urlopen(asset["browser_download_url"], timeout=30) as reply, open(new, "wb") as file:
                while self.done <= self.size and (part := reply.read1(65536)):
                    file.write(part)
                    self.done += len(part)
            date = copy_date(new)
            if not is_same(new, asset) or not date:
                raise ValueError("The download is damaged.")
            if here and date < here:
                return "current"
            self.replace(new)
            return "done"
        finally:
            with suppress(OSError):
                new.unlink(missing_ok=True)

    def replace(self, new):
        # Windows can't replace the file during a search, which takes a moment.
        for _ in range(20):
            with suppress(PermissionError):
                return os.replace(new, self.path)
            time.sleep(0.25)
        os.replace(new, self.path)
