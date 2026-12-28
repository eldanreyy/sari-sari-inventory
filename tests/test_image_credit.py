"""The Open Food Facts credit must always belong to the picture shown.

Run with: python -m unittest discover tests
"""
import base64
import json
import os
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from pathlib import Path

sys.path.insert(0, os.environ.get("SARI_CODE") or str(Path(__file__).resolve().parent.parent))
import server

JPEG = base64.b64encode(b"\xff\xd8\xff" + b"picture").decode()
PAGE = "https://world.openfoodfacts.org/product/{}"


class ImageCreditTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.web = server.Server(0, Path(folder.name) / "test.db")
        threading.Thread(target=self.web.serve_forever, daemon=True).start()
        self.addCleanup(self.web.server_close)
        self.addCleanup(self.web.shutdown)
        self.save("a", "Milo"), self.save("b", "Milo 22g")

    def send(self, path, data=None):
        request = urllib.request.Request(
            f"http://127.0.0.1:{self.web.server_port}{path}", data and json.dumps(data).encode(),
            {"Content-Type": "application/json"})
        with urllib.request.urlopen(request, timeout=10) as r:
            return json.load(r)

    def save(self, item_id, name):
        self.send("/api/items", [{"id": item_id, "name": name, "cat": "", "qty": 1, "cost": 1, "mk": 1,
                                  "mode": "pct", "created": 1}])

    def picture(self, item_id, source=None):
        self.send("/api/image", {"id": item_id, "data": JPEG, "source": source})

    def credit(self, item_id):
        item = next(item for item in self.send("/api/items") if item["id"] == item_id)
        return bool(item["img"]), item["src"]

    def test_a_saved_photo_keeps_its_source(self):
        self.picture("a", PAGE.format(1))
        self.assertEqual(self.credit("a"), (True, PAGE.format(1)))

    def test_editing_the_item_keeps_the_source(self):
        self.picture("a", PAGE.format(1))
        self.save("a", "Milo Sachet")
        self.assertEqual(self.credit("a"), (True, PAGE.format(1)))

    def test_another_photo_brings_its_own_source(self):
        self.picture("a", PAGE.format(1))
        self.picture("a", PAGE.format(2))
        self.assertEqual(self.credit("a"), (True, PAGE.format(2)))

    def test_your_own_picture_removes_the_source(self):
        self.picture("a", PAGE.format(1))
        self.picture("a")
        self.assertEqual(self.credit("a"), (True, None))

    def test_merging_moves_the_source_with_the_photo(self):
        self.picture("b", PAGE.format(2))
        self.send("/api/merge", {"keep": "a", "remove": "b"})
        self.assertEqual(self.credit("a"), (True, PAGE.format(2)))

    def test_merging_does_not_put_a_source_on_your_own_picture(self):
        self.picture("a")
        self.picture("b", PAGE.format(2))
        self.send("/api/merge", {"keep": "a", "remove": "b"})
        self.assertEqual(self.credit("a"), (True, None))

    def test_only_open_food_facts_can_be_the_source(self):
        with self.assertRaises(urllib.error.HTTPError) as refused:
            self.picture("a", "https://example.com/product/1")
        refused.exception.close()
        self.assertEqual(refused.exception.code, 400)
        self.assertEqual(self.credit("a"), (False, None))


if __name__ == "__main__":
    unittest.main()
