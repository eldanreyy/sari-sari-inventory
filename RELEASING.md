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
5. Leave **Set as a pre-release** off and **Set as the latest release** on.
6. Click **Publish release**.

## 5. Check it

Open an older version of the app. It should ask "Update to v1.0.4 available. Install now?"

If it doesn't ask, check the tag, the file name and that the release is marked **Latest**. Versions 1.0.3 and older can't update themselves, so people using them have to download the new version once.

## If a release has a problem

Fix it and release a higher number, such as 1.0.5. The app never goes back to a lower version.
