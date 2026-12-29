"""Exports the inventory of the .exe version to one file, for Settings > Import in the web app.

Only reads: inventory.db and the images folder beside it are never changed. Needs only Python.

    python export_inventory.py                        this computer's inventory, to the Downloads folder
    python export_inventory.py <inventory.db> <file>  another inventory, or another place to save
"""
import base64
import json
import os
import sqlite3
import sys
import time
from contextlib import closing
from pathlib import Path


def read_image(folder, name):
    """The image as base64, or None if it can't be read."""
    try:
        data = (folder / Path(name).name).read_bytes()
    except OSError:
        return None
    is_image = data.startswith(b"\xff\xd8\xff") or data[:4] == b"RIFF" and data[8:12] == b"WEBP"
    return base64.b64encode(data).decode() if is_image else None


def read_store(path):
    """Everything in the inventory, and how many images could not be read."""
    with closing(sqlite3.connect(":memory:")) as db:
        # Copied to memory first, so the numbers fit together even if something is sold meanwhile.
        with closing(sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True, timeout=10)) as source:
            source.backup(db)
        db.row_factory = sqlite3.Row
        columns = {row["name"] for row in db.execute("PRAGMA table_info(items)")}
        images = "image_file, image_source" if "image_file" in columns else "NULL AS image_file, NULL AS image_source"
        items, unread = [], 0
        for row in db.execute(f"SELECT *, {images} FROM items ORDER BY created, rowid"):
            image = read_image(path.parent / "images", row["image_file"]) if row["image_file"] else ""
            unread += image is None
            items.append([row["id"], {
                "name": row["name"], "cat": row["category"], "qty": row["stock"], "cost": row["cost"],
                "mode": row["markup_type"], "mk": row["markup"], "created": row["created"],
                "img": image or "", "src": (row["image_source"] or "") if image else ""}])
        # The first version had no sales.
        has_sales = db.execute("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'sales'").fetchone()
        sales = [dict(row) for row in db.execute(
            "SELECT id, item_id AS item, name, qty, price, cost, sold FROM sales ORDER BY sold, rowid")] if has_sales else []
        products, stock = db.execute("SELECT COUNT(*), TOTAL(stock) FROM items").fetchone()
        number, sold, total, profit = db.execute(
            "SELECT COUNT(*), TOTAL(qty), TOTAL(qty * price), TOTAL(qty * (price - cost)) FROM sales").fetchone() if has_sales else (0, 0, 0, 0)
    counts = {"products": products, "stock": round(stock, 3), "pictures": sum(bool(item["img"]) for _, item in items),
              "sales": number, "sold": int(sold), "total": round(total, 2), "profit": round(profit, 2)}
    return {"format": "sarisari-export", "exported": time.strftime("%Y-%m-%d %H:%M"), "counts": counts, "items": items, "sales": sales}, unread


def main():
    source = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(os.environ.get("LOCALAPPDATA", ""), "SariSariInventory", "inventory.db")
    downloads = Path.home() / "Downloads"
    target = Path(sys.argv[2]) if len(sys.argv) > 2 else (
        downloads if downloads.is_dir() else Path.cwd()) / time.strftime("sarisari-export-%Y-%m-%d-%H%M%S.json")
    if not source.is_file():
        sys.exit(f"There is no inventory at {source}")
    if target.exists():
        sys.exit(f"{target} already exists. Choose another name, so nothing is overwritten.")
    try:
        store, unread = read_store(source)
    except sqlite3.Error as e:
        sys.exit(f"The inventory could not be read: {e}")
    target.write_text(json.dumps(store, ensure_ascii=False, separators=(",", ":")), "utf-8")
    counts = store["counts"]
    print(f"Exported from {source}\n")
    for label, key in (("Products", "products"), ("Pieces in stock", "stock"), ("Products with a picture", "pictures"),
                       ("Sales", "sales"), ("Pieces sold", "sold"), ("Sales total", "total"), ("Profit", "profit")):
        print(f"  {label:<25}{counts[key]:>12,}")
    if unread:
        print(f"\n{unread} picture{'' if unread == 1 else 's'} could not be read, so {'that product has' if unread == 1 else 'those products have'} none in the file.")
    print(f"\nSaved to {target}\nNext: open the web app, then Settings, Import from the older app, and choose this file.")


if __name__ == "__main__":
    main()
