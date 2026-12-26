# Sari-sari store inventory

A small Windows app for tracking a sari-sari store's stock, costs, markups and profit, in Philippine pesos. Items are stored in a SQLite database on your own computer.

## Getting started

Download `SariSariInventory.exe` from the [latest release](../../releases/latest) and double-click it. The inventory opens in its own window. Nothing else has to be installed, and this one file can be shared by itself.

The app is not signed, so Windows may show "Windows protected your PC". If you trust the source, click **More info**, then **Run anyway**.

Add your first item, or click **Or try 3 sample items** to see how it works. An internet connection is only needed to load the custom fonts.

The app uses Microsoft Edge WebView2, which comes with Windows 11 and most Windows 10 computers. If it is missing, the app shows where to download it.

### Using a browser instead

With [Python 3](https://www.python.org/downloads/) installed and added to PATH, double-click `start.bat` to open the same inventory at <http://127.0.0.1:8917/>. Keep the black window open while you use it. If you also have the app open, reload the page to see changes made in the other one.

### Moving items from the older version

Earlier versions saved items only in the browser. To move them into the database:

1. Open `index.html` directly, in the same browser and the same way as before.
2. Click **Download backup**.
3. Open the app, click **Load backup** and choose the downloaded file.

## Using it

- **Add an item:** enter its name, category, stock, original price and markup. The selling price appears as you type.
- **Edit an item:** change any value in the list. It saves when you leave the box.
- **Switch markup type:** choose `%` or `₱`. For an existing item, the markup is converted so the profit stays the same, apart from rounding.
- **Search:** filter the list by item name or category.
- **Sort:** order the list by date added, name or stock. Your choice is remembered. After an edit, the item moves to its new place once you click outside the list.
- **Delete an item:** click **Delete**, then **Confirm** within 3 seconds. There is no undo.

The totals at the top always cover every item, even while you are searching.

## How prices are calculated

| Markup type | Selling price | Example |
| --- | --- | --- |
| `%` | original price + (original price × markup ÷ 100) | ₱15.00 + 20% = ₱18.00 |
| `₱` | original price + markup | ₱14.00 + ₱3.00 = ₱17.00 |

Selling prices are rounded to the nearest centavo. A negative markup is allowed and is shown as a loss.

**Profit if all sold** is the stock value at selling price minus the stock value at original price.

## Where your data is kept

Items are stored in `%LOCALAPPDATA%\SariSariInventory\inventory.db`. Paste `%LOCALAPPDATA%\SariSariInventory` into the File Explorer address bar to find it. The app and `start.bat` share this file, and other devices can't connect. Moving or replacing the `.exe` does not affect your items.

Older versions of `start.bat` kept an `inventory.db` in the project folder. It is no longer used.

If the database can't be reached, the page says **Not saved yet** and keeps trying. Leave the page open until the message disappears.

If you open `index.html` directly, the page can't use the database. It shows a notice and saves items only in that browser.

### Backups

- Click **Download backup** to save all items to a file.
- Click **Load backup** to add the items from a backup file. Items you already have are replaced with the details in the backup; other items are kept.

You can also copy `inventory.db` while the inventory is closed.

### Database table

The `items` table can be opened with any SQLite tool:

| Column | Contents |
| --- | --- |
| `id` | Unique ID |
| `name`, `category` | Item name and category |
| `stock` | Quantity in stock |
| `cost` | Original price in pesos |
| `markup_type`, `markup` | `pct` (percent) or `php` (pesos), and the amount |
| `created` | When it was added, in milliseconds since 1970 |

The selling price and profit are calculated from these values, so they are not stored.

## Project files

| File | Purpose |
| --- | --- |
| `dist/SariSariInventory.exe` | The finished app (created when you build it; not in the repository) |
| `desktop.py` | Shows the inventory in its own window |
| `start.bat` | Opens the inventory in a browser instead |
| `server.py` | Serves the page and reads and writes the database |
| `index.html` | Page structure and the add-item form |
| `style.css` | Layout, phone-sized screens, and light and dark themes |
| `app.js` | Price calculations, the item list, search, sorting, saving and backups |
| `icon.ico` | App icon |

## Rebuilding the app

The `.exe` does not pick up code changes until you rebuild it. Close the app, then run this in the project folder:

```
python -m pip install pyinstaller pywebview
python -m PyInstaller --onefile --windowed --name SariSariInventory --icon icon.ico --add-data "index.html;." --add-data "style.css;." --add-data "app.js;." desktop.py
```
