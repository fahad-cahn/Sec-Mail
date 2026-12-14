"""Connect a mailbox from the command line, read-only. Opens the browser for the sign-in.

The settings page of the extension does the same with one click; this command
is for the first setup, which has to say where the app credentials are:

    python -m mailcode.signin gmail   [NAME] --google-credentials FILE
    python -m mailcode.signin outlook [NAME] --client-id ID | --client-id-from FILE

NAME is your own short name for the mailbox; without it the name is taken from
the address. The Google credentials file is the OAuth client file from Google
Cloud Console; the Outlook client ID is the one of your Azure app registration.
Both are remembered after the first use. `--client-id-from` reads the ID from
a JSON file that has a "client_id" entry.
"""

import argparse
import json
import sys

from mailcode import accounts
from mailcode import config as settings


def main() -> None:
    parser = argparse.ArgumentParser(description="Connect a mailbox to Mailcode, read-only.")
    parser.add_argument("kind", choices=["gmail", "outlook"])
    parser.add_argument("name", nargs="?", help="your own short name for this mailbox")
    parser.add_argument("--google-credentials", metavar="FILE")
    parser.add_argument("--client-id", metavar="ID")
    parser.add_argument("--client-id-from", metavar="FILE")
    args = parser.parse_args()
    if args.name and not args.name.replace("-", "").replace("_", "").replace(".", "").isalnum():
        sys.exit("The name may only have letters, digits, '.', '-' and '_'.")

    config = settings.load()
    if args.google_credentials:
        config["google_credentials_file"] = args.google_credentials
    if args.client_id_from:
        with open(args.client_id_from, encoding="utf-8") as file:
            config["outlook_client_id"] = json.load(file)["client_id"]
    if args.client_id:
        config["outlook_client_id"] = args.client_id
    settings.save(config)

    try:
        entry = accounts.add(args.kind, config, args.name)
    except accounts.AccountError as error:
        sys.exit(str(error))
    print(f"\nSigned in as {entry['address'] or 'your account'}, saved as '{entry['name']}' (read-only).")
    print("A running Mailcode service picks it up after a restart (scripts\\autostart.ps1).")


if __name__ == "__main__":
    main()
