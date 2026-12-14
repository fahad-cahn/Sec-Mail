# Mailcode

**Mailcode types in the codes that websites email you, so you never have to open your inbox to sign in.**

You sign in somewhere, the site says "we sent a code to your email", and a few
seconds later the code is in the box. It works for verify links too.

![The Mailcode popup showing a code](docs/images/popup.png)

- Works in **Chrome** and **Edge** on **Windows**.
- Works with **Gmail**, **Outlook / Hotmail / Live**, and other mail providers.
- Everything runs **on your own computer**. Your mail is not sent anywhere.
- It can only **read** mail. It can never send or delete anything.

> Mailcode is an early version made by one person. It works, but it has not been
> checked by security experts. Use it at your own risk.

## Download and install

You need a Windows computer with Chrome or Edge. It takes about five minutes.

### 1. Download

1. On this page, click the green **Code** button, then **Download ZIP**.
2. Unzip it into a folder you will keep, for example `C:\Mailcode`.
   Do not leave it in Downloads: if you move or delete the folder later,
   Mailcode stops working.

### 2. Install

Open the folder and double-click **`Install.cmd`**.

- If Windows shows a blue "Windows protected your PC" box, click **More info**
  and then **Run anyway**.
- If Python is not on your computer, the installer asks to install it for you.
  Type `Y` and press Enter.
- When it finishes, it opens your browser's extensions page.

### 3. Add the extension to your browser

On the extensions page that opened:

1. Turn on **Developer mode** (the switch at the top right).
2. Click **Load unpacked**.
3. Paste the folder path with **Ctrl+V** (the installer copied it for you) and
   click **Select Folder**.

The Mailcode settings page opens.

### 4. Add your mailbox

Click **Add mailbox** and choose where your sign-in codes arrive:

![Choosing a mailbox](docs/images/add-mailbox.png)

- **Outlook, Hotmail or Live:** sign in on Microsoft's page. One click.
- **Gmail:** you make an "app password" in your Google account and paste it.
  The form explains each step and links to the right Google page. Your Google
  account needs 2-Step Verification turned on.
- **Another email provider** (iCloud, Yahoo, work or school mail): the same
  idea, with an app password from that provider.

That's it. You are done.

A **welcome page** walks you through these last steps with green ticks, and
ends with a **practice page**: a pretend sign-in with a pretend code, so you
can watch Mailcode fill one in before you need it for real.

## How to use it

Just sign in to websites as you always do.

1. A site says it emailed you a code.
2. Wait a few seconds. Mailcode finds the email and types the code in.
3. If it cannot type it in, a small card at the top right of the page shows the
   code for 30 seconds with a **Copy** button.

If the email has a **verify link** instead of a code, the card shows
**Verify email** and **Copy link**. Mailcode never opens a link by itself.

If nothing happens on its own, you can:

- click the small red Mailcode button next to the code box,
- press **Alt+Shift+O**, or
- click the Mailcode icon in the browser's toolbar to see the newest code.

### Settings

Click the Mailcode icon, then the settings icon.

![The settings page](docs/images/settings.png)

- **Overview:** see that Mailcode is running, and start or stop it.
- **Mailboxes:** add a mailbox, or remove one (click Remove twice).
- **Sign-in pages:** turn automatic filling on or off, change the shortcut.
- **Trusted senders:** sites that send their codes from another address.
- **History:** which sites Mailcode helped you sign in to. The codes
  themselves are never saved.
- **Advanced:** start with Windows, light or dark theme, and whether to be told
  about new versions.

### Good to know

- Mailcode starts by itself when you turn on your computer. A small red
  Mailcode icon near the clock shows it is running; right-click it for Start,
  Stop and Settings.
- If a mailbox stops working (for example its sign-in ran out), the Mailcode
  icon in the browser gets a **!** mark. Open the settings and click
  **Sign in again** next to that mailbox.
- When a newer version is on GitHub, the settings page tells you. Mailcode
  looks once a day and only fetches the version number; you can turn this off.
- It only types a code into the website that sent it. If the email comes from
  someone else, it shows the code with a warning and lets you decide.
- It only looks at emails from the last 10 minutes.
- If you move the Mailcode folder, double-click `Install.cmd` again and load
  the extension again.

### Remove it

1. Remove the extension on the browser's extensions page.
2. In the Mailcode folder, hold Shift, right-click an empty spot, choose
   "Open PowerShell window here" and run:
   `powershell -ExecutionPolicy Bypass -File install.ps1 -Uninstall`
3. Delete the folder.

---

## For the curious: how it works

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

### What gets filled in, and when

| The email's sender is… | By itself | When you ask |
|---|---|---|
| on the same domain as the page, code under 3 minutes old | filled in | filled in and copied |
| on the same domain, older code | nothing | filled in and copied |
| anyone else, email arrived while the page was waiting | shown with a warning, not filled in | shown with a warning and copied, not filled in |
| anyone else, older email | nothing | shown with a warning and copied, not filled in |

Some sites send their codes from another domain. The warning card has an
**Always fill from … here** button for that: it trusts that sender for that one
site. Trusted senders are listed, and can be removed, in the settings.

### How each kind of mailbox signs in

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

### Safety

- The service listens on `127.0.0.1` only, needs a secret token on every request, and refuses requests that come from web pages.
- A code is **filled in** only when the email's sender is on the same domain as the page, or is a sender you trusted for that site. Otherwise it is only shown, with a warning that names the sender, so a look-alike page is not handed a real code.
- The extension runs on every page so it can spot code boxes. It only looks at the page's input fields. Its own button and card sit in a sealed part of the page that the page's scripts cannot read, so a code that is shown but not filled in stays out of the page's reach.
- Mailbox access is read-only for the Google and Microsoft sign-ins (`gmail.readonly`, `Mail.Read`). A mailbox added with an app password is opened read-only too, but the password itself would allow more, so it is saved encrypted with Windows' own protection for your user account.
- Everything private is in `receiver/data/` (never uploaded): the token and the mailbox sign-ins. Anyone who can use your Windows account can read your mail through that folder, so keep it on your own computer.
- Problems are written to `receiver/data/mailcode.log`; codes, email text and site names are never logged.
- To take access back: remove the mailbox in the settings. For Outlook also Microsoft account → Privacy → Apps and services; for Gmail delete the app password in your Google account.

### Limits

- Finding the code is pattern matching (`receiver/src/mailcode/extract.py`). It handles digits, letters and mixed codes, but unusual emails can be missed; then no code is shown and you copy it by hand.
- Codes older than 10 minutes are never returned. A code older than 3 minutes is only returned when nothing newer arrives while waiting. Both are settings in `receiver/data/config.json`.
- Code boxes inside embedded frames (a sign-in box loaded from another address) are not detected.
- Windows only; Chrome and Edge only.

### Staying up to date

Download the new ZIP, unzip it over the same folder, and run `Install.cmd`
again. The extension notices the newer files and reloads itself within a
minute; your mailboxes and settings are kept.

### Tests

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

## Licence

MIT. See [LICENSE](LICENSE).
