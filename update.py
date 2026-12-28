"""Looks on GitHub for a newer version of the app, backs up the inventory and installs it."""
import json
import os
import re
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import time
import urllib.request
from contextlib import closing, suppress
from pathlib import Path

from server import APP_VERSION

LATEST = "https://api.github.com/repos/eldanreyy/sari-sari-inventory/releases/latest"
EXE = "SariSariInventory.exe"
KEEP_BACKUPS = 5
# Runs after the app closes, because Windows can't replace an .exe that is running.
# Paths come in as variables, so any letters in a folder name work. ping is used to wait a second.
HELPER = r"""@echo off
set SYS=%SystemRoot%\System32
:wait
"%SYS%\tasklist.exe" /fi "PID eq %SARI_PID%" /nh | "%SYS%\find.exe" "%SARI_PID%" >nul
if not errorlevel 1 (
    "%SYS%\ping.exe" -n 2 127.0.0.1 >nul
    goto wait
)
set TRIES=0
:replace
move /y "%SARI_NEW%" "%SARI_EXE%" >nul 2>&1
if not errorlevel 1 goto open
set /a TRIES+=1
if %TRIES% lss 30 (
    "%SYS%\ping.exe" -n 2 127.0.0.1 >nul
    goto replace
)
rem It stayed locked, so open the version that is still there.
del "%SARI_NEW%" >nul 2>&1
:open
start "" "%SARI_EXE%"
(goto) 2>nul & del "%~f0"
"""


def parse(version):
    """Turn "v1.2.0" or "1.2.0" into (1, 2, 0), so that 1.10.0 counts as newer than 1.9.0."""
    match = re.fullmatch(r"v?(\d+)\.(\d+)\.(\d+)", version)
    if not match:
        raise ValueError(f"Not a version: {version}")
    return tuple(map(int, match.groups()))


def check():
    """Return the version, url and size of a newer release, or None."""
    try:
        with urllib.request.urlopen(LATEST, timeout=10) as reply:
            release = json.load(reply)
        if parse(release["tag_name"]) <= parse(APP_VERSION):
            return None
        # A release without the .exe attached can't be installed, so it doesn't count.
        for asset in release["assets"]:
            if asset["name"] == EXE:
                return {
                    "version": release["tag_name"].removeprefix("v"),
                    "url": asset["browser_download_url"],
                    "size": asset["size"],
                }
    except Exception:
        pass  # Offline, or GitHub's answer can't be used. The next start checks again.
    return None


def backup(db_path):
    """Copy the database into the backups folder beside it, and keep only the newest copies."""
    folder = Path(db_path).parent / "backups"
    folder.mkdir(exist_ok=True)
    copy = folder / time.strftime("inventory-%Y-%m-%d-%H%M%S.db")
    try:
        # SQLite's own copy is complete even if something is being saved at the same time.
        with closing(sqlite3.connect(db_path)) as source, closing(sqlite3.connect(copy)) as target:
            source.backup(target)
    except BaseException:
        copy.unlink(missing_ok=True)
        raise
    # The names sort by date. Other files in the folder are left alone.
    for old in sorted(folder.glob("inventory-????-??-??-??????.db"))[:-KEEP_BACKUPS]:
        with suppress(OSError):
            old.unlink()
    return copy


def download(found):
    """Download the release that check() found, and return the path of the new .exe."""
    folder = Path(tempfile.gettempdir()) / "SariSariUpdate"
    folder.mkdir(exist_ok=True)
    path = folder / EXE
    try:
        with urllib.request.urlopen(found["url"], timeout=30) as reply, open(path, "wb") as file:
            shutil.copyfileobj(reply, file)
        size = path.stat().st_size
        if size != found["size"]:
            raise OSError(f"Downloaded {size} bytes instead of {found['size']}.")
    except BaseException:
        path.unlink(missing_ok=True)
        raise
    return path


def install(new_exe):
    """Start the helper that replaces this app and opens it again. The app must then close."""
    if not getattr(sys, "frozen", False):
        raise RuntimeError("Only the built .exe can be replaced. Here it would be Python itself.")
    exe = Path(sys.executable)
    # Copied beside the app first, so a folder that can't be changed is found while the app is still open.
    waiting = exe.with_name(exe.name + ".new")
    try:
        shutil.copyfile(new_exe, waiting)
    except BaseException:
        with suppress(OSError):
            waiting.unlink()
        raise
    helper = new_exe.with_name("update.bat")
    helper.write_text(HELPER, encoding="ascii", newline="\r\n")
    new_exe.unlink()
    subprocess.Popen(
        [os.environ["COMSPEC"], "/c", r".\update.bat"],
        cwd=helper.parent,
        # Without the reset, the new version would look for the old version's unpacked files.
        env={
            **os.environ,
            "PYINSTALLER_RESET_ENVIRONMENT": "1",
            "SARI_PID": str(os.getpid()),
            "SARI_NEW": str(waiting),
            "SARI_EXE": str(exe),
        },
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        creationflags=subprocess.CREATE_NO_WINDOW,
    )
