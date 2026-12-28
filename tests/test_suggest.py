"""Suggestions in the New product form. Run with: python -m unittest discover tests"""
import contextlib
import json
import sqlite3
import sys
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT), str(ROOT / "tools")]
import build_off_index
import server

PHOTO = "https://images.openfoodfacts.org/images/products/{}/front_en.3.{}.jpg"


class SuggestTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.off = Path(folder.name) / "off_products.db"
        self.web = server.Server(0, Path(folder.name) / "test.db")
        self.live = []  # Searches sent to Open Food Facts. There must never be any.
        self.web.search_off = lambda *search: (self.live.append(search) or [], 1)
        threading.Thread(target=self.web.serve_forever, daemon=True).start()
        self.addCleanup(self.web.server_close)
        self.addCleanup(self.web.shutdown)

    def own(self, *items):
        """Save items from a name and, if given, a category. The name is also the id."""
        rows = [{"id": name, "name": name, "cat": "".join(cat), "qty": 1, "cost": 1, "mk": 1, "mode": "pct"}
                for name, *cat in items]
        request = urllib.request.Request(f"http://127.0.0.1:{self.web.server_port}/api/items",
                                         json.dumps(rows).encode(), {"Content-Type": "application/json"})
        urllib.request.urlopen(request, timeout=10).close()

    def copy(self, *products):
        """Make the local copy of Open Food Facts from (name, brands, quantity)."""
        with contextlib.closing(sqlite3.connect(self.off)) as db, db:
            db.executescript(build_off_index.SCHEMA)
            db.executemany("INSERT INTO products VALUES (NULL, ?, ?, ?, ?, ?, ?)", [
                (str(code), *product, PHOTO.format(code, 400), PHOTO.format(code, 200))
                for code, product in enumerate(products, 1)])
            db.execute("INSERT INTO products_fts(products_fts) VALUES ('rebuild')")

    def suggest(self, name):
        url = f"http://127.0.0.1:{self.web.server_port}/api/suggest?name=" + urllib.parse.quote(name)
        with urllib.request.urlopen(url, timeout=10) as r:
            return json.load(r)

    def items(self, name):
        return self.suggest(name)["items"]

    def fills(self, name):
        return [p["fill"] for p in self.suggest(name)["off"]]

    # Already in your store
    def test_two_letters_find_the_start_of_any_word(self):
        self.own(["Coke 290ml"], ["Lucky Me Pancit Canton"])
        self.assertEqual(self.items("co"), ["Coke 290ml"])
        self.assertEqual(self.items("PAN"), ["Lucky Me Pancit Canton"])

    def test_capitals_extra_spaces_and_word_order_do_not_matter(self):
        self.own(["Lucky Me Pancit Canton"])
        self.assertEqual(self.items("  CANTON   lucky "), ["Lucky Me Pancit Canton"])

    def test_a_typing_mistake_still_finds_the_product(self):
        self.own(["Coke 290ml"], ["Bear Brand 33g"])
        self.assertEqual(self.items("Koke"), ["Coke 290ml"])
        self.assertEqual(self.items("bear brnad"), ["Bear Brand 33g"])

    def test_joined_words_find_the_product(self):
        self.own(["Coca Cola 1L"])
        self.assertEqual(self.items("cocacola"), ["Coca Cola 1L"])

    def test_a_different_size_is_not_already_in_the_store(self):
        self.own(["Coke 290ml"])
        self.assertEqual(self.items("Coke 1.5L"), [])
        self.assertEqual(self.items("coke 290 ML"), ["Coke 290ml"])

    def test_the_best_match_comes_first_and_at_most_five_are_shown(self):
        self.own(["Diet Coke"], ["Coke"], *[[f"Coke Flavor {n}"] for n in "abcdef"])
        found = self.items("coke")
        self.assertEqual((found[0], len(found)), ("Coke", 5))

    def test_unrelated_products_are_left_out(self):
        self.own(["Coke 290ml"])
        self.assertEqual(self.items("Shampoo"), [])

    # From Open Food Facts
    def test_gives_name_brand_size_and_photo(self):
        self.copy(("Corned Beef", "Argentina, CDO", "175 g"))
        self.assertEqual(self.suggest("corned")["off"], [{
            "url": PHOTO.format(1, 400), "small": PHOTO.format(1, 200),
            "source": "https://world.openfoodfacts.org/product/1", "name": "Corned Beef",
            "about": "Argentina, CDO · 175 g", "clear": False, "fill": "Argentina Corned Beef 175g"}])

    def test_products_are_found_while_the_last_word_or_size_is_unfinished(self):
        self.copy(("Coke", "Coca-Cola", "290 ml"))
        for name in ("co", "cok", "coke 2", "coke 290", "coke 290m", "coke 290ml"):
            self.assertEqual(self.fills(name), ["Coca-Cola Coke 290ml"], name)

    def test_the_brand_and_size_are_not_repeated(self):
        self.copy(("Lucky Me! Pancit Canton 80g", "Lucky Me!", "80 g"))
        self.assertEqual(self.fills("pancit"), ["Lucky Me! Pancit Canton 80g"])

    def test_only_a_clear_size_is_filled_in(self):
        for quantity, size in (("500mL", " 500ml"), ("1 Liter", " 1L"), ("100g.", " 100g"), ("4.6 oz (130 g)", " 130g"),
                               ("50 pcs", " 50pcs"), ("12 x 15 ml", ""), ("1L x2", ""), ("22h", ""), ("1,5 L", ""),
                               ("3", "")):
            self.assertEqual(server.fill_name("Milk", "", quantity), "Milk" + size, quantity)

    def test_the_name_fits_the_form_and_keeps_its_size(self):
        name = server.fill_name("Milk " * 30, "", "1 L")
        self.assertLessEqual(len(name), 80)
        self.assertTrue(name.endswith("Milk 1L"))

    def test_the_same_product_is_listed_once_and_at_most_five(self):
        self.copy(("Tuna", "Century", "180 g"), ("TUNA", "Century", "180g"),
                  *[(f"Tuna {n}", "Century", "") for n in "abcdef"])
        fills = [fill.lower() for fill in self.fills("tuna")]
        self.assertEqual((len(fills), len(set(fills))), (5, 5))

    # Category
    def test_the_category_comes_from_products_that_share_words(self):
        self.own(["Coke 290ml", "Drinks"], ["Lucky Me Pancit Canton", "Noodles"], ["Lucky Strike", "Cigarettes"])
        self.assertEqual(self.suggest("Coke 1.5L")["cat"], "Drinks")
        self.assertEqual(self.suggest("Lucky Me Beef")["cat"], "Noodles")

    def test_the_most_common_category_wins(self):
        self.own(["Mega Sardines", "Canned"], ["Ligo Sardines", "Canned"], ["Dried Sardines", "Fish"])
        self.assertEqual(self.suggest("Hakone Sardine")["cat"], "Canned")

    def test_no_category_without_a_similar_product(self):
        self.own(["Coke 290ml", "Drinks"], ["Pepsi 290ml"], ["Salt and Pepper", "Spices"])
        for name in ("Shampoo 290ml", "Pepsi", "Bread and Butter", "Cok"):
            self.assertEqual(self.suggest(name)["cat"], "", name)

    # Price hint
    def test_prices_come_from_similar_names_of_the_same_size(self):
        self.own(["Coke 290ml"], ["Coke Zero 290 ml"], ["Coke 1L"], ["Coke"], ["Royal 290ml"])
        self.assertEqual(set(self.suggest("Coke Light 290ml")["priced"]), {"Coke 290ml", "Coke Zero 290 ml"})
        self.assertEqual(self.suggest("Coke 1000ml")["priced"], ["Coke 1L"])
        self.assertEqual(self.suggest("Coke Light")["priced"], ["Coke"])

    def test_one_shared_word_of_many_is_not_similar_enough_for_a_price(self):
        self.own(["Lucky Me Pancit Canton"])
        self.assertEqual(self.suggest("Lucky Strike Red Cigarettes")["priced"], [])

    # Always local, quick and safe
    def test_works_without_or_with_a_damaged_copy_and_never_searches_online(self):
        self.own(["Coke 290ml", "Drinks"])
        expected = {"items": ["Coke 290ml"], "off": [], "cat": "Drinks", "priced": []}
        self.assertEqual(self.suggest("Coke"), expected)
        self.assertFalse(self.off.exists())
        self.off.write_bytes(b"not a database" * 100)
        self.assertEqual(self.suggest("Coke"), expected)
        self.assertEqual(self.live, [])

    def test_symbols_are_harmless(self):
        self.copy(("Tuna", "Century", ""))
        self.own(["Coke 290ml"])
        for name in ('"tuna" (NEAR* AND: -^', "???", "%_", "'"):
            self.suggest(name)

    def test_an_empty_or_huge_name_is_refused(self):
        for name in ("", " ", "a" * 201):
            with self.assertRaises(urllib.error.HTTPError) as refused:
                self.suggest(name)
            refused.exception.close()
            self.assertEqual(refused.exception.code, 400)

    def test_a_big_store_and_a_big_copy_stay_quick(self):
        words = "Coke Corned Coffee Cocoa Cookies Cornetto Condensed Coconut Milk Beef Classic Special".split()
        names = [f"{a} {b} {c} {n}g" for a in words for b in words for c in words for n in (10, 20)]
        self.own(*[[name, "Food"] for name in names[:2000]])
        self.copy(*[(name, "Brand", "") for name in names])
        for name in ("co", "coke special", "cornde beef clasic 20g"):
            began = time.perf_counter()
            self.suggest(name)
            self.assertLess(time.perf_counter() - began, 1, name)


if __name__ == "__main__":
    unittest.main()
