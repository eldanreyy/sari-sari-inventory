"""Makes a store of the .exe version for testing the export. Run with: python tests/old_store.py <empty folder>"""
import sqlite3
import sys
from contextlib import closing
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent.parent.parent))
import server

JPEG = b"\xff\xd8\xff\xe0"
DAY = 86400000
ITEMS = [  # id, name, category, stock, cost, markup type, markup, created, image file, image source
    ("i1", "Coke 290ml", "Drinks", 24, 15, "pct", 20, 1, "a" * 32 + ".jpg", "https://world.openfoodfacts.org/product/1"),
    ("i2", "Pepsi (1L)", "", 5, 20, "pct", 20, 2, None, None),
    ("i3", "pepsi 1000 ml", "Drinks", 2, 21, "pct", 20, 3, "b" * 32 + ".webp", None),  # The same product as Pepsi (1L).
    ("i4", "Rice", "Rice", 7.5, 40, "php", 5.5, 4, "c" * 32 + ".jpg", None),  # Its image file is missing.
    ("i5", "Piña Colada", "Drinks", 0, 30, "pct", 0, 5, None, None),
]
SALES = [  # id, item id, name, qty, price, cost, sold
    ("s1", "i1", "Coke 290ml", 3, 18, 15, 1766900000000),
    ("s2", "i3", "pepsi 1000 ml", 1, 26, 21, 1766900000000 + DAY),
    ("s3", "gone", "Old Candy", 10, 1.5, 1, 1766900000000 + 2 * DAY),  # Its product was deleted.
]


def make(folder):
    path = Path(folder) / "inventory.db"
    with closing(sqlite3.connect(path)) as db, db:
        db.executescript(server.SCHEMA)
        db.executemany("INSERT INTO items VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", ITEMS)
        db.executemany("INSERT INTO sales VALUES (?, ?, ?, ?, ?, ?, ?)", SALES)
    (Path(folder) / "images").mkdir()
    (Path(folder) / "images" / ("a" * 32 + ".jpg")).write_bytes(JPEG + b"coke")
    (Path(folder) / "images" / ("b" * 32 + ".webp")).write_bytes(b"RIFF\0\0\0\0WEBPpepsi")
    return path


if __name__ == "__main__":
    print(make(sys.argv[1]))
