# Sari-sari store inventory

A small Windows app that tracks a sari-sari store's stock, sales, costs, markups and profit in Philippine pesos. It is used by non-technical people, so keep wording plain and the app simple. `README.md` is the user guide.

## Structure

- `server.py`: local HTTP server, JSON API and SQLite storage. Runs the browser version.
- `desktop.py`: starts the same server in a thread and shows the page in a pywebview window. This is what the `.exe` runs.
- `update.py`: looks for a newer GitHub release when the built `.exe` starts, never from `python desktop.py`. It fails silently when offline. `offer_updates` in `desktop.py` passes the version to `offerUpdate` in `app.js`, which asks; Install calls `install_update` through pywebview. Renaming these breaks updates. Installing first copies the database to `backups` beside it (the last 5 are kept), then downloads the `.exe` to `%TEMP%\SariSariUpdate` and checks its size. A `.bat` helper then waits for the app to close, replaces the `.exe` and opens it again. Run from source, `sys.executable` is Python itself, so `install` also refuses unless the app is built. To test an update, build a copy with a lower `APP_VERSION` in another folder.
- `off_download.py`: when the page loads, gets `off_products.db` from the latest GitHub release, in the `.exe` and from source. It downloads only if the local copy is missing, or older than the upload and different (GitHub's SHA-256), and replaces it only after checking the download, so any failure leaves the old copy. It never replaces a copy with an older one. Every release must have the file attached.
- `index.html`, `style.css`, `app.js`: the page. All UI logic is in `app.js`. The Home, Inventory, Sales and Settings tabs are the `home`, `inventory`, `summary` and `settings` sections, switched by `openTab`.
- `start.bat`: runs `server.py`.
- `tools/build_off_index.py`: run by hand, never part of the `.exe`. Streams the Open Food Facts export and saves the products sold in the Philippines to `off_products.db` beside the inventory: `products`, the full-text index `products_fts` (its `rowid` is `products.id`), and `info`, whose `updated` row is the date of the export. The old copy is replaced only when the new one is complete.
- `dist/SariSariInventory.exe`: build output, not in git. Shared through GitHub Releases.

API: `GET /api/version`, `GET /api/items`, `GET /api/off-products` (`updated`: the date of the local copy of Open Food Facts, or null without one; and `state`, `done` and `size` of its download), `POST /api/off-products` (looks for a newer copy), `POST /api/items` (a list to add or update, all or nothing), `DELETE /api/items/<id>`, `GET /api/similar?name=<name>` (ids of items with a similar name, best first), `GET /api/suggest?name=<name>` (for the New product form: `items` and `priced`, ids of own items; `off`, up to 5 Open Food Facts products; and `cat`), `GET /api/sales?from=<ms>&to=<ms>`, `POST /api/sales` (a list of sales, all or nothing; also lowers the stock), `DELETE /api/sales/<id>` (undo; also returns the stock), `POST /api/merge` (`{keep, remove}`: moves the stock and sales of one item to another and deletes it, after copying the database), `POST /api/image` (`{id, data, source}`: saves a base64 JPEG or WebP as an item's image), `GET /images/<file>`, `POST /api/find-image` (`{name}`: up to 5 photos from the local copy of Open Food Facts, or online without one), `GET /api/photo?url=` (downloads one of those photos).

## Run

- Browser version: `start.bat`, or `python server.py` (port 8917). Standard library only.
- Window version: `python desktop.py` (port 8918, or any free port if taken). Needs `pip install pywebview` and the WebView2 runtime.
- Build: see "Rebuilding the app" in `README.md`. The `.exe` does not pick up code changes until it is rebuilt.

**Both versions use the real inventory** at `%LOCALAPPDATA%\SariSariInventory\inventory.db`. When testing, use another file and port:

```
python server.py --db <temp folder>\test.db --port 8950 --no-browser
```

`python -m unittest discover tests` tests `tools/build_off_index.py`, the local image search, the New product suggestions, the image credit and `off_download.py`. The rest of the app has no automated tests. Check changes in a browser.

## Conventions

- Python standard library plus pywebview; plain JavaScript with no framework, packages or build step.
- `app.js` is written compactly, with `$` for `getElementById`. Match the existing style.
- Put user text on the page with `textContent` or `value`, never `innerHTML`.
- Item fields have short names in JavaScript and JSON (`cat`, `qty`, `mk`, `mode`) and longer ones in the database (`category`, `stock`, `markup`, `markup_type`). `SELECT` and `UPSERT` in `server.py` translate them.
- Selling price and profit are calculated in `app.js` (`profit`, `sell`), never stored on items. `sell` rounds up to a whole peso, so real profit is `sell` minus cost; `profit` is only the markup. Sales store a copy of the name, price and cost, so history doesn't change.
- Colors must work in light and dark themes, and the layout on phone-sized screens.

## Before adding a feature

- **New item field:** update `SCHEMA`, `UPSERT`, `SELECT` and `clean()` in `server.py`; the add form, edit form and column headings in `index.html`; `makeRow`, `render`, `openEdit`, `addItem`, both submit handlers and `readBackup` in `app.js`; and the row grid in `style.css`. `CREATE TABLE IF NOT EXISTS` won't change existing databases, so add an `ALTER TABLE` step. Old backup files must still load.
- **New version:** follow `RELEASING.md`. `APP_VERSION` in `server.py` is the only place the code has the number (`1.0.3` is tagged `v1.0.3`). Start the commit title with `Version X.Y.Z:`. Installed apps look for the `v` tag and an attached file named exactly `SariSariInventory.exe`.
- **New color palette:** add its colors to `style.css` (`:root[data-palette="..."]`, light and dark) and its name and samples to `PALETTES` in `app.js`. The choice is kept in `localStorage` as `sari-palette`, and a script in the `<head>` of `index.html` applies it. Light or dark works the same way, with `data-theme` and `sari-theme`; empty means follow Windows. Keep text contrast at 4.5:1 or more.
- **Store name:** kept in `localStorage` as `sari-store` and shown in the `storeTitle` heading. The window title is always `TITLE` in `desktop.py`, because a second start finds the open window by it.
- **New page file:** add it to `PAGES` in `server.py` (only listed files are served) and to `--add-data` in the build command.
- **Saving:** `write(id)` queues changes and `flush()` sends them and retries. If loading fails, `ready` stays false so nothing can overwrite saved items. Keep that.
- **Sales:** the server records the sale and lowers the stock in one transaction, and ignores a repeated sale `id`. Undo works the same way in reverse. The page saves pending item changes first, because those overwrite the stock.
- **Unique names:** `items.name_key` (from `name_key` in `server.py`; `nameKey` in `app.js` must match) has a unique index. `add_name_keys` adds both at startup and after a merge, only when no names repeat, so saving must also work without the column. It is empty for items saved by 1.0.4 or older, and the next start fills it. The page checks names before saving; if the server still refuses with a 409, `dropClash` goes back to the saved item so the queue isn't stuck.
- **Database copies:** `backup` in `server.py` copies the database to `backups` beside it: before an update (`inventory-...`) and before a merge (`before-merge-...`) and before `name_key` is added (`before-name-key-...`). The last 5 of each are kept.
- **Images:** kept in `images` beside the database, with only the file name in `items.image_file` (`img` in JSON) and the web page it came from in `image_source` (`src`). `shrink` in `app.js` makes them at most 400 px, so Pillow isn't needed. Only `save_image` and `merge` in `server.py` change these columns; `UPSERT` leaves them alone, so saving an item can't lose its image. Replacing an image or deleting its item deletes the old file. `add_image_columns` adds the columns to older databases after copying them (`before-images-...`). `pic` in `app.js` shows the image or a letter tile.
- **Open Food Facts:** only `server.py` contacts it, always with the `SariSariInventory/1.0` User-Agent. `wait_for_turn` keeps all searches under 10 a minute; going over can get the computer blocked. It often answers 503, so searches are retried. All of that is only for searching online, when there is no readable `off_products.db` beside the inventory. With one, `search_copy` answers at once and never searches online; it ranks by words matched, then size, and products with a wrong or missing size are still shown. `is_clear` decides what **Find images for all** may save without asking; keep it strict, because a wrong picture is worse than none. That search (`hunt` in `app.js`) goes on while its window is closed and the owner uses the app. So it saves through `saveImage` with `auto`, which skips items changed since the search and redraws only that picture; a full `render` would wipe what is being typed in Add stock. The photos are CC BY-SA, so keep the source link and the credit in the edit window.
- **Suggestions in New product:** `suggest_items` in `server.py` matches the store's own items and `search_copy` with `typing` matches Open Food Facts. They only search locally, never online, even without `off_products.db`. The server sends ids for the price hint because selling prices are calculated in `app.js`. Never fill in a price. A suggested category must not replace one the owner typed (`catChosen`). The chosen photo waits in `photo` and is saved after the item, so a failed download never loses the item. `closeSuggest` stops photos that are still loading, because a browser opens only 6 connections and the next search needs one.
- **Closing the window:** `desktop.py` reads `ready`, `useDb`, `busy` and `pending` from `app.js` to avoid losing the last change. Renaming them breaks this.
- **No server:** opened directly as a file, the page saves to `localStorage` instead (`useDb` is false).
- **Security:** keep the `127.0.0.1` binding, the `Host` check and the JSON content-type check.
- **Ports:** 8765 is avoided because AnkiConnect uses it. The saved sort order belongs to the address, so keep ports the same.
- The `inventory.db` in the project folder is left over from an old version and is unused.
- The GitHub repository is public. Don't commit databases, backups or personal details.
