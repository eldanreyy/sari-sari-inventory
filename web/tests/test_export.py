"""Tests tools/export_inventory.py. Run with: npm test, or python -m unittest discover tests"""
import base64
import hashlib
import json
import sqlite3
import subprocess
import sys
import tempfile
import unittest
from contextlib import closing
from pathlib import Path

HERE = Path(__file__).resolve().parent
SCRIPT = HERE.parent / "tools" / "export_inventory.py"
sys.dont_write_bytecode = True
sys.path.insert(0, str(HERE))
import old_store


class ExportTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name) / "store"
        self.folder.mkdir()
        self.db = old_store.make(self.folder)
        self.out = Path(folder.name) / "out.json"

    def run_script(self, *args):
        return subprocess.run([sys.executable, "-B", SCRIPT, *map(str, args)], capture_output=True, text=True, stdin=subprocess.DEVNULL, timeout=30)

    def export(self):
        done = self.run_script(self.db, self.out)
        self.assertEqual(done.returncode, 0, done.stderr)
        return json.loads(self.out.read_text("utf-8")), done.stdout

    def test_the_database_and_its_folder_stay_exactly_the_same(self):
        def state():
            return {str(p): (p.stat().st_mtime_ns, hashlib.sha256(p.read_bytes()).hexdigest())
                    for p in sorted(self.folder.rglob("*")) if p.is_file()}
        before = state()
        self.export()
        self.assertEqual(state(), before)

    def test_every_product_is_exported_with_all_its_details(self):
        items = dict(self.export()[0]["items"])
        self.assertEqual(list(items), ["i1", "i2", "i3", "i4", "i5"])
        self.assertEqual(items["i4"], {"name": "Rice", "cat": "Rice", "qty": 7.5, "cost": 40, "mode": "php", "mk": 5.5,
                                       "created": 4, "img": "", "src": ""})
        self.assertEqual(items["i5"]["name"], "Piña Colada")

    def test_images_are_inside_the_file_with_their_source(self):
        items = dict(self.export()[0]["items"])
        self.assertEqual(base64.b64decode(items["i1"]["img"]), old_store.JPEG + b"coke")
        self.assertEqual(items["i1"]["src"], "https://world.openfoodfacts.org/product/1")
        self.assertTrue(base64.b64decode(items["i3"]["img"]).startswith(b"RIFF"))

    def test_a_missing_image_is_reported(self):
        self.assertIn("1 picture could not be read", self.export()[1])

    def test_every_sale_is_exported_also_of_deleted_products(self):
        sales = self.export()[0]["sales"]
        self.assertEqual([s["id"] for s in sales], ["s1", "s2", "s3"])
        self.assertEqual(sales[0], {"id": "s1", "item": "i1", "name": "Coke 290ml", "qty": 3, "price": 18, "cost": 15, "sold": 1766900000000})

    def test_the_counts_are_in_the_file(self):
        self.assertEqual(self.export()[0]["counts"], {
            "products": 5, "stock": 38.5, "pictures": 2, "sales": 3, "sold": 14, "total": 95, "profit": 19})

    def test_works_while_the_app_is_open(self):
        with closing(sqlite3.connect(self.db)) as db:
            db.execute("SELECT * FROM items").fetchone()
            self.assertEqual(self.export()[0]["counts"]["products"], 5)

    def test_a_database_of_the_first_versions_works(self):
        with closing(sqlite3.connect(self.db)) as db, db:
            db.execute("DROP TABLE sales")
            db.execute("ALTER TABLE items DROP COLUMN image_file")
            db.execute("ALTER TABLE items DROP COLUMN image_source")
        counts = self.export()[0]["counts"]
        self.assertEqual((counts["products"], counts["pictures"], counts["sales"], counts["total"]), (5, 0, 0, 0))

    def test_a_missing_database_is_explained_and_not_created(self):
        missing = self.folder / "nothing.db"
        done = self.run_script(missing, self.out)
        self.assertEqual(done.returncode, 1)
        self.assertIn("There is no inventory at", done.stderr)
        self.assertFalse(missing.exists() or self.out.exists())

    def test_the_target_is_never_the_database(self):
        before = self.db.read_bytes()
        self.assertEqual(self.run_script(self.db, self.db).returncode, 1)
        self.assertEqual(self.db.read_bytes(), before)


if __name__ == "__main__":
    unittest.main()
