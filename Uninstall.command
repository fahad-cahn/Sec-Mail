#!/bin/bash
# Removes Mailcode from this Mac: stops it, stops it starting at login, and
# takes its helper away from the browsers.
#
#     bash Uninstall.command               # asks whether to delete your sign-ins too
#     bash Uninstall.command --keep-data   # keeps them, asks nothing
#     bash Uninstall.command --delete-data # deletes them, asks nothing

cd "$(dirname "$0")" || exit 1
ROOT="$(pwd -P)"
RECEIVER="$ROOT/receiver"
VENV_PYTHON="$RECEIVER/.venv/bin/python"

echo "Removing Mailcode from this Mac..."
answer="y"
case "${1:-}" in
    --keep-data) answer="n" ;;
    --delete-data) answer="y" ;;
    *) [ -t 0 ] && read -r -p "Also delete your mailbox sign-ins and settings from this Mac? [Y/n] " answer ;;
esac

delete=""
case "$answer" in [nN]*) ;; *) delete="--delete-data" ;; esac

if [ -x "$VENV_PYTHON" ]; then
    (cd "$RECEIVER" && "$VENV_PYTHON" -m mailcode.mac uninstall $delete)
else
    # Never installed, or already half removed: take away what can be found without Python.
    launchctl bootout "gui/$(id -u)/com.mailcode.menubar" 2>/dev/null
    rm -f "$HOME/Library/LaunchAgents/com.mailcode.menubar.plist"
    rm -f "$HOME/Library/Application Support/"*/NativeMessagingHosts/com.mailcode.host.json \
          "$HOME/Library/Application Support/"*/*/NativeMessagingHosts/com.mailcode.host.json 2>/dev/null
    if [ -n "$delete" ]; then
        # The key that encrypted the saved sign-ins.
        security delete-generic-password -s Mailcode -a "sign-in key" >/dev/null 2>&1
        rm -rf "$RECEIVER/data"
    fi
fi

rm -rf "$ROOT/extension-firefox"  # the copy the installer made for Firefox

if [ -n "$delete" ]; then
    rm -rf "$RECEIVER/data" "$RECEIVER/.venv"
    echo "Your mailbox sign-ins and settings are deleted."
else
    echo "Your mailbox sign-ins and settings are kept in $RECEIVER/data"
fi

echo
echo "Mailcode is removed. Two things are left for you:"
echo "  1. In the browser, open the extensions page and click \"Remove\" on Mailcode."
echo "  2. Delete this folder."
echo "If you used a Gmail app password, you can also delete it in your Google account."
echo
if [ -z "${1:-}" ] && [ -t 0 ]; then read -r -p "Press Enter to close. " _; fi
