# Setting up the store app

- **Part 1** is for anyone who uses the app: installing it on a computer and a phone.
- **Part 2** is for the person who looks after it: going live, letting people in, moving the old inventory, and updates.

The app's address is `https://ssis-60edf.web.app`.

---

# Part 1: Using the app

You need a Google account. **Use the same account on your computer and your phone**, so both show the same store. Each account has its own store, and nobody else can see it.

## On your computer (Windows, Microsoft Edge)

1. Open the app's address in Edge.
2. Click **Sign in with Google** and choose your account.
3. The first time only: type your store's name and click **Create store**.
4. Click the **install icon** at the right end of the address bar. If you don't see it, click **…** at the top right, then **More tools** > **Apps** > **Install this site as an app**.
5. Click **Install**. The app, called **SSI**, now opens in its own window from the Start menu. Right-click it on the taskbar to pin it.

## On your phone (Android, Chrome)

1. Open the app's address in Chrome.
2. Tap **Sign in with Google** and choose **the same account** as on your computer.
3. Tap **⋮** at the top right, then **Add to Home screen** > **Install**.
4. Open **SSI** from your home screen.

## Good to know

- **Without internet**, open the app and sell as usual. A yellow note says that your changes are saved on this device. They are sent when the internet is back and the app is open. Merging, renaming, importing and making a backup need internet.
- **"Count again (-1)"** means that two devices sold the last piece while one was offline. Count what is on the shelf and correct it with **Edit**.
- **"A new version of the app is ready"**: finish what you are doing, then click **Update now**.
- **Make a backup every week:** Inventory > **Download backup**. Keep the file somewhere safe. It has your products, pictures and sales.
- **Don't clear the browser's data** for this app while changes are waiting to be sent. They would be lost.
- **On a computer you share**, use Settings > **Sign out** when you are done. This also removes your store's copy from that computer.

## If something is wrong

| What you see | What to do |
|---|---|
| "This account cannot have a store yet" | Send the email address shown there to the person who set up the app. |
| "Create your store", but you already have one | You are signed in with another account. Click **Use another account**. |
| "Connect to the internet" when opening | This device hasn't loaded your store before. It needs internet once. |
| Changes don't show on the other device | Check that both have internet and use the same account (Settings > Account). |

---

# Part 2: Looking after the app

Run the commands in a terminal in the `web` folder. You need Node.js 22 or newer, Java 25 or newer, Python and the Firebase CLI (`npm.cmd install -g firebase-tools`). On another computer, run `npm.cmd install` in this folder first.

## Going live, once

1. Sign in with the Google account that owns the Firebase project:
   ```
   firebase.cmd login
   ```
2. The project (`ssis-60edf`, shown as **SSIS**), its config in `public/firebase-config.js` and the database in Singapore are already set up.
3. In the Firebase console, open **Authentication** > **Sign-in method** and turn on **Google**.
4. In [Google Cloud credentials](https://console.cloud.google.com/apis/credentials), open **Web client (auto created by Google Service)** and check that it has:
   - JavaScript origin: `https://ssis-60edf.web.app`
   - Redirect URI: `https://ssis-60edf.web.app/__/auth/handler`
5. Deploy, as described in **Deploying an update**.

Everything fits in the free Spark plan. If a page asks for a billing account, you don't need what it offers.

## Letting someone in

Only people on a list can create a store. Otherwise, anyone who finds the address could use up the free quota.

1. In the Firebase console, open **Firestore Database** > **Data**.
2. The first time, click **Start collection** and name it `allowed`. After that, open `allowed` and click **Add document**.
3. As the **Document ID**, type the person's Google email address **in small letters**, such as `name@gmail.com`.
4. Add one field, `name`, with the person's name, and click **Save**.

The person then clicks **Try again** in the app. Removing someone from the list doesn't close a store that they already have.

## Moving the old inventory

Do this on the day you switch. Sales made in the old app after the export don't reach the new one.

1. Close the old app.
2. Export its inventory. This only reads it:
   ```
   python tools\export_inventory.py
   ```
   **If that computer has no Python**, copy its folder `%LOCALAPPDATA%\SariSariInventory` to this one and give the path:
   ```
   python tools\export_inventory.py "D:\SariSariInventory\inventory.db"
   ```
3. Sign in to the new app **with the account of the store's owner** and create the store. Don't add products yet.
4. Open **Settings** > **Import from the older app**, choose the file from Downloads and compare the numbers with what the script showed.
5. Click **Import** and wait for "Everything arrived" and a ✓ on every line.
6. Keep the old app's folder and the export file as a safety copy, but stop using the old app. Don't share the file: it has all sales.

## Deploying an update

1. Try your change on this computer. It uses practice data and never the real stores:
   ```
   npm.cmd start
   ```
   Open http://localhost:5005. Press Enter in the terminal to stop.
2. For a new version, change the number in the **Version** part of `public/index.html` and describe what is new.
3. Stop the practice app, then deploy:
   ```
   npm.cmd run deploy
   ```
   This runs all tests first and stops if one fails. Then it puts the rules and the app online.

Open apps notice the new version within an hour, or when someone returns to the window, and show **Update now**.

To go back to an earlier version of the app: Firebase console > **Hosting** > **Release history** > **⋮** > **Rollback**. This doesn't change the rules or the stores.

## Now and then

- **Usage:** Firebase console > **Firestore Database** > **Usage**. The free plan has 50,000 reads and 20,000 writes a day. If it runs out, apps keep working from their own copy and send changes after the daily reset.
- **Newer product photo list:** after making a newer `off_products.db` with the old app's tools, run `python tools\make_off_products.py` and deploy.
- **Newer Firebase SDK:** `npm.cmd update firebase`, then `npm.cmd run sdk`, then deploy.
