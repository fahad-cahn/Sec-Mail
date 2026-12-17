#!/bin/bash
# Sets Mailcode up on this Mac. Run it once, and again if you move the
# Mailcode folder. Nothing here needs an administrator password.
#
# It does these things:
#   1. Finds Python (3.11 or newer), and says how to get it when it is missing.
#   2. Builds Mailcode's own Python environment in receiver/.venv.
#   3. Tells Chrome and Edge where Mailcode's helper is, so the extension can
#      find and start the service by itself.
#   4. Makes Mailcode start when you log in, and starts it now.
#   5. Opens the browser's extensions page and copies the extension folder's
#      path, ready for "Load unpacked".
#
#     bash Install.command               # the normal way
#     bash Install.command --no-browser  # skip step 5 and do not wait for Enter

cd "$(dirname "$0")" || exit 1
ROOT="$(pwd -P)"
# macOS guards Downloads, Desktop and Documents: a program started at login
# may be refused there, and then Mailcode would not start. Say so up front.
case "$ROOT" in
  "$HOME/Downloads"*|"$HOME/Desktop"*|"$HOME/Documents"*)
    echo "Mailcode is in a folder macOS protects ($ROOT)."
    echo "Move the Mailcode folder to your home folder (for example $HOME/Mailcode) and run Install.command from there."
    exit 1 ;;
esac
RECEIVER="$ROOT/receiver"
EXTENSION="$ROOT/extension"
VENV_PYTHON="$RECEIVER/.venv/bin/python"
NO_BROWSER=0
[ "${1:-}" = "--no-browser" ] && NO_BROWSER=1

finish() {
    echo
    if [ "$NO_BROWSER" = 0 ] && [ -t 0 ]; then read -r -p "Press Enter to close. " _; fi
    exit "$1"
}

# A Python that is 3.11 or newer, or nothing. The "python3" that comes with a
# Mac's developer tools is older than that, so several places are tried.
find_python() {
    local candidate path
    for candidate in python3.13 python3.12 python3.14 python3.11 python3 \
        /opt/homebrew/bin/python3 /usr/local/bin/python3 \
        /Library/Frameworks/Python.framework/Versions/3.*/bin/python3; do
        path="$(command -v "$candidate" 2>/dev/null)" || continue
        if "$path" -c 'import sys; sys.exit(0 if sys.version_info >= (3, 11) else 1)' 2>/dev/null; then
            echo "$path"
            return 0
        fi
    done
    return 1
}

echo "Setting up Mailcode..."
echo

# Files downloaded from the internet are marked by macOS; Mailcode's own files do not need the mark.
xattr -dr com.apple.quarantine "$ROOT" 2>/dev/null

# --- 1 and 2. Python and Mailcode's own environment
if [ ! -x "$VENV_PYTHON" ]; then
    PYTHON="$(find_python)"
    if [ -z "$PYTHON" ]; then
        echo "Mailcode needs Python (3.11 or newer), and it is not on this Mac."
        if command -v brew >/dev/null 2>&1 && [ -t 0 ]; then
            read -r -p "Install Python now with Homebrew? [Y/n] " answer
            case "$answer" in [nN]*) ;; *) brew install python@3.13 && PYTHON="$(find_python)" ;; esac
        fi
        if [ -z "$PYTHON" ]; then
            echo "Get it from https://www.python.org/downloads/macos/ (the macOS installer),"
            echo "install it, then run this again."
            [ "$NO_BROWSER" = 0 ] && open "https://www.python.org/downloads/macos/" 2>/dev/null
            finish 1
        fi
    fi
    echo "Setting up Mailcode's own Python environment..."
    "$PYTHON" -m venv "$RECEIVER/.venv"
    if [ ! -x "$VENV_PYTHON" ]; then
        echo "Could not create Mailcode's Python environment."
        finish 1
    fi
fi
# Already installed from this folder, with the same package list: nothing to
# download, so running this again also works without internet.
if ! "$VENV_PYTHON" -m mailcode.installed check "$RECEIVER" 2>/dev/null; then
    echo "Installing Mailcode's Python packages (this can take a minute the first time)..."
    if ! "$VENV_PYTHON" -m pip install --quiet --disable-pip-version-check -e "$RECEIVER"; then
        echo "Installing the Python packages failed. Check your internet connection and run this again."
        finish 1
    fi
    "$VENV_PYTHON" -m mailcode.installed mark "$RECEIVER"
fi

# --- 3 and 4. The helper for the browsers, starting at login, and starting now
if ! (cd "$RECEIVER" && "$VENV_PYTHON" -m mailcode.mac install); then
    echo "Setting Mailcode up failed. The lines above say why."
    finish 1
fi

echo
echo "Mailcode is installed and running. Its icon is in the menu bar, at the top right."
echo "(macOS may show a notice that a background item was added. That is Mailcode.)"
echo

# --- 5. The one step a browser does not let an installer do: loading the extension
if [ -d "/Applications/Google Chrome.app" ] || [ -d "$HOME/Applications/Google Chrome.app" ]; then
    BROWSER="Google Chrome"; PAGE="chrome://extensions"
elif [ -d "/Applications/Microsoft Edge.app" ] || [ -d "$HOME/Applications/Microsoft Edge.app" ]; then
    BROWSER="Microsoft Edge"; PAGE="edge://extensions"
else
    BROWSER=""; PAGE="chrome://extensions"
fi

echo "One step is left, and only the first time. In the browser:"
echo "  1. Switch on \"Developer mode\" (top right of the extensions page)."
echo "  2. Click \"Load unpacked\"."
echo "  3. Press Cmd+Shift+G, press Cmd+V to paste this folder, press Enter, then click Select:"
echo "       $EXTENSION"
echo "  4. On the Mailcode page that opens, click \"Add mailbox\"."
echo
if [ -d "/Applications/Firefox.app" ] || [ -d "/Applications/Zen.app" ] || [ -d "/Applications/Zen Browser.app" ]; then
    echo "Using Firefox or Zen? The README says how to add Mailcode there (\"In Firefox or Zen\")."
    echo "  Its folder is: $ROOT/extension-firefox"
    echo
fi
if [ "$NO_BROWSER" = 0 ]; then
    printf '%s' "$EXTENSION" | pbcopy 2>/dev/null && echo "The folder's path is copied."
    if [ -n "$BROWSER" ] && open -a "$BROWSER" "$PAGE" 2>/dev/null; then
        echo "The extensions page is opening ($PAGE)."
    else
        echo "Open $PAGE in Chrome or Edge."
    fi
fi
finish 0
