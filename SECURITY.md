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
a verify link.

## Where things are kept

Everything stays on your computer.

| What | Where | Protected how |
|---|---|---|
| Mailbox sign-ins (Google, Microsoft) | `receiver/data/` in the Mailcode folder | Files only your Windows account should be able to read |
| App passwords | `receiver/data/` | Encrypted with Windows' own protection for your Windows account |
| The secret that lets the extension talk to the service | `receiver/data/config.json` and the extension's storage | Never leaves the computer |
| Codes | In memory only | Never written to disk |
| Emails | Not kept | Read, searched for a code, and dropped |
| History (which sites, when) | The extension's storage in your browser | The codes themselves are never saved |
| The log (`receiver/data/mailcode.log`) | `receiver/data/` | Holds errors only. No codes, no email text, no site names |

Anyone who can use your Windows account can read `receiver/data/`, and with it
your mail. Do not put the Mailcode folder on a shared drive.

## How a code is kept away from the wrong page

- A code is **typed into a page only when the email comes from that page's own
  site**, or from a sender you chose to trust for that site.
- From any other sender the code is only **shown**, with a warning that names
  the sender. It is shown inside a sealed part of the page that the page's own
  scripts cannot read.
- A verify or sign-in **link is never opened by itself**. You see where it goes
  and click.
- The service only listens on this computer (`127.0.0.1`), asks for a secret
  on every request, and refuses requests that come from websites.

## Known weak points

- An app password allows more than reading. See above.
- Deciding whether an email "comes from the site" compares domain names. A
  site that sends its codes from another company's domain is not matched, and
  you are asked instead.
- The browser extension is loaded in Developer mode, so the browser does not
  check it the way it checks extensions from a store.

## Taking access back

- **Remove a mailbox** in Mailcode's settings. For Gmail this also takes the
  permission back at Google.
- **Outlook:** Microsoft account → Privacy → Apps and services → remove Mailcode.
- **Gmail app password:** Google account → Security → App passwords → delete it.
- **Everything:** double-click `Uninstall.cmd`.

## Reporting a security problem

Please do not open a public issue for a security problem. Use GitHub's
**private** report instead: on the project page, open the **Security** tab and
click **Report a vulnerability**.

Say what you found and how to see it happen. You will get an answer as soon as
the maintainer can manage; this is a spare-time project.
