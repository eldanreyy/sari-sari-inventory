"""Serves the inventory page and stores its items in a SQLite database.

desktop.py shows the page in its own window. To use a browser instead, run
start.bat, or: python server.py
Only this computer can connect to it.
"""
import argparse
import json
import math
import os
import sqlite3
import sys
import urllib.request
import webbrowser
from contextlib import closing
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote

HERE = Path(__file__).resolve().parent
# A fixed folder, so the window app and the browser version share one inventory.
DATA = Path(os.environ["LOCALAPPDATA"]) / "SariSariInventory" if "LOCALAPPDATA" in os.environ else HERE
MAX_BODY = 10 * 1024 * 1024
# Only these files are served, so the database itself can't be downloaded.
PAGES = {
    "/": ("index.html", "text/html"),
    "/index.html": ("index.html", "text/html"),
    "/style.css": ("style.css", "text/css"),
    "/app.js": ("app.js", "text/javascript"),
}
SCHEMA = """
CREATE TABLE IF NOT EXISTS items (
    id          TEXT PRIMARY KEY,
    name        TEXT NOT NULL CHECK (name <> ''),
    category    TEXT NOT NULL DEFAULT '',
    stock       REAL NOT NULL DEFAULT 0 CHECK (stock >= 0),
    cost        REAL NOT NULL DEFAULT 0 CHECK (cost >= 0),
    markup_type TEXT NOT NULL CHECK (markup_type IN ('pct', 'php')),
    markup      REAL NOT NULL DEFAULT 0,
    created     INTEGER NOT NULL DEFAULT 0  -- milliseconds since 1970
)
"""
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
       markup_type AS mode, markup AS mk, created
FROM items ORDER BY created, rowid
"""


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


class Handler(BaseHTTPRequestHandler):
    def connect(self):
        db = sqlite3.connect(self.server.db_path, timeout=10)
        db.row_factory = sqlite3.Row
        return closing(db)

    def reply(self, status, body, kind="application/json"):
        if not isinstance(body, bytes):
            body = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", kind + "; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def handle_request(self, action):
        # Refuse requests that other websites try to send through the browser.
        port = self.server.server_port
        if self.headers.get("Host") not in (f"127.0.0.1:{port}", f"localhost:{port}"):
            return self.reply(403, {"error": "Forbidden"})
        try:
            action()
        except ValueError as e:
            self.reply(400, {"error": str(e)})
        except (sqlite3.Error, OverflowError) as e:
            print("Database error:", e, file=sys.stderr)
            self.reply(500, {"error": "The database could not be used."})

    def do_GET(self):
        self.handle_request(self.get)

    def do_POST(self):
        self.handle_request(self.save)

    def do_DELETE(self):
        self.handle_request(self.delete)

    def get(self):
        path = self.path.split("?")[0]
        if path == "/api/items":
            with self.connect() as db:
                return self.reply(200, [dict(row) for row in db.execute(SELECT)])
        if path in PAGES:
            name, kind = PAGES[path]
            return self.reply(200, (HERE / name).read_bytes(), kind)
        self.reply(404, {"error": "Not found"})

    def save(self):
        """Add or update a list of items. Either all are saved or none."""
        if self.path != "/api/items":
            return self.reply(404, {"error": "Not found"})
        # Browsers won't let another website send this type without permission.
        if self.headers.get_content_type() != "application/json":
            return self.reply(415, {"error": "Send JSON."})
        length = int(self.headers.get("Content-Length", 0))
        if not 0 < length <= MAX_BODY:
            return self.reply(413, {"error": "Too much or no data."})
        items = json.loads(self.rfile.read(length))
        if not isinstance(items, list):
            raise ValueError("Send a list of items.")
        items = [clean(item) for item in items]
        with self.connect() as db, db:
            db.executemany(UPSERT, items)
        self.reply(200, {"saved": len(items)})

    def delete(self):
        prefix = "/api/items/"
        if not self.path.startswith(prefix):
            return self.reply(404, {"error": "Not found"})
        with self.connect() as db, db:
            db.execute("DELETE FROM items WHERE id = ?", (unquote(self.path[len(prefix):]),))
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
        Path(db_path).resolve().parent.mkdir(parents=True, exist_ok=True)
        with closing(sqlite3.connect(self.db_path)) as db, db:
            db.execute(SCHEMA)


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
