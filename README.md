# Sari-sari store inventory

**Version 1.0.11**

A small Windows app for tracking a sari-sari store's stock, sales, costs, markups and profit, in Philippine pesos. Items and sales are stored in a SQLite database on your own computer.

Like all of my projects, this app was vibe coded with [Claude Code](https://claude.com/claude-code).

There are two versions:

| | Windows app | Web app |
| --- | --- | --- |
| Version | 1.0.11 | 2.0.0 |
| Works on | One Windows computer | Windows computers and Android phones, kept in sync |
| Data is kept | On your own computer | Online in Firebase, with a copy on each device |
| Get it | [Latest release](../../releases/latest) | <https://ssis-60edf.web.app> |

The rest of this page is about the Windows app, except the next section.

## Web app

Sign in with a Google account at <https://ssis-60edf.web.app>, and install it from Edge or Chrome to open it like any other app. Devices that use the same account show the same store. It also works without internet and sends the changes later.

- **Who can use it:** only people the owner has allowed can create a store. Each Google account has its own store, which other users can't see. The person who runs the Firebase project can.
- **Moving from the Windows app:** products, sales and pictures can be imported once, into an empty store. After that, use only the web app, because the two don't share changes.

See [web/SETUP.md](web/SETUP.md) for installing it, moving your inventory and deploying it.

## Getting started

Download `SariSariInventory.exe` from the [latest release](../../releases/latest) and double-click it. The inventory opens in its own window. Nothing else has to be installed, and this one file can be shared by itself.

The app is not signed, so Windows may show "Windows protected your PC". If you trust the source, click **More info**, then **Run anyway**.

Add your first item with **New product** in the **Inventory** tab, or click **Or try 3 sample items** to see how it works. An internet connection is only needed to load the custom fonts, find product images and get updates.

The app uses Microsoft Edge WebView2, which comes with Windows 11 and most Windows 10 computers. If it is missing, the app shows where to download it.

### Updates

When the app opens, it checks GitHub for a newer version. If there is one, it asks whether to install it. Click **Install**, and the app downloads the update, closes and opens again as the new version. Click **Later** to be asked the next time you open it. Your items and sales are kept, and the app saves a copy of them first (see [Backups](#backups)).

This works in the app, not in the browser version.

### Using a browser instead

With [Python 3](https://www.python.org/downloads/) installed and added to PATH, double-click `start.bat` to open the same inventory at <http://127.0.0.1:8917/>. Keep the black window open while you use it. If you also have the app open, reload the page to see changes made in the other one.

### Moving items from the older version

Earlier versions saved items only in the browser. To move them into the database:

1. Open `index.html` directly, in the same browser and the same way as before.
2. Click **Download backup**.
3. Open the app, click **Load backup** and choose the downloaded file.

## What's new in 1.0.11

- **Suggestions for new products:** as you type a name, the app shows products you already have and matching ones from Open Food Facts. Click one to add stock to it, or to fill in the name, size and photo.
- **Suggested category:** the app picks the category of your similar products. You can change it.
- **Price hint:** see what similar items of the same size sell for in your store. The app never fills in the price for you.

If you have 1.0.3 or older, download this version yourself once. Later updates are automatic.

<details>
<summary>Older versions</summary>

### 1.0.10

- **Faster image search:** Find image now shows matching products almost instantly, from a list of products sold in the Philippines kept on your computer. The closest name and size come first. Loading the photos still needs the internet.
- **Find images for all:** it is much quicker, and you can close its window and keep using the app while it runs. The button shows how far it is.
- **Product photo list:** the app downloads the list by itself and keeps it up to date. The Settings tab shows when it was last updated.

### 1.0.9

- **Product images:** each item shows its picture in the Inventory list, Add stock and Add Sale, with a bigger one in the Edit window. Items without one show a colored tile with their first letters.
- **Add image:** click Edit next to an item to choose a picture on your computer, or to replace the one it has.
- **Find image:** search Open Food Facts for photos of the product and click the right one. This needs the internet.
- **Find images for all:** search for every item without an image, one at a time. Clear matches are saved, and the rest are listed so you can choose.

### 1.0.8

- **Store name:** click Edit in the Settings tab and type your own store's name to show it at the top of the app.
- **Shorter window title:** the window is now called SSI.

### 1.0.7

- **Sales gallery:** the Sales tab shows a card with the sales, profit and pieces sold for each day, week or month. Choose Daily, Weekly or Monthly at the top.
- **Monthly sales:** see the totals for each month of the year.
- **Sales details:** click a card to see each item sold. For a day, you can also undo a sale.

### 1.0.6

- **Edit button:** each item in the Inventory tab has an Edit button next to Delete. It opens a window to change the name, category, stock, original price and markup.
- **No accidental changes:** the list can't be typed in anymore, and nothing changes until you click Save.

### 1.0.5

- **Weekly sales:** the Sales tab also shows the totals for the whole week, and for each day in it.
- **Add stock:** search for a product and type how many came in. New product appears when nothing matches.
- **No more duplicates:** two products can't have the same name, even with different capital letters or spaces.
- **Did you mean ...?:** before saving a new product, the app shows the ones with a similar name.
- **Merge duplicates:** turn two entries for the same product into one, with their stock and sales together.
- **Load backup:** products are matched by name, so loading a backup doesn't make duplicates.

### 1.0.4

- **Automatic updates:** when there is a new version, the app asks whether to install it, then closes and opens again as the new version.
- **Safety copy:** your items and sales are copied before each update. The newest 5 copies are kept.

### 1.0.3

- **Light or dark:** choose light or dark in the **Settings** tab, or keep the same as Windows.

### 1.0.2

- **Color themes:** choose from six sets of colors. Each has a light and a dark version.
- **Settings tab:** change the color theme and see what changed in each version.

### 1.0.1

- **Add Sale:** record what a customer bought, and the stock goes down by itself.
- **Daily sales:** see the sales, profit and pieces sold for any day, and undo a sale.
- **Tabs:** Home, Inventory and Sales. Home shows today's sales and the items running low.
- **Whole-peso prices:** selling prices are rounded up to the next peso.

### 1.0.0

- **First version:** keep a list of items with their stock, prices, markup and profit, and make backups.

</details>

## Using it

The app has four tabs:

- **Home:** the **Add Sale** button, today's sales, and the items running low (5 or fewer left).
- **Inventory:** add, edit, search and sort items, and make backups.
- **Sales:** a gallery of cards with the sales for each day, week or month, and undo.
- **Settings:** set your store name, choose the color theme and light or dark, and see what changed in each version.

- **Add stock:** in the **Inventory** tab, type part of a product's name under **Add stock**. Type how many came in next to the right product and click **Add**. They are added to the stock it already has.
- **Add a new product:** search for it under **Add stock** first. If nothing matches, click **New product** and enter its category, stock, original price and markup. The selling price appears as you type.
- **Suggestions for a new product:** as you type its name, a list opens. Under **Already in your store**, click a product to add stock to it instead. Under **From Open Food Facts**, click a product to fill in its name and size and use its photo, which is saved when you click **Add item**. The app also suggests a category and shows the prices of similar items of the same size, such as "Similar items in your store: ₱15–₱20". You can change the category, and the price is always yours to type. All of this is searched on your own computer; only the photos need the internet.
- **Make a sale:** on **Home**, click **Add Sale**. Search for what the customer bought, set how many of each item with **+** or by typing, then click **Save sale**. Each item shows its price and stock, and the total adds up at the bottom. The stock goes down by the amounts sold. You can't sell more than you have in stock.
- **See your sales:** in the **Sales** tab, choose **Daily**, **Weekly** or **Monthly**. Each card shows the sales, profit and pieces sold for one day, week (Monday to Sunday) or month. Use **‹** and **›** to see older or newer ones.
- **See the details:** click a card for each item sold. **Show each day** lists the days of a week or month.
- **Undo a sale:** in the **Sales** tab, choose **Daily**, click the day's card, click **Show each sale, or undo one**, then click **Undo** and **Confirm** within 3 seconds. The sale is removed and its stock is added back. If the item has been deleted, only the sale is removed.
- **Did you mean ...?:** before saving a new product, the app looks for similar names, such as "Coke 290 ml" and "Coke 290ml". Click **Use this one** to add stock to the product you already have, or **Add as new product** if it really is different, such as another size.
- **One entry per product:** two items can't have the same name. Capital letters and extra spaces don't count, so "Coke 290ml" and "coke  290ML" are the same. If you use a name you already have, the app opens that product instead. If you already have duplicates, merge them first; the rule starts once none are left.
- **Edit an item:** click **Edit** next to it, change its name, category, stock, original price or markup, then click **Save**. **Cancel** keeps it as it was.
- **Add an image:** click **Edit** next to an item, then **Add image** (or **Replace image**) to choose a picture on your computer. It is saved right away. Items without an image show a colored tile with their first letters.
- **Find an image online:** click **Edit**, then **Find image**. The app searches [Open Food Facts](https://world.openfoodfacts.org) for the item's name and shows up to 5 photos. Click the right one to use it. The app normally searches its own copy of the products sold in the Philippines, `off_products.db`, which is instant and sends nothing. Showing and saving the photos always needs the internet.
- **Find images for all:** in the **Inventory** tab, this button searches for every item without an image, one at a time. An image is saved only when there is one clear match; the others are listed so you can choose. You can close the window and keep using the app: the button shows how far it is, and opens the results when it is done. Click **Stop** at any time. With the app's own copy of the products it is quick. Without it, it is slow on purpose, because Open Food Facts allows only about 10 searches a minute.
- **Switch markup type:** choose `%` or `₱`. For an existing item, the markup is converted so the selling price stays the same.
- **Search:** filter the list by item name or category.
- **Sort:** order the list by date added, name or stock. Your choice is remembered.
- **Use your store name:** in the **Settings** tab, click **Edit** under **Store name**, type the name, then click **Save**. **Cancel** keeps it as it was. It becomes the title at the top of the app and is remembered on this computer. Leave it empty to use the original title. It is not part of backup files.
- **Change the colors:** in the **Settings** tab, click a color theme. It changes right away and is remembered. Under **Light or dark**, choose **Light**, **Dark**, or **Same as Windows** to follow your Windows setting.
- **Merge duplicates:** if the same product is listed twice, click **Merge duplicates** in the **Inventory** tab. Pick the two products, choose which one to keep, then click **Merge**. Their stock is added together, past sales move to the kept product, and the other one is deleted. The kept product keeps its own name, category and prices.
- **Delete an item:** click **Delete**, then **Confirm** within 3 seconds. There is no undo.

A sale keeps the name and prices from when it was made, so editing or deleting an item later does not change past sales.

The stock totals in the **Inventory** tab always cover every item, even while you are searching.

## How prices are calculated

| Markup type | Selling price | Example |
| --- | --- | --- |
| `%` | original price + (original price × markup ÷ 100) | ₱15.00 + 20% = ₱18 |
| `₱` | original price + markup | ₱14.00 + ₱3.00 = ₱17 |

Selling prices are always rounded up to the next whole peso, so ₱17.40 becomes ₱18. The profit shown includes the extra centavos. A negative markup is allowed and is shown as a loss.

**Profit if all sold** is the stock value at selling price minus the stock value at original price.

## Where your data is kept

Items and sales are stored in `%LOCALAPPDATA%\SariSariInventory\inventory.db`. Paste `%LOCALAPPDATA%\SariSariInventory` into the File Explorer address bar to find it. Images are in the `images` folder beside it. The app and `start.bat` share this file, and other devices can't connect. Moving or replacing the `.exe` does not affect your items.

Older versions of `start.bat` kept an `inventory.db` in the project folder. It is no longer used.

If the database can't be reached, the page says **Not saved yet** and keeps trying. Leave the page open until the message disappears.

If you open `index.html` directly, the page can't use the database. It shows a notice and saves items only in that browser.

### Backups

- Click **Download backup** to save all items to a file.
- Click **Load backup** to add the items from a backup file. Items you already have, matched by name, are replaced with the details in the backup; other items are kept. If the file lists the same name twice, the two are combined and their stock is added together.

Before each update, each merge and changes to how the database is set up, the app also copies the whole database, including sales, to `%LOCALAPPDATA%\SariSariInventory\backups`. The newest 5 copies of each kind are kept. Copies made before a merge start with `before-merge`.

Backup files contain items only, not sales or images. To keep those too, copy `inventory.db` and the `images` folder while the inventory is closed.

### Database tables

The database can be opened with any SQLite tool. The `items` table:

| Column | Contents |
| --- | --- |
| `id` | Unique ID |
| `name`, `category` | Item name and category |
| `stock` | Quantity in stock |
| `cost` | Original price in pesos |
| `markup_type`, `markup` | `pct` (percent) or `php` (pesos), and the amount |
| `created` | When it was added, in milliseconds since 1970 |
| `image_file` | File name of its image in the `images` folder |
| `image_source` | Web page the image came from, if it is from Open Food Facts |
| `name_key` | The name in lowercase without extra spaces. No two items can have the same one |

The selling price and profit are calculated from these values, so they are not stored.

The `sales` table:

| Column | Contents |
| --- | --- |
| `id` | Unique ID |
| `item_id`, `name` | The item sold, and its name at the time |
| `qty` | How many were sold |
| `price`, `cost` | Selling price and original price of one piece at the time |
| `sold` | When it was sold, in milliseconds since 1970 |

## Project files

| File | Purpose |
| --- | --- |
| `dist/SariSariInventory.exe` | The finished app (created when you build it; not in the repository) |
| `desktop.py` | Shows the inventory in its own window |
| `update.py` | Checks GitHub for a newer version and installs it |
| `off_download.py` | Downloads the product photo list from the latest GitHub release |
| `tools/build_off_index.py` | Makes the product photo list; not part of the app |
| `tests/` | Automated tests |
| `start.bat` | Opens the inventory in a browser instead |
| `server.py` | Serves the page and reads and writes the database |
| `index.html` | Page structure and the add-item and sale forms |
| `style.css` | Layout, phone-sized screens, color themes, and light and dark versions |
| `app.js` | Price calculations, the item list, sales, search, sorting, settings, saving and backups |
| `icon.ico` | App icon |
| `RELEASING.md` | Steps for releasing a new version |
| `web/` | The web app. See `web/SETUP.md` |

## Refreshing the product photo list

The app downloads its copy of Open Food Facts from the latest GitHub release when it opens, if the copy is missing or older. **Settings** shows when it was last updated and how the download is going, and **Check for a newer list** tries again. If a download fails, the old copy stays in use. Maintainers: to make a newer one, see "Refreshing the product photo list" in `RELEASING.md`.

## Rebuilding the app

The `.exe` does not pick up code changes until you rebuild it. Close the app, then run this in the project folder:

```
python -m pip install pyinstaller pywebview
python -m PyInstaller --onefile --windowed --name SariSariInventory --icon icon.ico --add-data "index.html;." --add-data "style.css;." --add-data "app.js;." desktop.py
```
