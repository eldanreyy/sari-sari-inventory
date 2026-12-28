"""Shows the inventory in its own Windows window. This is what the .exe runs."""
import ctypes
import json
import sys
import threading
import time

import webview

import server
import update

TITLE = "Sari-Sari Inventory"
# Keep the port the same between runs: the saved sort order belongs to the address.
PORT = 8918
ALREADY_EXISTS = 183
SW_RESTORE = 9
# Leaves the box being edited, which saves it, then reports whether anything is unsaved.
UNSAVED = "(document.activeElement && document.activeElement.blur(), ready && useDb && (busy || pending.size > 0))"

FINISH = "The update will finish when you close the app."

user32 = ctypes.WinDLL("user32")
user32.FindWindowW.restype = ctypes.c_void_p
kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
kernel32.CreateMutexW.restype = ctypes.c_void_p


def show_message(text):
    user32.MessageBoxW(None, text, TITLE, 0x30)


def show_open_window():
    hwnd = ctypes.c_void_p(user32.FindWindowW(None, TITLE))
    if hwnd:
        if user32.IsIconic(hwnd):
            user32.ShowWindow(hwnd, SW_RESTORE)
        user32.SetForegroundWindow(hwnd)


def start_server():
    try:
        web = server.Server(PORT, server.DATA / "inventory.db")
    except OSError:
        # Another program has that port, so use any free one.
        web = server.Server(0, server.DATA / "inventory.db")
    threading.Thread(target=web.serve_forever, daemon=True).start()
    return web


def save_before_closing(window):
    """Hold the window open until the last change has been saved."""
    state = {"started": None, "done": False}

    def finish():
        unsaved = False
        try:
            deadline = time.monotonic() + 3
            while (unsaved := window.evaluate_js(UNSAVED)) and time.monotonic() < deadline:
                time.sleep(0.05)
        except Exception:
            pass  # The page never loaded, so there is nothing to save.
        if unsaved and not window.create_confirmation_dialog(
            TITLE, "Your last change could not be saved. Close anyway?"
        ):
            state["started"] = None
            return
        state["done"] = True
        window.destroy()

    def on_closing():
        # If the page has stopped responding, a later click still closes the window.
        if state["done"] or (state["started"] and time.monotonic() - state["started"] > 5):
            return True
        if state["started"] is None:
            state["started"] = time.monotonic()
            threading.Thread(target=finish, daemon=True).start()
        return False

    window.events.closing += on_closing


def offer_updates(window):
    """Look for a newer version in the background. If there is one, the page asks whether to install it."""
    found = None
    installing = False

    def install_update():
        """The page calls this when Install is clicked, and shows the text it returns."""
        nonlocal installing
        if installing:
            return FINISH
        try:
            server.backup(server.DATA / "inventory.db")
        except Exception:
            return "Your inventory could not be backed up, so the update was not installed."
        try:
            new_exe = update.download(found)
        except Exception:
            return "The update could not be downloaded. Check your internet connection and try again."
        try:
            update.install(new_exe)
        except Exception:
            return "The app could not be replaced. Move it to another folder, such as Documents, and try again."
        installing = True
        window.destroy()  # Goes through save_before_closing, so nothing unsaved is lost.
        return FINISH

    def look():
        nonlocal found
        found = update.check()
        if found:
            window.events.loaded.wait()
            window.evaluate_js(f"offerUpdate({json.dumps(found['version'])})")

    window.expose(install_update)
    threading.Thread(target=look, daemon=True).start()


def main():
    mutex = kernel32.CreateMutexW(None, False, "SariSariInventoryApp")
    if mutex and ctypes.get_last_error() == ALREADY_EXISTS:
        return show_open_window()

    from webview.platforms import winforms

    if winforms.renderer != "edgechromium":
        return show_message(
            "This app needs Microsoft Edge WebView2, which is free from Microsoft.\n\n"
            "Install the Evergreen version from:\n"
            "https://developer.microsoft.com/microsoft-edge/webview2/"
        )

    web = start_server()
    webview.settings["ALLOW_DOWNLOADS"] = True
    window = webview.create_window(
        TITLE, f"http://127.0.0.1:{web.server_port}/", width=1120, height=760, min_size=(380, 480)
    )
    save_before_closing(window)
    # Only the built .exe can be updated, so python desktop.py doesn't look for updates.
    if getattr(sys, "frozen", False):
        offer_updates(window)
    webview.start(private_mode=False, storage_path=str(server.DATA / "window"))


if __name__ == "__main__":
    try:
        main()
    except Exception as e:
        show_message(f"The inventory could not start.\n\n{e}")
        raise