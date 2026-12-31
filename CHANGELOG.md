# What's new

The newest version is at the top.

## 2.0.7

- A new link to verify an email, sign in, or set or reset a password now shows on the page by
  itself whenever that site is in front, whatever the page says. The card
  shows the site's icon, who the email is from and the mailbox it came to. It is still never opened without a click.
- A new link for any other site only puts a small dot on the Sec-Mail icon.
- For this the mailboxes are looked at every half minute while the browser is open.

## 2.0.4

- No button on more pages that ask for a code from an authenticator app: the words around
  the box are now also read when the box sits inside a component of the page.

## 2.0.3

- The popup shows the link from a "reset your password" or "set your password" email. After a
  click on "Change password" or "Forgot password?" it also appears on the page by itself.
  It is never opened without a click.
- A code of more than eight characters stays readable while it is copied.
- When a new code comes in, the one before it is the one shown under "Earlier".

## 2.0.0

- **Sec-Mail updates itself.** It looks for a new version once a day and installs it. The
  settings have an **Update** button to do it right away. A version goes out only after its
  tests passed on GitHub, is tried first, and is taken back if it does not start. This works
  when Sec-Mail was installed with Git. The old notice could not see a private repository.
- **The settings are two pages now**, Mailboxes and Settings, instead of six. Gone are the
  Overview, "Check everything", the shortcut row and the switches for the button and for
  new versions. Trusted senders and sites with their own rule show only when there are any.
- Sec-Mail no longer keeps a history of the sites it helped with.
- "Connect by hand" is hidden while Sec-Mail is connected. It shows under Settings
  only when connecting fails.
- The popup is clearer while it waits: a light walks along the code boxes, and the ring
  round the envelope shows how much of the 30 seconds is left.
- The popup has no "Copy" and "Next" buttons any more. A click on the code copies it
  and types it into the page, so "Fill in on this page" is gone too. The popup keeps
  looking for a newer code as long as it is open. A new one takes the place of the old
  one, which moves to "Earlier". Only the last earlier one is listed.
- The popup shows a code that is a few minutes old at once. It used to say "Waiting" for
  30 seconds first.
- Deleted the code? A click on the button next to the box types it in again. With the code
  still in the box, a click waits for a new one, as before.
- The button reacts at once, also while Sec-Mail is already waiting for the email. When no
  email comes, no card says so any more; it still does when something is wrong.
- "On this site", "Pause for an hour" and "Report a problem" are gone from the popup.
  Pausing is still in the icon near the clock.
- The popup shows which mailbox a code came to with its icon and name.
- The popup is smaller and quieter: no site name, "Matches this site", "Copied" or "Code field found".
  It still warns when a code comes from a different sender.

## 1.5.7

- **Mailcode is now called Sec-Mail.** Your mailboxes, settings and history stay as
  they are. The GitHub page has the new name too; the program files keep the old one.
- The Overview says what is wrong when something is, and nothing more when all is well.
- Adding Gmail opens Google's app password page in a new tab while the form waits.
  Signing in on Google's page is still there, as the link at the bottom.
- Gmail and Outlook mailboxes show their own icon, and a mailbox can have a name,
  such as "Work". A row shows only the name and the address, with a small key when an
  app password is used. Point at one in the list and click the pencil to change it.
- The form for an app password is much shorter.
- The welcome page has two steps instead of three, and says when Sec-Mail is ready.
  The practice page is gone.
- INSTALL.md: how to install Sec-Mail with Claude Code or Codex.
- "Check everything" answers in one line that opens and closes. It opens by itself
  only when something needs fixing, with that at the top.
- "Connect by hand" is folded away until you open it.
- "On this site" in the popup has a menu in Sec-Mail's own style (Chrome and Edge).
- Clicking the button next to a code box shows a moving outline instead of a card
  that says it is looking.
- The logo is now the Secfinity logo.
- A plainer look: one purple instead of the mixed colours, no confetti or glow, no
  tick or badge on every line, and shorter texts.

## 1.4.0

- A completely new look: the popup, settings, welcome page, practice page, and
  the button and card on websites. Black on white (or white on black in the dark
  theme), with colour only while a code is on its way or has just landed.
- A new logo: an M whose middle is an envelope's flap. It opens and closes while
  Mailcode waits for an email.
- Movement: codes land character by character, lists close up when something is
  removed, a new theme opens as a circle, and more. If your computer is set to
  show less motion, everything stays still.
- The card on websites is light or dark too, following the theme you chose.

## 1.3.1

- Mailcode's service and the icon near the clock restart by themselves when a new
  version is in the folder, as the extension already did. The new version is tried
  first; if it does not load, the running one carries on. (On a Mac the service
  does this; the menu-bar icon still needs a restart.)
- A sign-in you did not finish can be cancelled in the settings, so you can try
  again at once.

## 1.3.0

- When no code is found, the popup shows the emails of the last 10 minutes, so
  you can look for the code yourself. Click an email to read more of it.
- Windows: **Ctrl+Alt+O** types the newest code into the program in front, such
  as Steam or Discord. It never presses Enter, does nothing in a browser (there
  the extension does it, and checks the sender), and stops if you switch windows.

## 1.2.0

- Fixed: adding a Gmail or Outlook mailbox, or "Sign in again", failed at once.
- A mailbox that only lost its connection for a moment says "Trying again". It
  no longer asks you to sign in again or puts a **!** on the icon.
- Sign-in pages and emails are understood in Spanish, French, Portuguese, Italian,
  Dutch, Turkish, Polish, Russian, Arabic, Japanese, Chinese and Korean too.
- "Press the button for me" never presses on banks, payment companies, or pages
  that pay or transfer money. The code is still filled in.
- Fixed: pressing "Save and test" in the settings right after opening them could
  save the wrong address for the service.
- Fixed: a code such as ABCDE-FGHIJ or AB12-3456 could be read as only one half of it.
- More kinds of codes are found: groups joined by hyphens inside a sentence
  (AB12-CD34), small or mixed letters (x7k2p9, aB3xY9), one character at a time
  (1 2 3 4, 1-2-3-4-5-6, A B C 1 2 3), four characters (A1B2) and nine digits.

## 1.1.0

Mailcode's button now only appears where a code was really sent to you by email.

- Every code box needs proof that something was sent: the page says so, or you
  typed your email address on that site in the last 15 minutes. A box called only
  "code", "PIN" or "token" needs the page to say a code or email was **sent**;
  "enter your code" alone is not enough (gift cards and redeem pages say that too).
- Left alone now: Zoom and other meeting boxes, coupon, gift-card and
  product-key boxes, class and invite codes, parcel tracking, bank PINs, API
  tokens, codes shown on a TV or another device, codes from a phone app,
  WhatsApp, a call or a push prompt, and backup codes.
- 22 new test pages: 16 boxes that must be left alone, 6 real sign-in pages that
  must still work. docs/HOW-IT-WORKS.md explains the rule.

## 1.0.1

- A box that is only called "code" (a meeting code such as Google Meet's,
  a gift or product code) gets Mailcode's button only when the page itself
  says a code was sent to you. Boxes clearly named for one-time codes are
  unchanged.
- Meeting, join, link, licence, order and similar boxes are never taken for
  code boxes.

## 1.0.0

Mailcode's first full release: it runs on Windows and Mac, in Chrome, Edge,
Firefox and Zen, with Gmail, Outlook and any IMAP mailbox. Everything found in
the December 2026 review is now fixed (0.16.0, 0.16.1 and this release).

- A mailbox added with `python -m mailcode.signin` while Mailcode is running
  is picked up within seconds, and no longer lost at the next settings change.
- Running the installer again works without internet when nothing new needs
  installing (after moving the folder, for example).
- A service that runs for weeks no longer keeps every email it has seen in memory.
- Mac: removing Mailcode also removes its Keychain key when the Python
  environment is already gone, and the empty browser folders it made.
- Tests: the Firefox test closes every Firefox process it started.

## 0.16.1

- Code boxes for codes that never come by email are left alone: an
  authenticator app (Google or Microsoft Authenticator, Authy), a text message,
  a security key, backup codes. A page that offers both email and an app still
  gets Mailcode's help.

## 0.16.0

A clean-up round after a full review of the service, the extension and the installers.

**Safer**
- A card's security code (CVV), at a shop or in a password manager such as
  Vaultwarden or Bitwarden, is no longer taken for a code box.
- Two sites under one country ending (bank.co.kr and evil.co.kr) no longer count
  as the same site.
- A page cannot hide Mailcode's card to trick a click on "Always fill from …";
  that click now only saves the choice.
- The popup's Fill never types into an advert or widget frame from another site.
- "Press the button for me" only presses a button whose label says so.

**Fewer misses**
- Codes written as 4829-1376, 1234 5678, 48 29 13 or one digit per box are read whole.
- Request, device and account numbers in alert emails are no longer taken for codes.
- App-password mailboxes no longer miss a new email when you read another on your phone.
- With "watch all the time" on, a code is looked for the moment a page waits, not up to 10 s later.

**Steadier**
- Settings and sign-ins are saved in one step, so a cut-off save cannot break them.
- No internet: the mailbox says "could not reach Gmail/Outlook" instead of
  "sign in again", and the log is not flooded.
- A refused app password is not retried every 5 seconds (which could lock the mailbox).
- Stopping Mailcode from the tray or menu bar sticks: a page no longer starts it again.
- When the service is not running, pages ask again every 5 s, not every 0.3 s.
- The settings page keeps the mailbox list current while it is open.

**Install**
- Folders with accents or % in their name work on Windows.
- A Python environment whose Python was uninstalled is built again.
- On a Mac, the installer says so if the folder is in Downloads, Desktop or Documents.
- The README explains what to do after moving the folder.

## 0.15.1

- **Fixed:** a Gmail mailbox added with an app password stopped seeing new
  emails a moment after Mailcode started, so its codes were never filled in.

## 0.15

- **Firefox and Zen.** Mailcode now runs in Firefox and in browsers built on
  it. The README says how to add it ("In Firefox or Zen"). Until Mozilla has
  signed Mailcode, Firefox forgets it when the browser closes.

## 0.14

- **Mailcode for Mac.** Chrome and Edge on a Mac, with an icon in the menu
  bar, starting when you log in, and saved sign-ins protected by the Keychain.
  Install with `Install.command`; the README says how.
- On every computer, the service starts a little faster.

## 0.13

**New**

- **Codes for other programs.** Right-click the Mailcode icon near the clock
  and choose **Copy the newest code**. Or switch on **Show codes for other
  programs** in the settings: when a desktop program or game emails you a
  code, a Windows notice shows it, and a click copies it.
- **Press the button for me.** A new switch: after filling in a code, Mailcode
  can also click the page's Verify or Continue button.
- **Sign-in boxes inside frames.** Some sites load their sign-in box from
  another address. Mailcode now fills those too.
- **Check everything.** A button in the settings that looks at each part of
  Mailcode and says in plain words what needs fixing.
- The icon near the clock starts Mailcode again if it ever stops by accident.

**Safer**

- Saved Google and Microsoft sign-ins are now encrypted on disk, like app
  passwords already were.
- The service only listens to the Mailcode extension itself, not to any other
  extension.
- A verify link from a sender that is not the page's own site is no longer
  offered by itself. You can still open it from the Mailcode popup.

## 0.12

- **Much faster.** Each mailbox is checked on its own, so a slow one no longer
  holds up a fast one. A code is typed in about a second after its email lands.
- **The right code for the right address.** Two tabs signing in to the same
  site with two email addresses each get their own code.

## 0.11

- **On this site:** let Mailcode fill in by itself, ask first, or stay off.
- **Pause for an hour**, from the popup or the icon near the clock.
- **Report a problem:** copies a short summary with no codes or email text.
- `Uninstall.cmd`, a security page, and a shorter README.

## 0.10

- A welcome guide with a practice page.
- A **!** on the icon when a mailbox needs signing in to again, with a
  **Sign in again** button in the settings.
- A notice when a newer version is on GitHub.
- The icon near the clock, a history page, and a light or dark theme.

## 0.9

- The red look, a settings page with a sidebar, and **Add mailbox** with a
  clear choice of Gmail, Outlook or another provider.

## 0.8

- Gmail with an app password, and any other mailbox that speaks IMAP.
- Outlook sign-in that works for everyone.

## 0.7

- `Install.cmd`: one double-click sets everything up, and the extension
  connects to the service by itself.
- Start and Stop, and adding or removing mailboxes, from the settings page.

## 0.1 to 0.6

- The first versions: finding codes in Gmail and Outlook, filling them in,
  the popup, verify links, and the extension updating itself.
