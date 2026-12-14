"""Show what to paste into the extension's settings.

Run:  python -m mailcode.pair
"""

from mailcode import config as settings


def main() -> None:
    config = settings.load()
    print("Paste these into the Mailcode extension's settings page:\n")
    print(f"  Address: http://127.0.0.1:{config['port']}")
    print(f"  Token:   {config['token']}")
    print("\nKeep the token private. Anyone who has it can read your sign-in codes.")


if __name__ == "__main__":
    main()
