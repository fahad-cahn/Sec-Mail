# Security

Mailcode reads your email to find sign-in codes. That deserves a plain answer
to three questions: what can it reach, where does it keep things, and what do
you do if you find a problem.

Mailcode is an early project by one person. It has not been reviewed by
security experts. Decide with that in mind.

## What Mailcode can reach

| What | How much |
|---|---|
| **Outlook mail** | Read only. Microsoft itself limits Mailcode to reading (`Mail.Read`). It cannot send, delete or change mail. |
| **Gmail, signed in the normal Google way** | Read only (`gmail.readonly`). |
| **Gmail or any mailbox added with an app password** | An app password could do more than read. Mailcode only reads, and opens the mailbox in read-only mode. You are trusting Mailcode's code on this point. |
| **Web pages** | The extension runs on every page so it can spot code boxes. It looks at the page's input boxes and the words around them. It does not read what you type, your passwords, or the rest of the page. |
| **The internet** | Mailcode talks to your mail provider to read your own mail. Once a day it fetches a version number from GitHub (you can turn this off). Nothing else. There is no Mailcode server. |

Only emails from the last 10 minutes are looked at, and only to find a code or
a verify link. When no code is found, the Mailcode popup shows you those emails
(sender, subject and the first part of the text). Web pages cannot see them.

## Where things are kept

Everything stays on your computer.

| What | Where | Protected how |
|---|---|---|
| Mailbox sign-ins (Google, Microsoft) and app passwords | `receiver/data/` in the Mailcode folder | Encrypted. On Windows with Windows' own protection for your Windows account; on a Mac with a key kept in your login Keychain. Copied to another computer or read by another user, the files are useless |
| The secret that lets the extension talk to the service | `receiver/data/config.json` and the extension's storage | Never leaves the computer |
| Codes | In memory only | Never written to disk |
| Emails | Not kept | Read, searched for a code, and dropped |
| History (which sites, when) | The extension's storage in your browser | The codes themselves are never saved |
| The log (`receiver/data/mailcode.log`) | `receiver/data/` | Holds errors only. No codes, no email text, no site names |

A program running as you on this computer can still ask Windows (or, on a
Mac, the Keychain) to decrypt those files, as it could for anything else of
yours. Do not put the Mailcode
folder on a shared drive.

## How a code is kept away from the wrong page

- A code is **typed into a page only when the email comes from that page's own
  site**, or from a sender you chose to trust for that site.
- From any other sender the code is only **shown**, with a warning that names
  the sender. It is shown inside a sealed part of the page that the page's own
  scripts cannot read.
- A verify or sign-in **link is never opened by itself**. You see where it goes
  and click. A link from a sender that is not the page's own site is not even
  offered on the page; it is only in the Mailcode popup, if you go looking.
- The service only listens on this computer (`127.0.0.1`), asks for a secret
  on every request, refuses requests that come from websites, and, once
  installed, only answers the Mailcode extension itself, not other extensions.
- In Firefox the extension's address is different on every computer, so the
  service cannot know it beforehand. It listens to the addresses the helper
  wrote down, and Firefox only lets the Mailcode extension reach the helper.
- **Press the button for me** (off unless you switch it on) only clicks when
  the code came from the page's own site and there is exactly one button it
  could be.

- **Ctrl+Alt+O** types a code into a program outside the browser only when you
  press it, only while that window stays in front, and never presses Enter.

## Known weak points

- An app password allows more than reading. See above.
- Deciding whether an email "comes from the site" compares domain names. A
  site that sends its codes from another company's domain is not matched, and
  you are asked instead.
- The browser extension is loaded in Developer mode, so the browser does not
  check it the way it checks extensions from a store.
- **Show codes for other programs** (off unless you switch it on) puts codes in
  a Windows notice, where anyone looking at your screen can read them, and
  makes Mailcode look at your mailboxes every 10 seconds all the time.
- **Ctrl+Alt+O** cannot check that a program really belongs to the sender of the
  code. The notice names the sender; look at it before you press Enter.
- The extension's secret for talking to the service sits in the browser's
  storage for the extension. Another program running as you could read it.

## What has been checked

The code was gone through once for the usual problems (who may call the
service, what a web page can make Mailcode do, how links and codes are handed
over, how sign-ins are stored), and the points above were tightened as a
result. That is the project checking itself. It is **not** an independent
security audit, and nobody outside the project has reviewed it.

## Taking access back

- **Remove a mailbox** in Mailcode's settings. For Gmail this also takes the
  permission back at Google.
- **Outlook:** Microsoft account → Privacy → Apps and services → remove Mailcode.
- **Gmail app password:** Google account → Security → App passwords → delete it.
- **Everything:** double-click `Uninstall.cmd` (on a Mac, run `Uninstall.command`). On a Mac this also removes Mailcode's key from the Keychain.

## Reporting a security problem

Please do not open a public issue for a security problem. Use GitHub's
**private** report instead: on the project page, open the **Security** tab and
click **Report a vulnerability**.

Say what you found and how to see it happen. You will get an answer as soon as
the maintainer can manage; this is a spare-time project.
