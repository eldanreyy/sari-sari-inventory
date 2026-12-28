# Releasing a new version

The app finds updates by looking at the latest release on GitHub. The example below releases 1.0.4.

## 1. Set the version

1. In `server.py`, change `APP_VERSION` to the new number, such as `"1.0.4"`. Always use three numbers. It must be higher than the last release.
2. Add what changed to the version list in `index.html` (in the Settings tab) and to "What's new" in `README.md`. Change the version at the top of `README.md` too.

## 2. Build the app

Close the app, then run this in the project folder:

```
python -m pip install pyinstaller pywebview
python -m PyInstaller --onefile --windowed --name SariSariInventory --icon icon.ico --add-data "index.html;." --add-data "style.css;." --add-data "app.js;." desktop.py
```

Open `dist\SariSariInventory.exe` and check that **Settings** shows the new version. It opens your real inventory.

## 3. Send the code to GitHub

```
git add -A
git status
git commit -m "Version 1.0.4: what changed"
git push
```

Before committing, check in the `git status` list that there are no databases or backups. The repository is public.

## 4. Create the release

1. Open <https://github.com/eldanreyy/sari-sari-inventory/releases/new>.
2. Under the tag, type `v1.0.4` and choose to create it. It must be `v` followed by exactly the same number as `APP_VERSION`.
3. Use `Version 1.0.4` as the title, and describe what changed.
4. Attach `dist\SariSariInventory.exe`. Keep that exact file name, and wait for the upload to finish.
5. Attach `off_products.db` too, **in every release**. Paste `%LOCALAPPDATA%\SariSariInventory` into the file picker's address bar to find it. Keep that exact file name. The app looks only at the latest release, so without the file there, new users get no product photo list. If you haven't refreshed it, attach the same file again; nobody downloads it twice. Never attach `inventory.db` from the same folder: it is your store's data, and the release is public.
6. Add this line to the description, because the license of the data asks for it: `off_products.db contains data from Open Food Facts (https://world.openfoodfacts.org), under the Open Database License (ODbL).`
7. Leave **Set as a pre-release** off and **Set as the latest release** on.
8. Click **Publish release**.

## 5. Check it

Open an older version of the app. It should ask "Update to v1.0.4 available. Install now?"

If it doesn't ask, check the tag, the file name and that the release is marked **Latest**. Versions 1.0.3 and older can't update themselves, so people using them have to download the new version once.

## If a release has a problem

Fix it and release a higher number, such as 1.0.5. The app never goes back to a lower version.

## Refreshing the product photo list

**Find image** searches `off_products.db`, a copy of the Open Food Facts products sold in the Philippines. It doesn't update by itself. Refresh it every few months, or when many new products have no photo. Installed apps download it from the latest release, so only you ever run this.

1. In the project folder, run:

   ```
   python tools/build_off_index.py
   ```

2. Leave it running, and keep the computer awake. It downloads about 1.6 GB without saving it, which took a little over an hour the first time. You can keep using the app.
3. At the end it shows how many products it kept. The first copy, from December 28, 2026, had 9,717, with 6,866 photos. A much lower number means something is wrong with the export, so run it again another day.
4. In the app, open **Settings**. **Last updated** under **Product photo list** shows the date of the Open Food Facts export, which can be a day or so before you ran the script.
5. Close and open the app, so it forgets the searches it already did.

The new copy replaces the old one in `%LOCALAPPDATA%\SariSariInventory` only when it is complete. If the script stops early, the app keeps using the old copy:

- **The connection drops:** it continues by itself. After 10 failed tries in a row it stops, and you have to run it again from the start.
- **"Open Food Facts published a new export during the download":** run it again.
- **"The new copy is ready, but the old one is in use":** you don't have to download it again. Close the app and follow the message.

### Sharing the new list

Installed apps check the latest release each time they open, and download the list if theirs is missing or older. You can do either of these:

- **With a new version:** attach `off_products.db` when you create the release, as described above.
- **Without one:** open the latest release on GitHub, click **Edit**, delete the old `off_products.db`, attach the new one, then click **Update release**. Leave `SariSariInventory.exe` as it is.

To check it, open the app and look at **Product photo list** in **Settings**. Your own computer keeps the list you made, because it is just as new.

Only products and photo links are in this file, never your items or sales.
