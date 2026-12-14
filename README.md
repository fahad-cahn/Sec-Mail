# Mailcode

When a site emails you a sign-in code, Mailcode gets it for you. The code is
typed into the sign-in page when the email really comes from that site, and
copied to your clipboard otherwise. You never open your inbox.

> **Status: early version (v0.9).** Built for one person's own computer.
> It has not been security-reviewed.

## How it works

There are two parts, and both run on your own computer:

| Part | What it does |
|---|---|
| `receiver/` | A small local service. It reads your mailboxes **read-only**, finds emails from the last few minutes that carry a code, and picks the code out. |
| `extension/` | A Chrome and Edge extension. It spots the code field on a sign-in page, asks the service for the code for that site, and fills it in. |

Nothing is sent to any server other than Google and Microsoft (to read your own
mail). The service keeps codes in memory only and stores no email.

## Set up

You need Windows, Chrome or Edge, and [Python](https://www.python.org/downloads/) 3.11 or newer.

1. **Double-click `Install.cmd`.** It builds Mailcode's own Python environment,
   registers a small helper so the extension can find and start the service by
   itself, makes the service start hidden with Windows, and starts it. Nothing
   needs administrator rights.
2. **Load the extension** (only the first time): open `chrome://extensions`,
   switch on **Developer mode**, click **Load unpacked** and choose the
   `extension` folder.
3. **Add a mailbox:** on the settings page that opens, click **Add mailbox**, choose
   Gmail, Outlook or another provider, and sign in. The permission asked for is read-only.

That is all. There is no token to copy: the extension asks the helper for it.
From then on Mailcode looks after itself:

- The service starts with Windows, and the extension starts it again whenever
  it finds it not running (unless you pressed **Stop** yourself).
- The extension reloads itself within a minute when the files in its folder
  change to a newer version, and puts itself back into the tabs you have open.

Run `Install.cmd` again if you move the Mailcode folder. To undo it:
`powershell -ExecutionPolicy Bypass -File install.ps1 -Uninstall`.

### How each kind of mailbox signs in

| Mailbox | What you do | What Mailcode can do with it |
|---|---|---|
| **Outlook** (personal accounts) | **Add mailbox**, then **Outlook, Hotmail or Live**, and sign in on Microsoft's page. | Read mail only (`Mail.Read`). |
| **Gmail**, with an app password | **Add mailbox**, then **Gmail**. The form explains what an app password is and links to Google's page for making one (it needs 2-Step Verification). | An app password allows more than reading; Mailcode only reads. It is saved encrypted for your Windows user and you can delete it at Google at any time. |
| **Any other provider** (iCloud, Yahoo, Fastmail, a company server) | **Add mailbox**, then **Another email provider**, and give the address, app password and IMAP server. | The same as above. The mailbox is opened read-only. |

Outlook's one-click sign-in uses the Microsoft app Mailcode is registered as
(`BUILT_IN_OUTLOOK_CLIENT_ID` in `receiver/src/mailcode/config.py`).

**Gmail with a normal Google sign-in** (read-only, no app password) is also
supported, but Google only allows it for a registered Google app, and Mailcode
does not ship with one. If you have your own, give it once, and choosing
**Gmail** becomes a one-click sign-in on this computer:

```powershell
cd receiver
# The OAuth client file from a Google Cloud project that has the Gmail API enabled
.venv\Scripts\python -m mailcode.signin gmail --google-credentials C:\path\to\google_credentials.json
```

Your own Azure app can be used the same way with
`python -m mailcode.signin outlook --client-id ID`.

## The settings page

- **Start / Stop** the service, and choose whether it starts with Windows.
- **Mailboxes:** add one with a click, remove one with two (Remove, then
  confirm). Removing deletes the sign-in from this computer and, for Gmail,
  also takes the permission back at Google.
- **On sign-in pages:** automatic filling, the button next to code fields, the
  keyboard shortcut.
- **Trusted senders**, and a short list of how codes are kept safe.

Problems are written to `receiver/data/mailcode.log`; codes, email text and
site names are never logged.

## Use

- **Automatically:** while a page shows an empty code field, or says it has emailed you a code, Mailcode waits up to 3 minutes for the email. When it arrives and the sender is trusted for that site, the code is filled in and the button shows a tick. When it cannot be filled in (another sender, or no field to type it into), it appears in a small card at the top right for 30 seconds instead.
- **The button next to the code field:** click it to get the code when nothing was filled in by itself.
- **Alt+Shift+O:** the same as the button, from the keyboard. Set or change it at `chrome://extensions/shortcuts`.
- **Toolbar icon:** shows the code and who sent it, and copies it. **Next** moves on to the next email, and the other codes of the last 10 minutes are listed underneath. The bottom line says whether the service is running and what Mailcode sees on the page.
- **Verify and sign-in links:** when the email has a "Verify email" or "click to sign in" link instead of a code, Mailcode shows a card with where the link goes, a button to open it, and **Copy link** for opening it in another browser. The card appears by itself on a page that is waiting for that email. Links are never opened without a click.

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
- Mailbox access is read-only for the Google and Microsoft sign-ins (`gmail.readonly`, `Mail.Read`). A mailbox added with an app password is opened read-only too, but the password itself would allow more, so it is saved encrypted with Windows' own protection for your user account.
- Everything private is in `receiver/data/` (ignored by git): the pairing token and the mailbox sign-ins. Anyone who can use your Windows account can read your mail through that folder, so keep it on your own computer.
- To take access back: Google Account → Security → Third-party access, and Microsoft account → Privacy → Apps and services.

## Limits

- Finding the code is pattern matching (`receiver/src/mailcode/extract.py`). It handles digits, letters and mixed codes, but unusual emails can be missed; then no code is shown and you copy it by hand.
- Codes older than 10 minutes are never returned. A code older than 3 minutes is only returned when nothing newer arrives while waiting. Both are settings in `receiver/data/config.json`.
- Code fields inside embedded frames (a sign-in box loaded from another address) are not detected.
- Chrome and Edge only for now.

## Tests

The service's own tests (finding codes and links, the app-password mailbox
against a small mail server inside the test):

```powershell
cd receiver
.venv\Scripts\python -m unittest discover tests
```

The browser tests drive the extension in a real Microsoft Edge against a demo
service that reads the sample emails in `tests/browser/mail`. They need
Node.js, run on a separate invisible desktop so no windows appear, and do not
touch your own Mailcode service or mailboxes:

```powershell
powershell -ExecutionPolicy Bypass -File tests\browser\run.ps1           # everything, about 7 minutes
powershell -ExecutionPolicy Bypass -File tests\browser\run.ps1 update    # the extension updating itself
```
