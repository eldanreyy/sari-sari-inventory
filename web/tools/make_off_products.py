"""Writes public/off-products.json, the Open Food Facts list the web app searches, from the .exe version's copy.

Only reads off_products.db, which tools/build_off_index.py in the main folder makes.
Run with: python tools/make_off_products.py [path to off_products.db]
"""
import json
import os
import re
import sqlite3
import sys
from contextlib import closing
from pathlib import Path

PHOTO = re.compile(r"https://images\.openfoodfacts\.(org|net)/images/products/[\w/.-]+\.jpg")
source = Path(sys.argv[1] if len(sys.argv) > 1 else Path(os.environ["LOCALAPPDATA"], "SariSariInventory", "off_products.db"))
target = Path(__file__).resolve().parent.parent / "public" / "off-products.json"

with closing(sqlite3.connect(source.resolve().as_uri() + "?mode=ro", uri=True)) as db:
    updated = db.execute("SELECT value FROM info WHERE key = 'updated'").fetchone()[0]
    rows = db.execute("SELECT code, product_name, brands, quantity, image_url, image_small_url FROM products ORDER BY id")
    products = [[str(text or "") for text in row] for row in rows]
products = [[*p[:5], p[5] if PHOTO.fullmatch(p[5]) else p[4]] for p in products if p[0].isdigit() and PHOTO.fullmatch(p[4])]
target.write_text(json.dumps({"updated": updated, "products": products}, ensure_ascii=False, separators=(",", ":")), "utf-8")
print(f"{len(products)} products, updated {updated}, {target.stat().st_size / 1e6:.1f} MB")
