# Mailcode

When a site emails you a sign-in code, Mailcode gets it for you. Press a
shortcut on the login page and the code is copied to your clipboard and, when
the email really comes from that site, typed into the code field. You never
open your inbox.

> **Status: first working version (v0.1).** Built for one person's own computer.
> It has not been security-reviewed.

## How it works

There are two parts, and both run on your own computer:

| Part | What it does |
|---|---|
| `receiver/` | A small local service. It reads your mailboxes **read-only**, finds emails from the last few minutes that carry a code, and picks the code out. |
| `extension/` | A Chrome extension. It asks the service for the code for the site you are on, copies it, and fills it in. |

Nothing is sent to any server other than Google and Microsoft (to read your own
mail). The service keeps codes in memory only and stores no email.

## Set up

### 1. The service

```powershell
cd receiver
py -3.13 -m venv .venv
.venv\Scripts\python -m pip install -e .
```

Connect each mailbox once. A browser window opens for the sign-in, and the
permission asked for is read-only. `NAME` is your own short name for the mailbox.

```powershell
# Gmail: needs the OAuth client file from your Google Cloud project (Gmail API enabled)
.venv\Scripts\python -m mailcode.signin gmail NAME --google-credentials C:\path\to\google_credentials.json

# Outlook (personal accounts): needs the client ID of your Azure app registration
.venv\Scripts\python -m mailcode.signin outlook NAME --client-id 00000000-0000-0000-0000-000000000000
```

The credentials file and the client ID are remembered, so later sign-ins only
need `gmail NAME` or `outlook NAME`.

Start the service, and leave it running:

```powershell
.venv\Scripts\python -m mailcode.server
```

### 2. The extension

1. Open `chrome://extensions`, switch on **Developer mode**, click **Load unpacked** and choose the `extension` folder.
2. The settings page opens. In a second terminal run `.venv\Scripts\python -m mailcode.pair` and paste the address and token it prints.
3. Click **Save and test**. Your mailboxes should be listed as connected.

## Use

- **Alt+Shift+O** on a login page: waits up to 30 seconds for the email, then copies the code and fills it in. Change the shortcut at `chrome://extensions/shortcuts`.
- **Toolbar button**: shows the code and where it came from, and copies it. **Get a newer one** skips to the next code.

## Safety

- The service listens on `127.0.0.1` only, needs the pairing token on every request, and refuses requests that come from web pages.
- A code is **filled in** only when the email's sender is on the same domain as the page. Otherwise it is only copied, with a warning that names the sender, so a look-alike page is not handed a real code.
- Mailbox access is read-only (`gmail.readonly`, `Mail.Read`).
- Everything private is in `receiver/data/` (ignored by git): the pairing token and the mailbox sign-ins. Anyone who can read that folder can read your mail, so keep it on your own computer.
- To take access back: Google Account → Security → Third-party access, and Microsoft account → Privacy → Apps and services.

## Limits

- Finding the code is pattern matching (`receiver/src/mailcode/extract.py`). Unusual emails can be missed; then the popup says no code arrived and you copy it by hand.
- Codes older than 10 minutes are never returned. A code older than 3 minutes is only returned when nothing newer arrives while waiting. Both are settings in `receiver/data/config.json`.
- Sign-in links ("click to sign in") are not handled, only codes.
- Chrome and Edge only for now.

## Tests

```powershell
cd receiver
.venv\Scripts\python -m unittest discover tests
```

To try the whole thing without a real mailbox, add an account of type
`eml_dir` to `config.json` (`{"name": "demo", "type": "eml_dir", "path": "C:\\some\\folder"}`)
and save `.eml` files into that folder.
