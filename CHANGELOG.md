# What's new

The newest version is at the top.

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
