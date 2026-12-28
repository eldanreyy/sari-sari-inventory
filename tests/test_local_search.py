"""Run with: python -m unittest discover tests"""
import contextlib
import json
import sqlite3
import sys
import tempfile
import threading
import unittest
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT), str(ROOT / "tools")]
import build_off_index
import server

PHOTO = "https://images.openfoodfacts.org/images/products/{}/front_en.3.{}.jpg"


class LocalSearchTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.off = Path(folder.name) / "off_products.db"
        self.web = server.Server(0, Path(folder.name) / "test.db")
        self.live = []  # Searches sent to Open Food Facts. None are really sent.
        self.web.search_off = lambda terms, local: (self.live.append(terms) or [], 1)
        threading.Thread(target=self.web.serve_forever, daemon=True).start()
        self.addCleanup(self.web.server_close)
        self.addCleanup(self.web.shutdown)

    def stock(self, *products):
        """Make the local copy from (name, brands, quantity) and, for one without a photo, False."""
        with contextlib.closing(sqlite3.connect(self.off)) as db, db:
            db.executescript(build_off_index.SCHEMA)
            for code, (name, brands, quantity, *photo) in enumerate(products, 1):
                urls = ("", "") if photo else (PHOTO.format(code, 400), PHOTO.format(code, 200))
                db.execute("INSERT INTO products VALUES (NULL, ?, ?, ?, ?, ?, ?)",
                           (str(code), name, brands, quantity, *urls))
            db.execute("INSERT INTO products_fts(products_fts) VALUES ('rebuild')")

    def find(self, name):
        request = urllib.request.Request(
            f"http://127.0.0.1:{self.web.server_port}/api/find-image", json.dumps({"name": name}).encode(),
            {"Content-Type": "application/json"})
        with urllib.request.urlopen(request, timeout=10) as r:
            return json.load(r)

    def updated(self):
        with urllib.request.urlopen(f"http://127.0.0.1:{self.web.server_port}/api/off-products", timeout=10) as r:
            return json.load(r)["updated"]

    def names(self, name):
        return [p["name"] for p in self.find(name)["photos"]]

    def test_answers_from_the_local_copy_without_a_live_search(self):
        self.stock(("Corned Beef", "Argentina", "175 g"))
        self.assertEqual(self.find("Argentina Corned Beef 175g"), {"searches": 0, "photos": [{
            "url": PHOTO.format(1, 400), "small": PHOTO.format(1, 200),
            "source": "https://world.openfoodfacts.org/product/1",
            "name": "Corned Beef", "about": "Argentina · 175 g", "clear": True}]})
        self.assertEqual(self.live, [])

    def test_searches_live_without_a_local_copy(self):
        self.find("Corned Beef")
        self.assertTrue(self.live)
        self.assertFalse(self.off.exists())

    def test_searches_live_when_the_local_copy_is_damaged(self):
        self.off.write_bytes(b"not a database" * 100)
        self.find("Corned Beef")
        self.assertTrue(self.live)

    def test_no_match_does_not_search_live(self):
        self.stock(("Corned Beef", "Argentina", "175 g"))
        self.assertEqual(self.find("Shampoo"), {"searches": 0, "photos": []})
        self.assertEqual(self.live, [])

    def test_the_right_size_comes_first_and_a_different_size_last(self):
        self.stock(("Tuna", "Century", "95 g"), ("Tuna", "Century", ""), ("Tuna", "Century", "180 g"))
        self.assertEqual([p["about"] for p in self.find("Century Tuna 180g")["photos"]],
                         ["Century · 180 g", "Century", "Century · 95 g"])

    def test_the_closest_name_comes_first(self):
        self.stock(("Tuna Hot and Spicy", "Century", ""), ("Tuna", "Century", ""))
        self.assertEqual(self.names("Century Tuna"), ["Tuna", "Tuna Hot and Spicy"])

    def test_shows_at_most_five(self):
        self.stock(*[("Tuna", "Century", "")] * 7)
        self.assertEqual(len(self.names("Century Tuna")), 5)

    def test_leaves_out_products_without_a_photo(self):
        self.stock(("Tuna", "Century", "", False))
        self.assertEqual(self.names("Century Tuna"), [])

    def test_one_missing_word_is_allowed_but_half_the_name_is_not_enough(self):
        self.stock(("Pancit Canton", "Lucky Me", ""), ("Lucky Pie", "", ""))
        self.assertEqual(self.names("Lucky Me Pancit Canton Calamansi"), ["Pancit Canton"])

    def test_apostrophes_accents_and_plurals_do_not_matter(self):
        self.stock(("Lay's Classic", "", ""), ("Piña Juice", "", ""), ("Fried Sardine", "", ""))
        self.assertEqual(self.names("Lays classic"), ["Lay's Classic"])
        self.assertEqual(self.names("LAY'S CLASSIC"), ["Lay's Classic"])
        self.assertEqual(self.names("pina juice"), ["Piña Juice"])
        self.assertEqual(self.names("fried sardines"), ["Fried Sardine"])

    def test_a_match_in_the_name_beats_one_only_in_the_brand(self):
        self.stock(("Tropicana Twister", "Pepsi", "1 L"), ("Pepsi Black", "Pepsi", ""))
        self.assertEqual(self.names("Pepsi 1L"), ["Pepsi Black", "Tropicana Twister"])

    def test_a_whole_word_beats_part_of_a_longer_word(self):
        self.stock(("Classic Pepsico", "Tostitos", ""), ("Pepsi", "Pepsi", "330 ml"))
        self.assertEqual(self.names("Pepsi 1L"), ["Pepsi", "Classic Pepsico"])

    def test_3in1_can_be_written_any_way(self):
        self.stock(("Coffee 3-in-1", "Nescafe", ""), ("Coffee 3 in 1", "Nescafe", ""), ("Coffee 3in1", "Nescafe", ""))
        for name in ("Nescafe 3in1", "Nescafe 3 in 1", "Nescafe 3-IN-1"):
            self.assertEqual(len(self.names(name)), 3, name)

    def test_search_symbols_are_harmless(self):
        self.stock(("Tuna", "Century", ""))
        self.assertEqual(self.names('Century "Tuna" (NEAR* AND: -^'), [])
        self.assertEqual(self.names('"Century" (Tuna)*'), ["Tuna"])
        self.assertEqual(self.names("???"), [])

    def test_tells_the_date_of_the_local_copy(self):
        self.stock(("Tuna", "Century", ""))
        with contextlib.closing(sqlite3.connect(self.off)) as db, db:
            db.execute("INSERT INTO info VALUES ('updated', '2026-12-28')")
        self.assertEqual(self.updated(), "2026-12-28")

    def test_tells_that_there_is_no_usable_local_copy(self):
        self.assertEqual(self.updated(), None)
        self.off.write_bytes(b"not a database" * 100)
        self.assertEqual(self.updated(), None)


if __name__ == "__main__":
    unittest.main()
