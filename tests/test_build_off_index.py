"""Run with: python -m unittest discover tests"""
import contextlib
import gzip
import http.server
import io
import re
import sqlite3
import sys
import tempfile
import threading
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "tools"))
import build_off_index as off

COLUMNS = ["code", "product_name", "quantity", "brands", "countries_tags", "image_url", "image_small_url"]
PH, US = "en:philippines", "en:united-states"


def export(*rows, columns=COLUMNS):
    return gzip.compress("".join("\t".join(r) + "\n" for r in [columns, *rows]).encode())


def product(code, name="Corned Beef", quantity="175 g", brands="Argentina", countries=PH):
    return [code, name, quantity, brands, countries, f"https://x/{code}.400.jpg", f"https://x/{code}.200.jpg"]


class Site(http.server.BaseHTTPRequestHandler):
    """A download site that breaks the first connection halfway, like a poor internet connection."""
    protocol_version = "HTTP/1.1"

    def do_GET(self):
        s = self.server
        start = int((re.match(r"bytes=(\d+)-", self.headers.get("Range", "")) or [0, 0])[1])
        s.starts.append(start)
        if start and s.replaced:
            self.send_response(412)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        body = s.data[start:]
        self.send_response(206 if start else 200)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("ETag", '"one"')
        self.send_header("Last-Modified", "Mon, 28 Dec 2026 10:06:11 GMT")
        self.end_headers()
        self.wfile.write(body if start else body[:len(body) // 2])
        self.close_connection = True

    def log_message(self, *args):
        pass


class BuildTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.db = Path(folder.name) / "new folder" / "off_products.db"
        wait = off.RETRY_WAIT
        off.RETRY_WAIT = 0
        self.addCleanup(setattr, off, "RETRY_WAIT", wait)

    def serve(self, data, replaced=False):
        site = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Site)
        site.data, site.replaced, site.starts = data, replaced, []
        threading.Thread(target=site.serve_forever, daemon=True).start()
        self.addCleanup(site.server_close)
        self.addCleanup(site.shutdown)
        return site, f"http://127.0.0.1:{site.server_port}/export.csv.gz"

    def build(self, data):
        site, url = self.serve(data)
        self.shown = io.StringIO()
        with contextlib.redirect_stdout(self.shown):
            return off.build(url, self.db)

    def rows(self, sql, *args):
        with contextlib.closing(sqlite3.connect(self.db)) as db:
            return db.execute(sql, args).fetchall()

    def test_keeps_only_products_sold_in_the_philippines(self):
        kept = self.build(export(product("1"), product("2", countries=US), product("3", countries=f"{US},{PH}")))
        self.assertEqual(kept, 2)
        self.assertEqual(self.rows("SELECT code FROM products ORDER BY code"), [("1",), ("3",)])

    def test_philippines_in_another_column_does_not_count(self):
        self.build(export(product("1"), product("2", name="made in en:philippines", countries=US)))
        self.assertEqual(self.rows("SELECT code FROM products"), [("1",)])

    def test_saves_the_six_fields(self):
        self.build(export(product("0001")))
        self.assertEqual(
            self.rows("SELECT code, product_name, brands, quantity, image_url, image_small_url FROM products"),
            [("0001", "Corned Beef", "Argentina", "175 g", "https://x/0001.400.jpg", "https://x/0001.200.jpg")])

    def test_quote_marks_do_not_swallow_the_next_products(self):
        self.build(export(product("1", name='"Big'), product("2")))
        self.assertEqual(self.rows("SELECT product_name FROM products"), [('"Big',), ("Corned Beef",)])

    def test_full_text_index_covers_name_brand_and_size(self):
        self.build(export(product("1"), product("2", name="Piña Juice", quantity="1 L", brands="Del Monte")))
        find = ("SELECT p.code FROM products_fts JOIN products p ON p.id = products_fts.rowid "
                "WHERE products_fts MATCH ?")
        for words, code in (("corned", "1"), ("argentina", "1"), ("175", "1"), ("pina monte", "2")):
            self.assertEqual(self.rows(find, words), [(code,)], words)

    def test_records_the_date_of_the_export(self):
        self.build(export(product("1")))
        self.assertEqual(self.rows("SELECT value FROM info WHERE key = 'updated'"), [("2026-12-28",)])

    def test_shows_progress(self):
        self.build(export(product("1")))
        self.assertIn("100%", self.shown.getvalue())

    def test_resumes_after_a_dropped_connection(self):
        data = export(*(product(str(n)) for n in range(500)))
        site, url = self.serve(data)
        with contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(off.build(url, self.db), 500)
        self.assertEqual(site.starts, [0, len(data) // 2])

    def check_old_copy_survives(self, data, **kw):
        self.build(export(product("1")))
        site, url = self.serve(data, **kw)
        with self.assertRaises(off.BuildError), contextlib.redirect_stdout(io.StringIO()):
            off.build(url, self.db)
        self.assertEqual(self.rows("SELECT code FROM products"), [("1",)])
        self.assertEqual([f.name for f in self.db.parent.iterdir()], ["off_products.db"])

    def test_old_copy_survives_when_the_export_changes_midway(self):
        self.check_old_copy_survives(export(product("2")), replaced=True)

    def test_old_copy_survives_a_damaged_export(self):
        self.check_old_copy_survives(export(product("2"))[:-20])

    def test_old_copy_survives_an_export_without_our_columns(self):
        self.check_old_copy_survives(export(["2"], columns=["code"]))

    def test_old_copy_survives_an_export_without_philippine_products(self):
        self.check_old_copy_survives(export(product("2", countries=US)))

    @unittest.skipUnless(sys.platform == "win32", "only Windows refuses to replace an open file")
    def test_finished_copy_is_kept_when_the_old_one_is_in_use(self):
        self.build(export(product("1")))
        with open(self.db, "rb"), self.assertRaises(off.BuildError) as refused:
            self.build(export(product("2")))
        finished = self.db.with_name("off_products.db.new")
        self.assertIn(str(finished), str(refused.exception))
        self.assertEqual(self.rows("SELECT code FROM products"), [("1",)])
        self.db = finished
        self.assertEqual(self.rows("SELECT code FROM products"), [("2",)])


if __name__ == "__main__":
    unittest.main()
