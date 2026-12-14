# Mailcode

When a site emails you a sign-in code, Mailcode gets it for you. The code is
typed into the sign-in page when the email really comes from that site, and
copied to your clipboard otherwise. You never open your inbox.

> **Status: early version (v0.6).** Built for one person's own computer.
> It has not been security-reviewed.

## How it works

There are two parts, and both run on your own computer:

| Part | What it does |
|---|---|
| `receiver/` | A small local service. It reads your mailboxes **read-only**, finds emails from the last few minutes that carry a code, and picks the code out. |
| `extension/` | A Chrome extension. It spots the code field on a sign-in page, asks the service for the code for that site, and fills it in. |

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

Make the service start hidden every time you log in to Windows (this also starts it now):

```powershell
powershell -ExecutionPolicy Bypass -File ..\scripts\autostart.ps1
```

Add `-Remove` to turn that off again. To run it in a visible window instead, use
`.venv\Scripts\python -m mailcode.server`. Problems are written to
`receiver/data/mailcode.log`; codes, email text and site names are never logged.

### 2. The extension

1. Open `chrome://extensions`, switch on **Developer mode**, click **Load unpacked** and choose the `extension` folder.
2. The settings page opens. In a second terminal run `.venv\Scripts\python -m mailcode.pair` and paste the address and token it prints.
3. Click **Save and test**. Your mailboxes should be listed as connected.

After that the extension keeps itself up to date: when the files in the
`extension` folder change to a newer version, it reloads itself within a minute
(or at once when you open its popup), and puts itself back into the tabs you
have open. You do not need the reload button on `chrome://extensions`.

## Use

- **Automatically:** while a page shows an empty code field, or says it has emailed you a code, Mailcode waits up to 3 minutes for the email. When it arrives and the sender is trusted for that site, the code is filled in and the button shows a tick. When it cannot be filled in (another sender, or no field to type it into), it appears in a small card at the top right for 30 seconds instead.
- **The button next to the code field:** click it to get the code when nothing was filled in by itself.
- **Alt+Shift+O:** the same as the button, from the keyboard. Set or change it at `chrome://extensions/shortcuts`.
- **Toolbar icon:** shows the code and who sent it, and copies it. **Next** moves on to the next email, and the other codes of the last 10 minutes are listed underneath. The bottom line says whether the service is running and what Mailcode sees on the page.
- **Verify and sign-in links:** when the email has a "Verify email" or "click to sign in" link instead of a code, Mailcode shows a card with where the link goes and a button to open it. The card appears by itself on a page that is waiting for that email. Links are never opened without a click.

The button and the automatic watching can each be switched off in the extension's settings.

### What gets filled in, and when

| The email's sender is… | By itself | When you ask |
|---|---|---|
| on the same domain as the page, code under 3 minutes old | shown and filled in | shown, filled in and copied |
| on the same domain, older code | nothing | shown, filled in and copied |
| anyone else, email arrived while the page was waiting | shown with a warning, not filled in | shown with a warning and copied, not filled in |
| anyone else, older email | nothing | shown with a warning and copied, not filled in |

Some sites send their codes from another domain. The warning card has an
**Always fill from … here** button for that: it trusts that sender for that one
site. Trusted senders are listed, and can be removed, in the settings.

## Safety

- The service listens on `127.0.0.1` only, needs the pairing token on every request, and refuses requests that come from web pages.
- A code is **filled in** only when the email's sender is on the same domain as the page, or is a sender you trusted for that site. Otherwise it is only shown, with a warning that names the sender, so a look-alike page is not handed a real code.
- The extension runs on every page so it can spot code fields. It only looks at the page's input fields. Its own button and card sit in a sealed part of the page that the page's scripts cannot read, so a code that is shown but not filled in stays out of the page's reach.
- Mailbox access is read-only (`gmail.readonly`, `Mail.Read`).
- Everything private is in `receiver/data/` (ignored by git): the pairing token and the mailbox sign-ins. Anyone who can read that folder can read your mail, so keep it on your own computer.
- To take access back: Google Account → Security → Third-party access, and Microsoft account → Privacy → Apps and services.

## Limits

- Finding the code is pattern matching (`receiver/src/mailcode/extract.py`). It handles digits, letters and mixed codes, but unusual emails can be missed; then no code is shown and you copy it by hand.
- Codes older than 10 minutes are never returned. A code older than 3 minutes is only returned when nothing newer arrives while waiting. Both are settings in `receiver/data/config.json`.
- Code fields inside embedded frames (a sign-in box loaded from another address) are not detected.
- Chrome and Edge only for now.

## Tests

```powershell
cd receiver
.venv\Scripts\python -m unittest discover tests
```

To try the whole thing without a real mailbox, add an account of type
`eml_dir` to `config.json` (`{"name": "demo", "type": "eml_dir", "path": "C:\\some\\folder"}`)
and save `.eml` files into that folder.
