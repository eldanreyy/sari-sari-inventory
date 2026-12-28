"""Makes the local copy of Open Food Facts that the app searches for product images.

Run: python tools/build_off_index.py

It reads the official Open Food Facts export over the internet (about 1.6 GB, never saved to
disk), keeps the products sold in the Philippines and saves them in
%LOCALAPPDATA%\\SariSariInventory\\off_products.db. The old copy is replaced only when the new
one is complete. This is not part of the .exe and never touches the inventory.

The data is from Open Food Facts, under the Open Database License (ODbL).
"""
import argparse
import email.utils
import gzip
import http.client
import io
import os
import sqlite3
import sys
import time
import urllib.error
import urllib.request
import zlib
from contextlib import closing
from pathlib import Path

EXPORT = "https://static.openfoodfacts.org/data/en.openfoodfacts.org.products.csv.gz"
AGENT = "SariSariInventory/1.0"
COUNTRY = "en:philippines"
FIELDS = ("code", "product_name", "brands", "quantity", "image_url", "image_small_url")
RETRIES = 10  # Failed connections in a row before giving up.
RETRY_WAIT = 15  # Seconds between them.
MB = 1024 * 1024
SCHEMA = """
CREATE TABLE products (
    id              INTEGER PRIMARY KEY,
    code            TEXT NOT NULL UNIQUE,
    product_name    TEXT NOT NULL,
    brands          TEXT NOT NULL,
    quantity        TEXT NOT NULL,
    image_url       TEXT NOT NULL,
    image_small_url TEXT NOT NULL
);
CREATE VIRTUAL TABLE products_fts USING fts5(
    product_name, brands, quantity,
    content='products', content_rowid='id', tokenize='unicode61 remove_diacritics 2'
);
CREATE TABLE info (key TEXT PRIMARY KEY, value TEXT NOT NULL);
"""


class BuildError(Exception):
    """The copy could not be made. The text says why."""


class Download(io.RawIOBase):
    """Reads a file from the internet, and carries on from the same place if the connection drops."""

    def __init__(self, url):
        self.url, self.done, self.size, self.tag, self.response = url, 0, None, None, None
        self.reconnect()

    def readable(self):
        return True

    def connect(self):
        headers = {"User-Agent": AGENT}
        if self.done:
            headers["Range"] = f"bytes={self.done}-"
            if self.tag:
                headers["If-Match"] = self.tag  # Never join halves of two different exports.
        response = urllib.request.urlopen(urllib.request.Request(self.url, headers=headers), timeout=60)
        if self.done and response.status != 206:
            response.close()
            raise BuildError("The download stopped and could not be continued. Run the script again.")
        if not self.done:
            self.size = int(response.headers["Content-Length"] or 0)
            self.tag = response.headers["ETag"]
            self.modified = response.headers["Last-Modified"]
        self.response = response

    def reconnect(self):
        for tries in range(1, RETRIES + 1):
            try:
                return self.connect()
            except (OSError, http.client.HTTPException) as e:
                if isinstance(e, urllib.error.HTTPError) and e.code == 412:
                    raise BuildError("Open Food Facts published a new export during the download. "
                                     "Run the script again.") from None
                if tries == RETRIES:
                    raise BuildError(f"Open Food Facts could not be reached: {e}") from None
                print(f"\nNo connection ({e}). Trying again in {RETRY_WAIT} seconds.", flush=True)
                time.sleep(RETRY_WAIT)

    def readinto(self, buffer):
        while True:
            try:
                count = self.response.readinto(buffer)
            except (OSError, http.client.HTTPException):
                count = 0
            if count or self.done >= self.size:
                self.done += count
                return count
            self.response.close()
            print(f"\nThe connection dropped at {self.done / MB:.0f} MB. Continuing from there.", flush=True)
            self.reconnect()

    def close(self):
        if self.response:
            self.response.close()
        super().close()


class Progress:
    """One line that updates every second."""

    def __init__(self, download):
        self.download, self.start, self.next = download, time.monotonic(), 0

    def show(self, kept, last=False):
        now = time.monotonic()
        if now < self.next and not last:
            return
        self.next = now + 1
        done, size = self.download.done, self.download.size
        left = (now - self.start) * (size - done) / done / 60 if done else 0
        print(f"\r{done / size if size else 0:4.0%}  {done / MB:,.0f} of {size / MB:,.0f} MB  "
              f"{kept:,} products kept  about {left:.0f} min left   ", end="\n" if last else "", flush=True)


def products(lines, progress):
    """Yield the FIELDS of each product sold in the Philippines."""
    # The export has tabs between columns and no quoting, so a " is just part of a name.
    header = next(lines, b"").decode("utf-8-sig").rstrip("\r\n").split("\t")
    missing = {*FIELDS, "countries_tags"} - {*header}
    if missing:
        raise BuildError("The export has changed. Missing columns: " + ", ".join(sorted(missing)))
    country, wanted = header.index("countries_tags"), [header.index(f) for f in FIELDS]
    kept = 0
    for number, line in enumerate(lines):
        if number % 1000 == 0:
            progress.show(kept)
        # Checking the raw line first skips most of the work for the other 4 million products.
        if COUNTRY.encode() not in line:
            continue
        row = line.decode("utf-8", "replace").rstrip("\r\n").split("\t")
        if len(row) == len(header) and row[0] and COUNTRY in row[country].split(","):
            kept += 1
            yield [row[i].strip() for i in wanted]
    progress.show(kept, last=True)


def build(url, path):
    """Make a new copy at path and return how many products it has."""
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    part = path.with_name(path.name + ".part")
    part.unlink(missing_ok=True)
    try:
        with Download(url) as download, closing(sqlite3.connect(part)) as db:
            db.executescript(SCHEMA)
            with db, gzip.GzipFile(fileobj=io.BufferedReader(download, MB)) as lines:
                db.executemany(
                    f"INSERT OR REPLACE INTO products ({', '.join(FIELDS)}) VALUES (?, ?, ?, ?, ?, ?)",
                    products(lines, Progress(download)))
                db.execute("INSERT INTO products_fts(products_fts) VALUES ('rebuild')")
                made = email.utils.parsedate_to_datetime(download.modified) if download.modified else None
                day = made.strftime("%Y-%m-%d") if made else time.strftime("%Y-%m-%d", time.gmtime())
                db.execute("INSERT INTO info VALUES ('updated', ?)", (day,))
            kept = db.execute("SELECT count(*) FROM products").fetchone()[0]
        if not kept:
            raise BuildError("The export has no products from the Philippines, so something is wrong with it.")
        try:
            os.replace(part, path)
        except PermissionError:
            finished = path.with_name(path.name + ".new")
            os.replace(part, finished)
            raise BuildError(f"The new copy is ready, but the old one is in use. Close the app, delete\n{path}\n"
                             f"and give this file its name:\n{finished}") from None
        return kept
    except (EOFError, gzip.BadGzipFile, zlib.error):
        raise BuildError("The export is damaged. Run the script again later.") from None
    finally:
        part.unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description="Make the local copy of Open Food Facts for the app.")
    parser.add_argument("--out", help="save somewhere else, for testing")
    parser.add_argument("--url", default=EXPORT, help="read another export, for testing")
    args = parser.parse_args()
    if not args.out and "LOCALAPPDATA" not in os.environ:
        sys.exit("Run this on Windows, or say where to save with --out.")
    out = Path(args.out or Path(os.environ["LOCALAPPDATA"]) / "SariSariInventory" / "off_products.db")
    print("Downloading the Open Food Facts export. This can take from minutes to a few hours, depending\n"
          "on your internet. Press Ctrl+C to stop; the copy you have now stays as it is.", flush=True)
    try:
        kept = build(args.url, out)
    except BuildError as e:
        sys.exit(f"\n{e}\nThe copy the app uses was not changed.")
    except KeyboardInterrupt:
        sys.exit("\nStopped. Nothing was changed.")
    with closing(sqlite3.connect(out)) as db:
        photos = db.execute("SELECT count(*) FROM products WHERE image_small_url <> ''").fetchone()[0]
    print(f"Kept {kept:,} products from the Philippines, {photos:,} with a photo.")
    print(f"Saved to {out} ({out.stat().st_size / MB:.1f} MB)")


if __name__ == "__main__":
    main()
