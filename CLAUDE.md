# Sari-sari store inventory

A small Windows app that tracks a sari-sari store's stock, sales, costs, markups and profit in Philippine pesos. It is used by non-technical people, so keep wording plain and the app simple. `README.md` is the user guide.

## Structure

- `server.py`: local HTTP server, JSON API and SQLite storage. Runs the browser version.
- `desktop.py`: starts the same server in a thread and shows the page in a pywebview window. This is what the `.exe` runs.
- `index.html`, `style.css`, `app.js`: the page. All UI logic is in `app.js`. The Home, Inventory, Sales and Settings tabs are the `home`, `inventory`, `summary` and `settings` sections, switched by `openTab`.
- `start.bat`: runs `server.py`.
- `dist/SariSariInventory.exe`: build output, not in git. Shared through GitHub Releases.

API: `GET /api/items`, `POST /api/items` (a list to add or update, all or nothing), `DELETE /api/items/<id>`, `GET /api/sales?from=<ms>&to=<ms>`, `POST /api/sales` (a list of sales, all or nothing; also lowers the stock), `DELETE /api/sales/<id>` (undo; also returns the stock).

## Run

- Browser version: `start.bat`, or `python server.py` (port 8917). Standard library only.
- Window version: `python desktop.py` (port 8918, or any free port if taken). Needs `pip install pywebview` and the WebView2 runtime.
- Build: see "Rebuilding the app" in `README.md`. The `.exe` does not pick up code changes until it is rebuilt.

**Both versions use the real inventory** at `%LOCALAPPDATA%\SariSariInventory\inventory.db`. When testing, use another file and port:

```
python server.py --db <temp folder>\test.db --port 8950 --no-browser
```

There are no automated tests. Check changes in a browser.

## Conventions

- Python standard library plus pywebview; plain JavaScript with no framework, packages or build step.
- `app.js` is written compactly, with `$` for `getElementById`. Match the existing style.
- Put user text on the page with `textContent` or `value`, never `innerHTML`.
- Item fields have short names in JavaScript and JSON (`cat`, `qty`, `mk`, `mode`) and longer ones in the database (`category`, `stock`, `markup`, `markup_type`). `SELECT` and `UPSERT` in `server.py` translate them.
- Selling price and profit are calculated in `app.js` (`profit`, `sell`), never stored on items. `sell` rounds up to a whole peso, so real profit is `sell` minus cost; `profit` is only the markup. Sales store a copy of the name, price and cost, so history doesn't change.
- Colors must work in light and dark themes, and the layout on phone-sized screens.

## Before adding a feature

- **New item field:** update `SCHEMA`, `UPSERT`, `SELECT` and `clean()` in `server.py`; the form and column headings in `index.html`; `makeRow`, `addItem`, the submit handler and `readBackup` in `app.js`; and the row grid in `style.css`. `CREATE TABLE IF NOT EXISTS` won't change existing databases, so add an `ALTER TABLE` step. Old backup files must still load.
- **New version:** versions go 1.01, 1.02 and so on, tagged `v1.0.1`, `v1.0.2`. Update the number and the list of changes in the Settings tab in `index.html` and in `README.md`, rebuild the `.exe`, start the commit title with `Version 1.0x:`, tag it, and make a GitHub release named `Version 1.0x` with the `.exe` attached.
- **New color palette:** add its colors to `style.css` (`:root[data-palette="..."]`, light and dark) and its name and samples to `PALETTES` in `app.js`. The choice is kept in `localStorage` as `sari-palette`, and a script in the `<head>` of `index.html` applies it. Light or dark works the same way, with `data-theme` and `sari-theme`; empty means follow Windows. Keep text contrast at 4.5:1 or more.
- **New page file:** add it to `PAGES` in `server.py` (only listed files are served) and to `--add-data` in the build command.
- **Saving:** `write(id)` queues changes and `flush()` sends them and retries. If loading fails, `ready` stays false so nothing can overwrite saved items. Keep that.
- **Sales:** the server records the sale and lowers the stock in one transaction, and ignores a repeated sale `id`. Undo works the same way in reverse. The page saves pending item changes first, because those overwrite the stock.
- **Closing the window:** `desktop.py` reads `ready`, `useDb`, `busy` and `pending` from `app.js` to avoid losing the last change. Renaming them breaks this.
- **No server:** opened directly as a file, the page saves to `localStorage` instead (`useDb` is false).
- **Security:** keep the `127.0.0.1` binding, the `Host` check and the JSON content-type check.
- **Ports:** 8765 is avoided because AnkiConnect uses it. The saved sort order belongs to the address, so keep ports the same.
- The `inventory.db` in the project folder is left over from an old version and is unused.
- The GitHub repository is public. Don't commit databases, backups or personal details.
