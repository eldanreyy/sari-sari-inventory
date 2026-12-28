"""Serves the inventory page and stores its items and sales in a SQLite database.

desktop.py shows the page in its own window. To use a browser instead, run
start.bat, or: python server.py
Only this computer can connect to it.
"""
import argparse
import base64
import collections
import difflib
import functools
import http.client
import json
import math
import os
import re
import sqlite3
import sys
import threading
import time
import unicodedata
import urllib.error
import urllib.request
import uuid
import webbrowser
from contextlib import closing, suppress
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlencode, urlsplit

from off_download import Updater

# The only place the version is set. The GitHub release tag is the same with a "v" in front.
APP_VERSION = "1.0.11"
HERE = Path(__file__).resolve().parent
# A fixed folder, so the window app and the browser version share one inventory.
DATA = Path(os.environ["LOCALAPPDATA"]) / "SariSariInventory" if "LOCALAPPDATA" in os.environ else HERE
SIMILAR = 0.75  # How alike two names must be, from 0 to 1, to ask "Did you mean ...?"
MAX_NAME = 80  # As long as the name box in the page allows.
MAX_BODY = 10 * 1024 * 1024
KEEP_BACKUPS = 5
MAX_IMAGE = 1024 * 1024  # The page shrinks images to 400 px first, so they are far smaller than this.
IMAGE_NAME = re.compile(r"[0-9a-f]{32}\.(jpg|webp)")
IMAGE_KINDS = {"jpg": "image/jpeg", "webp": "image/webp"}
# Open Food Facts allows 10 searches a minute, and may block computers that send more.
OFF_SEARCH = "https://world.openfoodfacts.org/cgi/search.pl?"
OFF_PRODUCT = "https://world.openfoodfacts.org/product/"
OFF_PHOTO = re.compile(r"https://images\.openfoodfacts\.(org|net)/images/products/[\w/.-]+\.jpg")
OFF_AGENT = {"User-Agent": "SariSariInventory/1.0"}
OFF_PER_MINUTE = 9
SIZE = re.compile(r"(\d+(?:\.\d+)?)\s*(ml|l|liters?|litres?|kg|g|grams?|oz|pcs?)\b")
COMMON_WORDS = {"and", "the", "with", "for", "of", "in"}  # Sharing one doesn't make two products similar.
# Only these files are served, so the database itself can't be downloaded.
PAGES = {
    "/": ("index.html", "text/html"),
    "/index.html": ("index.html", "text/html"),
    "/style.css": ("style.css", "text/css"),
    "/app.js": ("app.js", "text/javascript"),
}
# add_name_keys adds the name_key column to items, in new databases too.
SCHEMA = """
CREATE TABLE IF NOT EXISTS items (
    id          TEXT PRIMARY KEY,
    name        TEXT NOT NULL CHECK (name <> ''),
    category    TEXT NOT NULL DEFAULT '',
    stock       REAL NOT NULL DEFAULT 0 CHECK (stock >= 0),
    cost        REAL NOT NULL DEFAULT 0 CHECK (cost >= 0),
    markup_type TEXT NOT NULL CHECK (markup_type IN ('pct', 'php')),
    markup      REAL NOT NULL DEFAULT 0,
    created     INTEGER NOT NULL DEFAULT 0,  -- milliseconds since 1970
    image_file   TEXT,  -- a file name in the images folder
    image_source TEXT   -- the web page the image came from, if any
);
-- The name, price and cost are copied, so later item changes don't alter past sales.
CREATE TABLE IF NOT EXISTS sales (
    id      TEXT PRIMARY KEY,
    item_id TEXT NOT NULL,
    name    TEXT NOT NULL,
    qty     INTEGER NOT NULL CHECK (qty > 0),
    price   REAL NOT NULL CHECK (price >= 0),
    cost    REAL NOT NULL CHECK (cost >= 0),
    sold    INTEGER NOT NULL  -- milliseconds since 1970
);
"""
# Leaves the image alone. Only save_image and merge change it.
UPSERT = """
INSERT INTO items (id, name, category, stock, cost, markup_type, markup, created)
VALUES (:id, :name, :cat, :qty, :cost, :mode, :mk, :created)
ON CONFLICT (id) DO UPDATE SET
    name = excluded.name, category = excluded.category, stock = excluded.stock,
    cost = excluded.cost, markup_type = excluded.markup_type,
    markup = excluded.markup, created = excluded.created
"""
SELECT = """
SELECT id, name, category AS cat, stock AS qty, cost,
       markup_type AS mode, markup AS mk, created, image_file AS img, image_source AS src
FROM items ORDER BY created, rowid
"""
# Does nothing if this sale was already saved, so the page can safely send it again.
ADD_SALE = """
INSERT INTO sales (id, item_id, name, qty, price, cost, sold)
VALUES (:id, :item, :name, :qty, :price, :cost, :sold)
ON CONFLICT (id) DO NOTHING
"""
SELECT_SALES = """
SELECT id, item_id AS item, name, qty, price, cost, sold
FROM sales WHERE sold >= ? AND sold < ? ORDER BY sold, rowid
"""


def backup(db_path, prefix="inventory"):
    """Copy the database into the backups folder beside it, and keep only the newest copies with this prefix."""
    folder = Path(db_path).parent / "backups"
    folder.mkdir(exist_ok=True)
    copy = folder / time.strftime(f"{prefix}-%Y-%m-%d-%H%M%S.db")
    try:
        # SQLite's own copy is complete even if something is being saved at the same time.
        with closing(sqlite3.connect(db_path)) as source, closing(sqlite3.connect(copy)) as target:
            source.backup(target)
    except BaseException:
        copy.unlink(missing_ok=True)
        raise
    # The names sort by date. Other files in the folder are left alone.
    for old in sorted(folder.glob(f"{prefix}-????-??-??-??????.db"))[:-KEEP_BACKUPS]:
        with suppress(OSError):
            old.unlink()
    return copy


def add_image_columns(db_path):
    """Add the image columns to a database made by 1.0.8 or older, after copying it."""
    with closing(sqlite3.connect(db_path, timeout=10)) as db, db:
        db.execute("BEGIN IMMEDIATE")
        columns = {column[1] for column in db.execute("PRAGMA table_info(items)")}
        missing = [name for name in ("image_file", "image_source") if name not in columns]
        if missing:
            backup(db_path, "before-images")
        for name in missing:
            db.execute(f"ALTER TABLE items ADD COLUMN {name} TEXT")


def image_type(data):
    """The file ending for this image, or ValueError if it isn't a JPEG or WebP."""
    if data.startswith(b"\xff\xd8\xff"):
        return "jpg"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "webp"
    raise ValueError("That file is not a picture the app can use.")


class WebError(Exception):
    """Open Food Facts could not be used. The status is 502 when offline and 503 when it is busy."""

    def __init__(self, status, text):
        super().__init__(text)
        self.status = status


def download(url, limit):
    """Read a file from Open Food Facts, or raise WebError with a message to show."""
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers=OFF_AGENT), timeout=30) as r:
            data = r.read(limit + 1)
    except (urllib.error.HTTPError, TimeoutError):
        raise WebError(503, "Open Food Facts is busy right now. Try again in a minute.") from None
    except (OSError, http.client.HTTPException) as e:
        if isinstance(getattr(e, "reason", None), TimeoutError):
            raise WebError(503, "Open Food Facts is not answering. Try again in a minute.") from None
        raise WebError(502, "Open Food Facts could not be reached. Check your internet connection.") from None
    if len(data) > limit:
        raise WebError(503, "Open Food Facts sent something the app can't use.")
    return data


def words_and_sizes(text):
    """The words of a product name, and its sizes in one unit, so 1L and 1000 ml are the same."""
    text = "".join(c for c in unicodedata.normalize("NFKD", text.lower()) if not unicodedata.combining(c))
    text = re.sub(r"\b(\d+)[ -]?in[ -]?(\d+)\b", r"\1in\2", text)  # 3-in-1 and 3 in 1 are 3in1.
    sizes = set()
    for amount, unit in SIZE.findall(text):
        amount = float(amount) * (1000 if unit == "kg" or unit[0] == "l" else 1)
        sizes.add((round(amount, 2), {"k": "g", "l": "ml", "m": "ml"}.get(unit[0], unit[0])))
    return set(re.findall(r"[a-z0-9]+", SIZE.sub(" ", text).replace("'", ""))), sizes


def singular(word):
    return word[:-1] if len(word) > 3 and word[-1] == "s" else word


def is_clear(name, product, brands, quantity):
    """Whether this can only be the same product: the same words apart from the brand, and the same size."""
    words, sizes = words_and_sizes(name)
    title, title_sizes = words_and_sizes(product)
    brand = words_and_sizes(brands)[0]
    return bool(title) and words <= title | brand and title <= words | brand and sizes <= (
        title_sizes | words_and_sizes(quantity)[1])


def search_names(name):
    """What to search for: the name as typed, then without sizes and notes in brackets."""
    full = " ".join(re.sub(r"[^\w.'&-]+", " ", name).split())
    short = " ".join(re.sub(r"[^\w'&-]+", " ", SIZE.sub(" ", re.sub(r"\(.*?\)", " ", name.lower()))).split())
    return full, short or full


def search_copy(path, name, limit=5, typing=False):
    """Search the local copy of Open Food Facts. Returns up to this many products with a photo, best first.

    typing means the last word may be unfinished. Returns None if there is no copy, or it can't be read.
    tools/build_off_index.py makes it.
    """
    last = set()
    if typing:
        # A single letter or an unfinished size, such as "29" or "290m", would only hide good matches.
        end = re.search(r"\s+(\d+(\.\d*)?\s*[a-z]{0,2}|\w)$", name.strip().lower())
        if end and not SIZE.search(end[0]):
            name = name.strip()[:end.start()]
        last = words_and_sizes(name.split()[-1])[0]
    words, sizes = words_and_sizes(name)
    # Without a last "s", "Lays" finds "Lay's" and "sardines" finds "sardine".
    stems = {word: singular(word) for word in words}
    # Short words must match whole, or "me" would find "meat".
    starts = {stem for word, stem in stems.items() if len(stem) > 2 or word in last}
    terms = " OR ".join(f'"{stem}"' + ("*" if stem in starts else "") for stem in stems.values())
    try:
        with closing(sqlite3.connect(Path(path).resolve().as_uri() + "?mode=ro", uri=True, timeout=5)) as db:
            db.row_factory = sqlite3.Row
            rows = db.execute(
                "SELECT p.* FROM products_fts JOIN products p ON p.id = products_fts.rowid"
                " WHERE products_fts MATCH ? AND p.image_url <> '' ORDER BY rank", (terms or '""',)).fetchall()
    except sqlite3.Error:
        return None
    scores = []
    for row in rows:
        title, title_sizes = words_and_sizes(row["product_name"])
        about = title | words_and_sizes(row["brands"])[0]
        has = title_sizes | words_and_sizes(row["quantity"])[1]
        matched = sum(
            word in about or stem in starts and any(other.startswith(stem) for other in about)
            for word, stem in stems.items())
        # Tropicana is also by Pepsi, so the brand alone counts for less than the name.
        in_title = not title.isdisjoint({*stems, *stems.values()})
        if matched * 2 <= len(words):
            continue
        # Many products have no size, so one without is better than one with a different size.
        fits = 1 if not sizes or not has else 2 if sizes <= has else 0
        clear = is_clear(name, row["product_name"], row["brands"], row["quantity"])
        scores.append(((clear, matched, in_title, fits, -len(title - words)), row))
    scores.sort(key=lambda score: score[0], reverse=True)
    return [row for _, row in scores[:limit]]


def fill_name(product, brands, quantity):
    """The name to fill in for an Open Food Facts product: the brand, name and size, such as Century Tuna 180g."""
    words, sizes = words_and_sizes(product)
    brand = brands.split(",")[0].strip()
    brand_words = words_and_sizes(brand)[0]
    if words.isdisjoint(brand_words) and any(len(word) > 1 for word in brand_words):
        product = f"{brand} {product}"
    size = ""
    # A pack such as 12 x 15 ml, or a number like 1,5 L, has no size that is sure to be right.
    if not sizes and not re.search(r"\d,\d|x\s*\d|\dx\b", quantity.lower()):
        found = SIZE.findall(quantity.lower())
        # The metric size, if there is also one in ounces or pieces.
        found.sort(key=lambda part: part[1][0] in "op")
        if found:
            amount, unit = found[0]
            size = " " + amount + ("L" if unit[0] == "l" else "pcs" if unit[0] == "p" else "g" if unit[0] == "g" else unit)
    product, room = " ".join(product.split()), MAX_NAME - len(size)
    if len(product) > room:
        product = product[:room + 1].rpartition(" ")[0] or product[:room]
    return product + size


def name_key(name):
    """The name in lowercase with extra spaces removed. Two items can't have the same one."""
    return " ".join(name.lower().split())


def likeness(a, b):
    """How alike two names are, from 0 to 1. Capitals, spaces and the order of words don't count."""
    a, b = name_key(a).split(), name_key(b).split()
    short, long = sorted(("".join(a), "".join(b)), key=len)
    # One name is the other with something added, such as a size.
    if set(a) <= set(b) or set(b) <= set(a) or (len(short) >= 4 and short in long):
        return 1
    return max(
        difflib.SequenceMatcher(None, " ".join(x), " ".join(y)).ratio()
        for x, y in ((a, b), (sorted(a), sorted(b)))
    )


@functools.lru_cache(maxsize=50000)
def word_match(typed, word):
    """How well a typed word fits a word of a product name, from 0 to 3. It may be unfinished or misspelled."""
    if typed == word:
        return 3
    if word.startswith(typed):
        return 2
    if len(typed) >= 3 and typed in word:
        return 1
    # A wrong digit means another product or size, not a typing mistake.
    if len(typed) < 4 or re.search(r"\d", typed + word):
        return 0
    return int(any(
        difflib.SequenceMatcher(None, typed, other).ratio() >= SIMILAR for other in {word, word[:len(typed)]}))


def suggest_items(name, items):
    """Suggestions from the store's own items, for the name of a new one being typed.

    Returns the ids of up to 5 items that may be the same product, best first, the most likely category,
    and the ids of items of the same size with a similar name, to compare prices with.
    """
    key, (words, sizes) = name_key(name), words_and_sizes(name)
    joined, plain = "".join(key.split()), {singular(word) for word in words} - COMMON_WORDS
    same, categories, priced = [], collections.defaultdict(collections.Counter), []
    for item in items:
        item_key, (item_words, item_sizes) = name_key(item["name"]), words_and_sizes(item["name"])
        if not sizes or not item_sizes or sizes & item_sizes:
            parts = item_words | set(re.findall(r"[^\W_]+", item_key))
            fits = [max((word_match(word, part) for part in parts), default=0) for word in words]
            score = 0
            if all(fits) and (words or sizes):
                score = 1 + sum(fits) / max(len(fits), 1)
            elif item_words and item_words <= words or len(joined) > 3 and joined in item_key.replace(" ", ""):
                score = 1
            if score:
                same.append((item_key != key, -score, len(item_words), item_key, item["id"]))
        item_plain = {singular(word) for word in item_words} - COMMON_WORDS
        shared = len(plain & item_plain)
        if shared and item["category"]:
            categories[shared][item["category"]] += 1
        if shared and sizes == item_sizes and shared * 2 >= min(len(plain), len(item_plain)):
            priced.append(item["id"])
    # Only the items that share the most words count.
    category = categories[max(categories)].most_common(1)[0][0] if categories else ""
    return [entry[-1] for entry in sorted(same)[:5]], category, priced


def add_name_keys(db_path):
    """Give every item a name_key and make it unique, after copying the database.

    Waits until no two items share a name. Runs at every start, because versions up to
    1.0.4 don't fill in name_key and may have used the database since.
    """
    with closing(sqlite3.connect(db_path, timeout=10)) as db, db:
        db.execute("BEGIN IMMEDIATE")
        has_column = has_name_key(db)
        has_index = db.execute("SELECT 1 FROM sqlite_master WHERE name = 'items_name_key'").fetchone()
        keys = {item_id: name_key(name) for item_id, name in db.execute("SELECT id, name FROM items")}
        if len(set(keys.values())) < len(keys):
            # Without the rule, items with the same name can still be edited until they are merged.
            db.execute("DROP INDEX IF EXISTS items_name_key")
            return
        if has_column and has_index and keys == dict(db.execute("SELECT id, name_key FROM items")):
            return
        if keys:
            backup(db_path, "before-name-key")
        if not has_column:
            db.execute("ALTER TABLE items ADD COLUMN name_key TEXT")
        db.execute("UPDATE items SET name_key = NULL")
        db.executemany("UPDATE items SET name_key = ? WHERE id = ?", [(key, i) for i, key in keys.items()])
        db.execute("CREATE UNIQUE INDEX IF NOT EXISTS items_name_key ON items (name_key)")


def try_name_keys(db_path):
    """If this fails, everything still works without the rule. The next start tries again."""
    try:
        add_name_keys(db_path)
    except (OSError, sqlite3.Error) as e:
        print("Product names could not be made unique:", e, file=sys.stderr)


def has_name_key(db):
    return any(column[1] == "name_key" for column in db.execute("PRAGMA table_info(items)"))


class NameTaken(Exception):
    """Another item already has this name."""

    def __init__(self, item_id, other_id, other_name):
        super().__init__(f"{other_name} is already in the inventory.")
        self.item_id, self.other_id = item_id, other_id


def clean(item):
    """Return a checked copy of an item sent by the page, or raise ValueError."""
    if not isinstance(item, dict):
        raise ValueError("Each item must be an object.")
    out = {}
    for key in ("id", "name", "cat", "mode"):
        value = item.get(key, "")
        if not isinstance(value, str):
            raise ValueError(f"'{key}' must be text.")
        out[key] = value.strip()
    for key in ("qty", "cost", "mk", "created"):
        value = item.get(key, 0)
        if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
            raise ValueError(f"'{key}' must be a number.")
        out[key] = value
    out["created"] = int(out["created"])
    if not out["id"] or not out["name"]:
        raise ValueError("Each item needs an id and a name.")
    if out["mode"] not in ("pct", "php"):
        raise ValueError("Markup type must be 'pct' or 'php'.")
    if out["qty"] < 0 or out["cost"] < 0:
        raise ValueError("Stock and original price can't be negative.")
    return out


def clean_sale(sale):
    """Return a checked copy of a sale sent by the page, or raise ValueError."""
    if not isinstance(sale, dict):
        raise ValueError("The sale must be an object.")
    out = {}
    for key in ("id", "item", "name"):
        value = sale.get(key)
        if not isinstance(value, str) or not value.strip():
            raise ValueError(f"'{key}' must be text.")
        out[key] = value.strip()
    for key in ("qty", "price", "cost"):
        value = sale.get(key)
        if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
            raise ValueError(f"'{key}' must be a number.")
        out[key] = value
    if out["qty"] < 1 or out["qty"] != int(out["qty"]):
        raise ValueError("Enter a whole number, 1 or more.")
    if out["price"] < 0 or out["cost"] < 0:
        raise ValueError("The price can't be negative.")
    out["qty"] = int(out["qty"])
    return out


class Handler(BaseHTTPRequestHandler):
    def connect(self):
        db = sqlite3.connect(self.server.db_path, timeout=10)
        db.row_factory = sqlite3.Row
        return closing(db)

    def reply(self, status, body, kind="application/json; charset=utf-8", cache="no-store"):
        if not isinstance(body, bytes):
            body = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", cache)
        self.end_headers()
        self.wfile.write(body)

    def handle_request(self, action):
        # Refuse requests that other websites try to send through the browser.
        port = self.server.server_port
        if self.headers.get("Host") not in (f"127.0.0.1:{port}", f"localhost:{port}"):
            return self.reply(403, {"error": "Forbidden"})
        try:
            action()
        except NameTaken as e:
            self.reply(409, {"error": str(e), "item": e.item_id, "other": e.other_id})
        except WebError as e:
            self.reply(e.status, {"error": str(e)})
        except ValueError as e:
            self.reply(400, {"error": str(e)})
        except (sqlite3.Error, OverflowError) as e:
            print("Database error:", e, file=sys.stderr)
            self.reply(500, {"error": "The database could not be used."})

    def do_GET(self):
        self.handle_request(self.get)

    def do_POST(self):
        self.handle_request(self.post)

    def do_DELETE(self):
        self.handle_request(self.delete)

    def get(self):
        url = urlsplit(self.path)
        path = url.path
        if path == "/api/version":
            return self.reply(200, {"version": APP_VERSION})
        if path == "/api/off-products":
            return self.reply(200, self.server.off_updater.status())
        if path == "/api/items":
            with self.connect() as db:
                return self.reply(200, [dict(row) for row in db.execute(SELECT)])
        if path == "/api/similar":
            name = parse_qs(url.query).get("name", [""])[0]
            if not name.strip():
                raise ValueError("Send a name.")
            with self.connect() as db:
                scores = [(likeness(name, row["name"]), row["id"]) for row in db.execute("SELECT id, name FROM items")]
            scores.sort(key=lambda score: -score[0])
            return self.reply(200, [item_id for score, item_id in scores if score >= SIMILAR][:5])
        if path == "/api/suggest":
            return self.suggest(parse_qs(url.query).get("name", [""])[0])
        if path == "/api/sales":
            query = parse_qs(url.query)
            try:
                period = int(query["from"][0]), int(query["to"][0])
            except (KeyError, ValueError):
                raise ValueError("Send 'from' and 'to' times in milliseconds.") from None
            with self.connect() as db:
                return self.reply(200, [dict(row) for row in db.execute(SELECT_SALES, period)])
        if path == "/api/photo":
            address = parse_qs(url.query).get("url", [""])[0]
            if not OFF_PHOTO.fullmatch(address):
                raise ValueError("Only Open Food Facts photos can be shown.")
            data = download(address, MAX_IMAGE)
            return self.reply(200, data, IMAGE_KINDS[image_type(data)], "private, max-age=86400")
        if path.startswith("/images/"):
            return self.send_image(path[len("/images/"):])
        if path in PAGES:
            name, kind = PAGES[path]
            return self.reply(200, (HERE / name).read_bytes(), kind + "; charset=utf-8")
        self.reply(404, {"error": "Not found"})

    def post(self):
        action = {
            "/api/items": self.save, "/api/sales": self.sell, "/api/merge": self.merge, "/api/image": self.save_image,
            "/api/find-image": self.find_image, "/api/off-products": self.update_copy,
        }.get(self.path)
        if not action:
            return self.reply(404, {"error": "Not found"})
        # Browsers won't let another website send this type without permission.
        if self.headers.get_content_type() != "application/json":
            return self.reply(415, {"error": "Send JSON."})
        length = int(self.headers.get("Content-Length", 0))
        if not 0 < length <= MAX_BODY:
            return self.reply(413, {"error": "Too much or no data."})
        action(json.loads(self.rfile.read(length)))

    def update_copy(self, _):
        """Look for a newer local copy of Open Food Facts, unless that is already going on."""
        self.server.off_updater.start()
        self.reply(200, self.server.off_updater.status())

    def save(self, items):
        """Add or update a list of items. Either all are saved or none."""
        if not isinstance(items, list):
            raise ValueError("Send a list of items.")
        items = [clean(item) for item in items]
        with self.connect() as db, db:
            keyed = has_name_key(db)
            if keyed:
                # Cleared first, so items in the list can swap names.
                db.executemany("UPDATE items SET name_key = NULL WHERE id = :id", items)
            db.executemany(UPSERT, items)
            for item in items if keyed else ():
                key = name_key(item["name"])
                try:
                    db.execute("UPDATE items SET name_key = ? WHERE id = ?", (key, item["id"]))
                except sqlite3.IntegrityError:
                    other = db.execute("SELECT id, name FROM items WHERE name_key = ?", (key,)).fetchone()
                    raise NameTaken(item["id"], other["id"], other["name"]) from None
        self.reply(200, {"saved": len(items)})

    def send_image(self, name):
        # Only names made by save_image are allowed, so no other file can be reached.
        if IMAGE_NAME.fullmatch(name):
            with suppress(OSError):
                data = (self.server.images / name).read_bytes()
                # A new image always gets a new name, so the browser can keep this one.
                return self.reply(200, data, IMAGE_KINDS[name.rsplit(".")[-1]], "private, max-age=31536000, immutable")
        self.reply(404, {"error": "Not found"})

    def drop_image(self, name):
        """Delete an image file that no item uses anymore. If it can't be deleted, it only takes up space."""
        if name and IMAGE_NAME.fullmatch(name):
            with suppress(OSError):
                (self.server.images / name).unlink()

    def save_image(self, image):
        """Save {id, data, source} as the item's image, replacing any earlier one. The data is base64."""
        if not isinstance(image, dict) or not all(isinstance(image.get(key), str) for key in ("id", "data")):
            raise ValueError("Send an item id and an image.")
        source = image.get("source") or None
        if source and not (isinstance(source, str) and source.startswith(OFF_PRODUCT)):
            raise ValueError("The image source must be an Open Food Facts product.")
        data = base64.b64decode(image["data"], validate=True)
        if len(data) > MAX_IMAGE:
            raise ValueError("That picture is too big.")
        name = f"{uuid.uuid4().hex}.{image_type(data)}"
        try:
            self.server.images.mkdir(exist_ok=True)
            (self.server.images / name).write_bytes(data)
        except OSError:
            self.drop_image(name)
            return self.reply(500, {"error": "The picture could not be saved on this computer."})
        try:
            with self.connect() as db, db:
                db.execute("BEGIN IMMEDIATE")
                old = db.execute("SELECT image_file FROM items WHERE id = ?", (image["id"],)).fetchone()
                if not old:
                    raise ValueError("This product is no longer in the inventory.")
                db.execute(
                    "UPDATE items SET image_file = ?, image_source = ? WHERE id = ?", (name, source, image["id"])
                )
        except BaseException:
            self.drop_image(name)
            raise
        self.drop_image(old["image_file"])
        self.reply(200, {"img": name, "src": source})

    @staticmethod
    def photos(name, products):
        """What the page needs to show these Open Food Facts products as photos to choose from."""
        photos = []
        for p in map(dict, products):
            text = {key: str(p.get(key) or "") for key in ("code", "product_name", "brands", "quantity")}
            photo, small = (str(p.get(key) or "") for key in ("image_url", "image_small_url"))
            if not text["code"].isdigit() or not OFF_PHOTO.fullmatch(photo):
                continue
            photos.append({
                "url": photo,
                "small": small if OFF_PHOTO.fullmatch(small) else photo,
                "source": OFF_PRODUCT + text["code"],
                "name": text["product_name"] or text["brands"] or "No name",
                "about": " · ".join(filter(None, (text["brands"], text["quantity"]))),
                "clear": is_clear(name, text["product_name"], text["brands"], text["quantity"]),
            })
        return photos

    def suggest(self, name):
        """Suggestions while the name of a new product is typed. Never searches online."""
        if not name.strip() or len(name) > 200:
            raise ValueError("Type a product name to search for.")
        with self.connect() as db:
            items, category, priced = suggest_items(name, db.execute("SELECT id, name, category FROM items"))
        off = {}  # By the name to fill in, because Open Food Facts often lists a product more than once.
        for row in search_copy(self.server.off_products, name, 25, typing=True) or ():
            fill = fill_name(row["product_name"], row["brands"], row["quantity"])
            for photo in self.photos(name, [row]) if row["product_name"].strip() else ():
                off.setdefault(name_key(fill), {**photo, "fill": fill})
        self.reply(200, {"items": items, "off": list(off.values())[:5], "cat": category, "priced": priced})

    def find_image(self, query):
        """Find up to 5 photos for {name}, in the local copy of Open Food Facts or, without one, online.

        Online, products sold in the Philippines come first.
        """
        name = query.get("name") if isinstance(query, dict) else None
        if not isinstance(name, str) or not name.strip() or len(name) > 200:
            raise ValueError("Type a product name to search for.")
        products = search_copy(self.server.off_products, name)
        if products is not None:
            return self.reply(200, {"photos": self.photos(name, products), "searches": 0})
        full, short = search_names(name)
        photos, searches = [], 0
        # Each search is only tried if the ones before found no photo.
        for terms, local in dict.fromkeys([(full, True), (short, True), (short, False)]):
            products, tries = self.server.search_off(terms, local)
            searches += tries
            photos = self.photos(name, ({**p, "image_url": p.get("image_front_url")} for p in products))
            if photos:
                break
        self.reply(200, {"photos": photos[:5], "searches": searches})

    def sell(self, sales):
        """Record a list of sales and take them out of stock. Either all of it happens or none."""
        if not isinstance(sales, list) or not sales:
            raise ValueError("Send a list of sales.")
        now = int(time.time() * 1000)
        sales = [{**clean_sale(sale), "sold": now} for sale in sales]
        stock = {}
        with self.connect() as db, db:
            for sale in sales:
                added = db.execute(ADD_SALE, sale).rowcount
                row = db.execute("SELECT stock FROM items WHERE id = :item", sale).fetchone()
                if added:
                    # Raising undoes everything added so far.
                    if not row:
                        raise ValueError(f"{sale['name']} is no longer in the inventory.")
                    if row["stock"] < sale["qty"]:
                        raise ValueError(f"{sale['name']} has only {row['stock']:g} left in stock.")
                    db.execute("UPDATE items SET stock = stock - :qty WHERE id = :item", sale)
                if row:
                    stock[sale["item"]] = row["stock"] - (sale["qty"] if added else 0)
        self.reply(200, {"stock": stock})

    def merge(self, pair):
        """Add one item's stock and sales to another, then delete it. Either all of it happens or none."""
        ids = [pair.get(key) for key in ("keep", "remove")] if isinstance(pair, dict) else []
        if len(ids) != 2 or not all(isinstance(i, str) and i for i in ids) or ids[0] == ids[1]:
            raise ValueError("Choose two different products.")
        keep, remove = ids
        with self.connect() as db, db:
            db.execute("BEGIN IMMEDIATE")
            stock = dict(db.execute("SELECT id, stock FROM items WHERE id IN (?, ?)", ids).fetchall())
            if len(stock) != 2:
                raise ValueError("One of these products is no longer in the inventory. Close and reopen the app.")
            # Nothing has changed yet, and no one else can save until this is finished.
            try:
                backup(self.server.db_path, "before-merge")
            except (OSError, sqlite3.Error):
                raise ValueError("The inventory could not be backed up, so nothing was changed.") from None
            db.execute("UPDATE items SET stock = ? WHERE id = ?", (stock[keep] + stock[remove], keep))
            db.execute("UPDATE sales SET item_id = ? WHERE item_id = ?", (keep, remove))
            # The kept item gets the other one's image if it has none.
            images = {row["id"]: row for row in db.execute(
                "SELECT id, image_file, image_source FROM items WHERE id IN (?, ?)", ids)}
            unused = images[remove]["image_file"]
            if unused and not images[keep]["image_file"]:
                db.execute("UPDATE items SET image_file = ?, image_source = ? WHERE id = ?",
                           (unused, images[remove]["image_source"], keep))
                unused = None
            db.execute("DELETE FROM items WHERE id = ?", (remove,))
        self.drop_image(unused)
        try_name_keys(self.server.db_path)  # This may have been the last duplicate.
        self.reply(200, {"stock": stock[keep] + stock[remove]})

    def undo_sale(self, sale_id):
        """Remove a sale and put its stock back. Repeating this changes nothing."""
        with self.connect() as db, db:
            db.execute("BEGIN IMMEDIATE")
            sale = db.execute("SELECT item_id, qty FROM sales WHERE id = ?", (sale_id,)).fetchone()
            if sale:
                db.execute("DELETE FROM sales WHERE id = ?", (sale_id,))
                db.execute("UPDATE items SET stock = stock + ? WHERE id = ?", (sale["qty"], sale["item_id"]))
        self.reply(200, {"undone": bool(sale)})

    def delete(self):
        if self.path.startswith("/api/sales/"):
            return self.undo_sale(unquote(self.path[len("/api/sales/"):]))
        prefix = "/api/items/"
        if not self.path.startswith(prefix):
            return self.reply(404, {"error": "Not found"})
        item_id = unquote(self.path[len(prefix):])
        with self.connect() as db, db:
            db.execute("BEGIN IMMEDIATE")
            row = db.execute("SELECT image_file FROM items WHERE id = ?", (item_id,)).fetchone()
            db.execute("DELETE FROM items WHERE id = ?", (item_id,))
        if row:
            self.drop_image(row["image_file"])
        self.reply(200, {"deleted": True})

    def log_message(self, *args):
        pass


class Server(ThreadingHTTPServer):
    # On Windows, reuse would let two copies run on the same port.
    allow_reuse_address = False
    daemon_threads = True

    def __init__(self, port, db_path):
        super().__init__(("127.0.0.1", port), Handler)
        self.db_path = str(db_path)
        folder = Path(db_path).resolve().parent
        folder.mkdir(parents=True, exist_ok=True)
        self.images = folder / "images"
        self.off_products = folder / "off_products.db"  # The local copy of Open Food Facts, if there is one.
        self.off_updater = Updater(self.off_products)
        self.searches = collections.deque(maxlen=OFF_PER_MINUTE)  # When the last searches were sent.
        self.search_lock = threading.Lock()
        with closing(sqlite3.connect(self.db_path)) as db, db:
            db.executescript(SCHEMA)
        add_image_columns(self.db_path)
        try_name_keys(self.db_path)


    def handle_error(self, request, client_address):
        # The page stops loading small photos when the suggestions change. That is not an error.
        if not isinstance(sys.exc_info()[1], ConnectionError):
            super().handle_error(request, client_address)

    def wait_for_turn(self):
        """Wait until another search stays within the limit, whichever window or button asks for it."""
        with self.search_lock:
            now = time.monotonic()
            full = len(self.searches) == self.searches.maxlen
            turn = max(now, self.searches[0] + 61) if full else now
            self.searches.append(turn)
        time.sleep(turn - now)

    def search_off(self, terms, local):
        """Search Open Food Facts. Returns the products and how many searches it took."""
        query = {
            "search_terms": terms, "search_simple": 1, "action": "process", "json": 1, "page_size": 5,
            "fields": "code,product_name,brands,quantity,image_front_url",
        }
        if local:
            query |= {"tagtype_0": "countries", "tag_contains_0": "contains", "tag_0": "philippines"}
        for tries in (1, 2):
            self.wait_for_turn()
            try:
                found = json.loads(download(OFF_SEARCH + urlencode(query), MAX_BODY))
                return [p for p in found["products"] if isinstance(p, dict)], tries
            except (WebError, ValueError, KeyError, TypeError) as e:
                # It often refuses one search and answers the next.
                if isinstance(e, WebError) and e.status != 503:
                    raise
                if tries == 2:
                    raise WebError(503, "Open Food Facts is busy right now. Try again in a minute.") from None
            time.sleep(3)


def already_running(url):
    try:
        with urllib.request.urlopen(url + "api/items", timeout=3) as r:
            return isinstance(json.load(r), list)
    except (OSError, ValueError):
        return False


def main():
    parser = argparse.ArgumentParser(description="Sari-sari store inventory")
    parser.add_argument("--port", type=int, default=8917)
    parser.add_argument("--db", default=str(DATA / "inventory.db"))
    parser.add_argument("--no-browser", action="store_true")
    args = parser.parse_args()
    url = f"http://127.0.0.1:{args.port}/"

    try:
        server = Server(args.port, args.db)
    except OSError as e:
        if already_running(url):
            print(f"The inventory is already running at {url}")
            if not args.no_browser:
                webbrowser.open(url)
            return
        sys.exit(f"Could not start on port {args.port}: {e}\n"
                 "Another program may be using it.")


    print(f"Inventory is running at {url}")
    print(f"Database: {args.db}")
    print("Keep this window open while you use it. Close it to stop.", flush=True)
    if not args.no_browser:
        webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
