# How Mailcode works

The technical details. For downloading and using Mailcode, see the [front page](../README.md).

## The parts

There are three parts, all on your computer:

| Part | What it does |
|---|---|
| The service (`receiver/`) | A small program running hidden in the background. It reads your mailboxes, finds emails from the last few minutes that carry a code or a link, and picks it out. |
| The extension (`extension/`) | Spots the code box on a sign-in page, asks the service for the code for that site, and fills it in. |
| The helper | Lets the extension find the service and start it again if it is not running, so there is nothing to set up by hand. |
| The tray icon | The red icon near the clock. Shows whether the service is running, with Start, Stop and Settings. |

Nothing is sent to any server other than your mail provider (to read your own
mail), plus one look a day at GitHub for the newest version number if you leave
that on. The service keeps codes in memory only and stores no email. It
remembers which mailbox each site's codes arrive in, so while you wait for a
code it mostly reads just that mailbox.

## What gets filled in, and when

| The email's sender is… | By itself | When you ask |
|---|---|---|
| on the same domain as the page, code under 3 minutes old | filled in | filled in and copied |
| on the same domain, older code | nothing | filled in and copied |
| anyone else, email arrived while the page was waiting | shown with a warning, not filled in | shown with a warning and copied, not filled in |
| anyone else, older email | nothing | shown with a warning and copied, not filled in |

Some sites send their codes from another domain. The warning card has an
**Always fill from … here** button for that: it trusts that sender for that one
site. Trusted senders are listed, and can be removed, in the settings.

## How each kind of mailbox signs in

| Mailbox | How | What Mailcode can do with it |
|---|---|---|
| **Outlook** (personal accounts) | A normal sign-in on Microsoft's page, through the Microsoft app Mailcode is registered as. | Read mail only (`Mail.Read`). |
| **Gmail**, with an app password | A separate password you create in your Google account for Mailcode. | An app password allows more than reading; Mailcode only reads. It is saved encrypted for your Windows user and you can delete it at Google at any time. |
| **Any other provider** | An app password and the provider's IMAP server. | The same as above. The mailbox is opened read-only. |

**Gmail with a normal Google sign-in** (read-only, no app password) is also
supported, but Google only allows it for a registered Google app, and Mailcode
does not ship with one. If you have your own, give it once, and choosing
**Gmail** becomes a one-click sign-in on that computer:

```powershell
cd receiver
# The OAuth client file from a Google Cloud project that has the Gmail API enabled
.venv\Scripts\python -m mailcode.signin gmail --google-credentials C:\path\to\google_credentials.json
```

Your own Azure app can be used the same way with
`python -m mailcode.signin outlook --client-id ID`.

## Safety

- The service listens on `127.0.0.1` only, needs a secret token on every request, and refuses requests that come from web pages.
- A code is **filled in** only when the email's sender is on the same domain as the page, or is a sender you trusted for that site. Otherwise it is only shown, with a warning that names the sender, so a look-alike page is not handed a real code.
- The extension runs on every page so it can spot code boxes. It only looks at the page's input fields. Its own button and card sit in a sealed part of the page that the page's scripts cannot read, so a code that is shown but not filled in stays out of the page's reach.
- Mailbox access is read-only for the Google and Microsoft sign-ins (`gmail.readonly`, `Mail.Read`). A mailbox added with an app password is opened read-only too, but the password itself would allow more, so it is saved encrypted with Windows' own protection for your user account.
- Everything private is in `receiver/data/` (never uploaded): the token and the mailbox sign-ins. Anyone who can use your Windows account can read your mail through that folder, so keep it on your own computer.
- Problems are written to `receiver/data/mailcode.log`; codes, email text and site names are never logged.
- To take access back: remove the mailbox in the settings. For Outlook also Microsoft account → Privacy → Apps and services; for Gmail delete the app password in your Google account.

## Limits

- Finding the code is pattern matching (`receiver/src/mailcode/extract.py`). It handles digits, letters and mixed codes, but unusual emails can be missed; then no code is shown and you copy it by hand.
- Codes older than 10 minutes are never returned. A code older than 3 minutes is only returned when nothing newer arrives while waiting. Both are settings in `receiver/data/config.json`.
- Code boxes inside embedded frames (a sign-in box loaded from another address) are not detected.
- Windows only; Chrome and Edge only.

## Staying up to date

Download the new ZIP, unzip it over the same folder, and run `Install.cmd`
again. The extension notices the newer files and reloads itself within a
minute; your mailboxes and settings are kept.

## Uninstalling

`Uninstall.cmd` runs `install.ps1 -Uninstall`: it stops the service and the tray
icon, removes the start-with-Windows shortcut and the helper's registration,
and asks whether to delete `receiver/data` (your sign-ins and settings) too.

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
powershell -ExecutionPolicy Bypass -File tests\browser\run.ps1 shots     # dark-mode screenshots
```
