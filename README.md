# Sec-Mail

**Sec-Mail types in the codes that websites email you.**

A website says "we sent a code to your email". You wait a few seconds. The code
is in the box. You never open your inbox.

![A pretend shop emails a code and Sec-Mail types it in](docs/images/demo.gif)

*A pretend shop, recorded for real: nobody touches the code box.*

![Sec-Mail showing a code](docs/images/popup.png)

- Works in **Chrome**, **Edge**, **Firefox** and **Zen**, on **Windows** and **Mac**.
- Works with **Gmail**, **Outlook** and other email.
- Runs on **your own computer**. Your email is not sent anywhere.
- It can only **read** email. It cannot send or delete anything.

> Sec-Mail is new and made by one person. It works, but experts have not
> checked it yet. Read [SECURITY.md](SECURITY.md) to see what it can reach.

## Get it

**Have Claude Code or Codex?** Let it do the work: see [INSTALL.md](INSTALL.md).

**1. Download.** With [Git](https://git-scm.com/downloads) installed, open a terminal
and type this. It asks you to sign in to GitHub the first time.

```text
git clone https://github.com/fahad-cahn/Sec-Mail.git
```

Installed this way, Sec-Mail updates itself. (A ZIP from the green **Code** button works
too, but then you have to download every new version yourself.)

**2. Install.** Open the folder and double-click **`Install.cmd`**.
(On a Mac, see [On a Mac](#on-a-mac) below.)

- Windows may show a blue box. Click **More info**, then **Run anyway**.
- If it asks to install Python, type `Y` and press Enter.

**3. Add it to your browser.** A browser page opens. On it:

1. Turn on **Developer mode** (top right).
2. Click **Load unpacked**.
3. Press **Ctrl+V** to paste the folder, then click **Select Folder**.
   (On a Mac: press **Cmd+Shift+G**, then **Cmd+V**, then **Enter**, then
   click **Select**.)

**4. Add your email.** A welcome page opens. Click **Add mailbox** and pick
Gmail, Outlook or another one.

![Picking a mailbox](docs/images/add-mailbox.png)

That is all. The next time a website emails you a code, Sec-Mail types it in.

### On a Mac

Step 2 is different on a Mac. The rest is the same.

First move the Sec-Mail folder out of Downloads, Desktop or Documents, into your
home folder (in Finder: Go > Home). macOS can block programs that start at login
from those three folders, and the installer stops if it is there.

1. Open the **Terminal** app (press Cmd+Space, type `Terminal`, press Enter).
2. Type `bash` and a space. Do not press Enter yet.
3. Drag the file **`Install.command`** from the Sec-Mail folder into the
   Terminal window. Now press **Enter**.

If it says Python is missing, it opens the page to download it. Install
Python, then do the three steps again.

Your Mac may say that a background item was added, and may ask to use your
Keychain. Both are Sec-Mail: it starts when you log in, and it keeps the key
to your saved sign-ins in the Keychain.

On a Mac, the small purple Sec-Mail icon is in the **menu bar** at the top right,
not near the clock. To remove Sec-Mail, do the same three steps with
**`Uninstall.command`**.

The Mac version is new. It was tested on a Mac in the cloud, not yet on many
real ones. If something is off, please tell us.

### In Firefox or Zen

Do steps 1 and 2 above first. Then, instead of step 3:

1. Type `about:debugging` in the address bar and press Enter.
2. Click **This Firefox** on the left (in Zen it says **This Zen**).
3. Click **Load Temporary Add-on…**
4. Open the folder **`extension-firefox`** inside the Sec-Mail folder and
   choose the file **`manifest.json`**.

**Good to know:** added this way, Firefox forgets Sec-Mail every time you
close the browser, and you do these four steps again. Firefox only keeps an
add-on for good when Mozilla has signed it. When a signed file named
`mailcode-firefox.xpi` is on the
[releases page](https://github.com/fahad-cahn/Sec-Mail/releases), use that
instead: drag it into the Firefox window and click **Add**. It stays.

Other browsers built on Firefox (LibreWolf, Waterfox, Floorp) should work the
same way. Other browsers built on Chrome (Brave, Vivaldi, Opera) should work
like Chrome. Those have not been tested yet.

## Use it

Sign in to websites like you always do.

1. The website says it emailed you a code.
2. Wait a few seconds.
3. Sec-Mail types the code in.

Sometimes Sec-Mail shows the code in a small card at the top right instead of
typing it. Click **Copy** and paste it yourself.

If the email has a **link** instead of a code, the card shows a
**Verify email** button and a **Copy link** button.

**Nothing happened?** Try one of these:

- Click the small Sec-Mail button next to the code box.
- Press **Alt+Shift+O**.
- Click the Sec-Mail icon at the top of your browser.

## Change things

Click the Sec-Mail icon at the top of your browser.

- **Settings** (the icon at the top right): add or remove email, stop or start
  Sec-Mail, get a new version right away, and pick light or dark.
- **Press Verify for me** (in the settings): Sec-Mail also clicks the
  page's Verify button, so you click nothing at all.

![The settings](docs/images/settings.png)

There is also a small purple Sec-Mail icon near the clock. Right-click it to
start, stop or pause Sec-Mail for an hour.

**A code for a program that is not in your browser?** Click into its code box
and press **Ctrl+Alt+O** (Windows only): Sec-Mail types the newest code there.
Look at the notice to see who sent it, then press Enter yourself. Or right-click
that icon and choose **Copy the newest code**. Sec-Mail can also show such codes by
itself: switch on **Codes for other programs** in the settings.

## Good to know

- Sec-Mail starts by itself when you turn on your computer.
- It only types a code into the website that sent it.
- It only looks at emails from the last 10 minutes.
- A **!** on the Sec-Mail icon means an email account needs you to sign in
  again. Open the settings and click **Sign in again**.
- If you move the Sec-Mail folder, double-click `Install.cmd` (or `Install.command`) again,
  then on your browser's extensions page **Remove** Sec-Mail and **Load unpacked** from the
  new place. The browser sees it as a new extension, so its own settings start over; your
  mailboxes stay.

## Remove it

Double-click **`Uninstall.cmd`**. Then remove Sec-Mail on your browser's
extensions page and delete the folder.

## More

- [What's new](CHANGELOG.md): what changed in each version.
- [How Sec-Mail works](docs/HOW-IT-WORKS.md): the details, for the curious.
- [Security](SECURITY.md): what Sec-Mail can reach and where things are kept.
- [Licence](LICENSE): MIT. Free to use and change.
  The typeface, [Figtree](extension/fonts/LICENSE.txt), has its own open licence (OFL 1.1).
