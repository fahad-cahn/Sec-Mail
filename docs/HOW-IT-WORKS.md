# How Sec-Mail works

The technical details. For downloading and using Sec-Mail, see the [front page](../README.md).

## The parts

There are three parts, all on your computer:

| Part | What it does |
|---|---|
| The service (`receiver/`) | A small program running hidden in the background. It reads your mailboxes, finds emails from the last few minutes that carry a code or a link, and picks it out. |
| The extension (`extension/`) | Spots the code box on a sign-in page, asks the service for the code for that site, and fills it in. |
| The helper | Lets the extension find the service and start it again if it is not running, so there is nothing to set up by hand. |
| The tray icon | The purple icon near the clock. Shows whether the service is running, with Start, Stop and Settings. |

Nothing is sent to any server other than your mail provider (to read your own
mail), plus one look a day at GitHub for a new version of Sec-Mail. The service keeps codes in memory only and stores no email. It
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

## Which boxes get the Sec-Mail button

Sec-Mail only helps when there is a reason to think a code was **sent to you by
email**: the page says so ("we sent a code to…", "check your inbox"), or you
typed your email address on that site in the last 15 minutes. How much proof
it needs depends on how sure the box's own name is:

| The box | Needs |
|---|---|
| Marked as a one-time code, named "verification code", "OTP" and the like, or a row of 4 to 8 single-character boxes | the page talks about a code, or you just typed your email there |
| Called only "code", "PIN" or "token" | the page says something was **sent or emailed**, or you just typed your email there |
| No name at all | "sent / emailed" wording right next to it |

Never, whatever the page says: codes from an authenticator app, a text message,
WhatsApp, a phone call or a push prompt; codes shown on a TV or another device;
backup codes and security keys; card security codes (CVV) and anything in a card
form; meeting, class, invite, coupon, gift, product-key and tracking codes; search
boxes. `tests/browser/suite.cjs` has a test page for each of these, and for real
sign-in pages that must still work.

## How each kind of mailbox signs in

| Mailbox | How | What Sec-Mail can do with it |
|---|---|---|
| **Outlook** (personal accounts) | A normal sign-in on Microsoft's page, through the Microsoft app Sec-Mail is registered as. | Read mail only (`Mail.Read`). |
| **Gmail**, with an app password | A separate password you create in your Google account for Sec-Mail. | An app password allows more than reading; Sec-Mail only reads. It is saved encrypted for your Windows user and you can delete it at Google at any time. |
| **Any other provider** | An app password and the provider's IMAP server. | The same as above. The mailbox is opened read-only. |

**Gmail with a normal Google sign-in** (read-only, no app password) is also
supported, but Google only allows it for a registered Google app, and Sec-Mail
does not ship with one. If you have your own, give it once. **Add mailbox** then
also shows **Sign in to Gmail on Google's page instead** on that computer:

```powershell
cd receiver
# The OAuth client file from a Google Cloud project that has the Gmail API enabled
.venv\Scripts\python -m mailcode.signin gmail --google-credentials C:\path\to\google_credentials.json
```

Your own Azure app can be used the same way with
`python -m mailcode.signin outlook --client-id ID`.

## Safety

- The service listens on `127.0.0.1` only, needs a secret token on every request, and refuses requests that come from web pages. Once installed it also refuses every browser extension except Sec-Mail's own.
- A code is **filled in** only when the email's sender is on the same domain as the page, or is a sender you trusted for that site. Otherwise it is only shown, with a warning that names the sender, so a look-alike page is not handed a real code.
- The extension runs on every page so it can spot code boxes. It only looks at the page's input fields. Its own button and card sit in a sealed part of the page that the page's scripts cannot read, so a code that is shown but not filled in stays out of the page's reach.
- Mailbox access is read-only for the Google and Microsoft sign-ins (`gmail.readonly`, `Mail.Read`). A mailbox added with an app password is opened read-only too, but the password itself would allow more, so it is saved encrypted with Windows' own protection for your user account. The Google and Microsoft sign-ins are saved the same way.
- Everything private is in `receiver/data/` (never uploaded): the token and the mailbox sign-ins. A program running as you can still have Windows decrypt them, so keep the folder on your own computer.
- A verify link is never opened by itself, and one from a sender that is not the page's own site (or a sender you trusted) is only offered when you ask for it.
- **Press Verify for me** is off unless you switch it on. It clicks only after a code from the page's own site was filled in, only a button whose words mean verify or continue, and only when there is exactly one such button; never Resend, Cancel or Back. It never clicks on a bank's or payment company's site, or on a page that says it pays or transfers money (a best effort, by the site's name and the page's words).
- Problems are written to `receiver/data/mailcode.log`; codes, email text and site names are never logged.
- To take access back: remove the mailbox in the settings. For Outlook also Microsoft account → Privacy → Apps and services; for Gmail delete the app password in your Google account.

## Limits

- Finding the code is pattern matching (`receiver/src/mailcode/extract.py`). It handles digits, letters and mixed codes, but unusual emails can be missed; then no code is shown, and the popup lists the emails of the last 10 minutes so you can copy it by hand.
- Codes older than 10 minutes are never returned. A code older than 3 minutes is only returned when nothing newer arrives while waiting; the popup shows one from the open site at once, and keeps looking. Both are settings in `receiver/data/config.json`.
- A code box inside an embedded frame is filled when the email comes from the frame's own site. In a frame Sec-Mail needs a real code box; it does not go by the page's wording there.
- **Codes for other programs** needs the icon near the clock to be running, and makes Sec-Mail look at your mailboxes every 10 seconds all day instead of only when a page asks.
- **Restarting after an update** goes by the version number in `receiver/pyproject.toml` and takes up to a minute. It waits while a page wants a code, a sign-in is open or Sec-Mail is paused. The menu-bar icon on a Mac does not restart itself.
- **Ctrl+Alt+O** (type the newest code into a program) is Windows only and needs the icon near the clock. Sec-Mail cannot check that a program belongs to the sender, as it does for a website, so the notice names the sender and Enter is left to you. A code a web page was already given is not typed. Programs that run as administrator do not accept it; click the notice to copy the code instead.
- Windows and macOS; Chrome, Edge, Firefox and Zen. Other browsers built on Chrome or Firefox should work but are not tested. Not Safari.
- In Firefox an add-on that Mozilla has not signed is forgotten when the browser closes. See "In Firefox" below.

## On a Mac

The same service and extension, with the Mac's own ways for the rest
(`receiver/src/mailcode/mac.py`):

| | Windows | Mac |
|---|---|---|
| Installer | `Install.cmd` | `Install.command` |
| Starts at login | a shortcut in the Startup folder | a launch agent, `~/Library/LaunchAgents/com.mailcode.menubar.plist` |
| The small icon | near the clock (`tray.py`) | in the menu bar (`menubar.py`) |
| Saved sign-ins | encrypted by Windows for your account | encrypted with a key in your login Keychain (item "Sec-Mail") |
| Helper for the browser | registered in the registry | a file in each browser's `NativeMessagingHosts` folder |

Python 3.11 or newer is needed; the one that comes with a Mac's developer
tools is older, so the installer looks for one from python.org or Homebrew.
On a Mac a notice for a code cannot be clicked to copy it; use **Copy the
newest code** in the menu-bar icon.

## In Firefox

Firefox, and the browsers built on it (Zen, LibreWolf, Waterfox, Floorp), run
the same extension with a few lines of its manifest written differently: the
background script is a page instead of a service worker, the extension has a
fixed ID (`mailcode@fahad-cahn.github.io`), and Firefox is told not to turn
the calls to the service on this computer into `https`. The installer makes
that copy, `extension-firefox`, from the `extension` folder
(`python -m mailcode.firefox`). Do not edit the copy; it is made again every
time the installer runs.

Two more things differ:

- **The extension's address.** In Chrome the address of the extension's pages
  follows from its folder, so the service knows it beforehand. In Firefox it
  is random for every Firefox profile. The helper writes the address down the
  first time the extension asks it something
  (`receiver/data/native/firefox-origins.json`), and the service listens to
  the addresses on that list. Firefox itself only lets Sec-Mail's extension
  reach the helper.
- **Staying installed.** Firefox keeps an unsigned add-on only until it
  closes. `.github/workflows/firefox-sign.yml` has Mozilla sign each release
  and attaches `mailcode-firefox.xpi` to it, once the repository owner has
  put two keys from their Mozilla account into the repository's secrets (the
  file says which). Signing is free.

The Firefox version is tested in a real, hidden Firefox:

```powershell
powershell -ExecutionPolicy Bypass -File tests\browser\run.ps1 firefox
```

Set `MAILCODE_FIREFOX` to another program (for example `zen.exe`) to test a
browser built on Firefox.

## Staying up to date

Sec-Mail does this itself (`receiver/src/mailcode/updater.py`):

1. A push to `main` runs the tests on GitHub. When they pass, GitHub moves the `ready`
   branch to that version. Raise the version in `extension/manifest.json` and
   `receiver/pyproject.toml` with every change, or nothing restarts.
2. Once a day, or when **Update** is clicked, the service fetches `ready` with Git, using
   the GitHub sign-in on this computer. After trouble it tries again in an hour.
3. It starts the new version from a temporary folder first. Only if that works are the
   files changed, and never while a page waits for a code or files were changed by hand.
4. The service, the icon and the extension restart themselves. If the new service does not
   answer within a minute, the old version comes back.

It does not run the installer again. A change to what the installer sets up still needs
that by hand. A folder that came from a ZIP cannot update itself.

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
touch your own Sec-Mail service or mailboxes:

```powershell
powershell -ExecutionPolicy Bypass -File tests\browser\run.ps1           # everything, about 3 minutes
powershell -ExecutionPolicy Bypass -File tests\browser\run.ps1 update    # the extension updating itself
powershell -ExecutionPolicy Bypass -File tests\browser\run.ps1 shots     # dark-mode screenshots
powershell -ExecutionPolicy Bypass -File tests\browser\run.ps1 demo      # records the README clip; then: python scripts\make_demo.py
```

The service tests also run on GitHub after every change (`.github/workflows/tests.yml`).
