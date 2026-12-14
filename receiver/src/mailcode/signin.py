"""Connect a mailbox, read-only. Opens the browser for the sign-in.

    python -m mailcode.signin gmail   NAME  [--google-credentials FILE]
    python -m mailcode.signin outlook NAME  [--client-id ID | --client-id-from FILE]

NAME is your own short name for the mailbox. The Google credentials file is the
OAuth client file from Google Cloud Console; the Outlook client ID is the one
of your Azure app registration. Both are remembered after the first use.
`--client-id-from` reads the ID from a JSON file that has a "client_id" entry.
"""

import argparse
import json
import sys

from mailcode import config as settings


def gmail(name: str, config: dict) -> str:
    import requests
    from google_auth_oauthlib.flow import InstalledAppFlow

    from mailcode.sources.gmail import API, SCOPE

    flow = InstalledAppFlow.from_client_secrets_file(config["google_credentials_file"], [SCOPE])
    # prompt="consent" makes Google hand out a long-lived refresh token every time.
    creds = flow.run_local_server(port=0, prompt="consent")
    settings.DATA_DIR.mkdir(parents=True, exist_ok=True)
    settings.token_file("gmail", name).write_text(creds.to_json(), encoding="utf-8")
    profile = requests.get(
        f"{API}/profile", headers={"Authorization": f"Bearer {creds.token}"}, timeout=15
    )
    return profile.json().get("emailAddress", "your Google account")


def outlook(name: str, config: dict) -> str:
    import msal

    from mailcode.sources.outlook import AUTHORITY, SCOPES

    # Start from an empty cache so each mailbox file only ever holds one account.
    cache = msal.SerializableTokenCache()
    app = msal.PublicClientApplication(
        config["outlook_client_id"], authority=AUTHORITY, token_cache=cache
    )
    result = app.acquire_token_interactive(SCOPES, prompt="select_account")
    if "access_token" not in result:
        reason = result.get("error_description") or result.get("error") or "unknown reason"
        sys.exit(f"Microsoft sign-in did not finish: {reason}")
    settings.DATA_DIR.mkdir(parents=True, exist_ok=True)
    settings.token_file("outlook", name).write_text(cache.serialize(), encoding="utf-8")
    return result.get("id_token_claims", {}).get("preferred_username", "your Microsoft account")


def main() -> None:
    parser = argparse.ArgumentParser(description="Connect a mailbox to Mailcode, read-only.")
    parser.add_argument("kind", choices=["gmail", "outlook"])
    parser.add_argument("name", help="your own short name for this mailbox")
    parser.add_argument("--google-credentials", metavar="FILE")
    parser.add_argument("--client-id", metavar="ID")
    parser.add_argument("--client-id-from", metavar="FILE")
    args = parser.parse_args()
    if not args.name.replace("-", "").replace("_", "").isalnum():
        sys.exit("The name may only have letters, digits, '-' and '_'.")

    config = settings.load()
    if args.google_credentials:
        config["google_credentials_file"] = args.google_credentials
    if args.client_id_from:
        with open(args.client_id_from, encoding="utf-8") as file:
            config["outlook_client_id"] = json.load(file)["client_id"]
    if args.client_id:
        config["outlook_client_id"] = args.client_id

    if args.kind == "gmail":
        if not config["google_credentials_file"]:
            sys.exit("The first Gmail sign-in needs --google-credentials FILE.")
        address = gmail(args.name, config)
    else:
        if not config["outlook_client_id"]:
            sys.exit("The first Outlook sign-in needs --client-id ID or --client-id-from FILE.")
        address = outlook(args.name, config)

    settings.add_account(config, args.kind, args.name)
    print(f"\nSigned in as {address}, saved as '{args.name}' (read-only).")
    print("Restart the Mailcode service so it picks up the new mailbox.")


if __name__ == "__main__":
    main()
