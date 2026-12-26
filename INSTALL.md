# Install Sec-Mail

Sec-Mail types in the sign-in codes that websites email you. It runs on your own
computer and only reads your email.

There are two parts here: a short one for **you**, and one for **Claude or Codex**,
which does most of the work.

## For you

**Before you start**

- You need **Chrome** or **Edge**, on Windows or a Mac.
- This project is private. Fahad has to give your GitHub account access first.
  Accept the invitation that GitHub emails you.

**1. Give this to Claude Code or Codex.** Open it on your computer (not the website)
and paste:

```text
Install Sec-Mail on this computer for me.
1. Clone https://github.com/fahad-cahn/Sec-Mail (it is private; use my GitHub
   sign-in) into a folder named Sec-Mail in my home folder.
2. Read INSTALL.md in it and follow the part "For Claude or Codex".
Tell me in simple words when it is my turn to click something.
```

**2. Add it to your browser.** A browser only lets you do this yourself:

1. Open `chrome://extensions` (in Edge: `edge://extensions`).
2. Turn on **Developer mode**.
3. Click **Load unpacked** and choose the folder **`extension`** inside `Sec-Mail`.

**3. Add your email.** A welcome page opens. Click **Add mailbox**.

- **Gmail:** Google's app password page opens. Type `Sec-Mail`, click **Create**, and
  paste the 16 letters into Sec-Mail. Google only offers this when 2-Step
  Verification is on.
- **Outlook or Hotmail:** sign in on Microsoft's page.

When it says **Sec-Mail is ready**, you are done. Next time a website emails you a
code, wait a few seconds and it is typed in.

**Keep your app password to yourself.** Paste it only into Sec-Mail, never into a chat
with Claude or Codex, and do not send it to anyone.

**To update later**, paste this:

```text
Update Sec-Mail: follow "Update" in INSTALL.md in my Sec-Mail folder.
```

**No Claude or Codex?** The [README](README.md#get-it) has the steps by hand.

---

## For Claude or Codex

You are installing Sec-Mail for the person you are talking to. They may not be
technical: use short, plain sentences. No step needs administrator rights.

### Rules

- Never ask for, read or type a password, an app password or a code. The person enters
  those themself, in the browser.
- Do not open or print files in `receiver/data`. Saved sign-ins are kept there.
- Do not change Sec-Mail's code to get past an error. Report the error instead.
- Do not move or rename the folder after installing. The browser finds the extension by
  its path.

### 1. Get the files

Skip this if you are already in the folder. Clone into the home folder. On a Mac,
never use Downloads, Desktop or Documents: the installer refuses those.

```text
gh repo clone fahad-cahn/Sec-Mail Sec-Mail
```

Without `gh`, use `git clone https://github.com/fahad-cahn/Sec-Mail.git`. "Repository not
found" means that this GitHub account has no access yet, or that another account is
signed in. The person should ask Fahad for access and accept the invitation.

### 2. Check Python

It needs Python 3.11 or newer. Install it before running the installer, which would
otherwise stop to ask a question you cannot answer. Ask the person first.

- Windows: `winget install --exact --id Python.Python.3.13 --scope user --accept-package-agreements --accept-source-agreements`
- Mac: `brew install python@3.13`, or the installer from <https://www.python.org/downloads/macos/>

On Windows, a `python` inside `WindowsApps` is not Python; it only opens the Store.

### 3. Run the installer

Run it from the Sec-Mail folder. These forms ask no questions and open no browser.

Windows:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\install.ps1 -NoBrowser
```

Mac:

```bash
bash Install.command --no-browser
```

It worked when it prints "Sec-Mail is installed and running." It sets up its own Python
environment in `receiver/.venv`, tells the browsers where its helper is, and starts
Sec-Mail now and at every login. Running it again is safe.

### 4. Check that it runs

```text
curl -s -o /dev/null -w "%{http_code}" http://127.0.0.1:8377/v1/status
```

On Windows, use `curl.exe` and `-o NUL`. **401 is the right answer**: the service is
there and refuses callers without its key. No answer means that it is not running; look
at the end of `receiver/data/mailcode.log`, which holds errors only.

### 5. Hand over to the person

Give them the **full path** of the `extension` folder, then steps 2 and 3 of "For you".
You cannot do the browser step for them. Wait until they say the page shows
**Sec-Mail is ready**.

For Firefox or Zen, follow "In Firefox or Zen" in [README.md](README.md).

### If something is wrong

| What you see | What to do |
|---|---|
| The welcome page says "Start Sec-Mail" | Run step 3 again, then reload the page. |
| It is installed, but the extension cannot reach it | The folder was moved. Run step 3 again from where it is now. |
| Google shows no app passwords | Turn on 2-Step Verification for that Google account. Work and school accounts may not allow them. |
| The code is not typed in | Reload the website's tab. Then open Sec-Mail's settings: they say what is wrong. |

### Update

Sec-Mail looks for a new version once a day and installs it by itself. **Update** in its
settings does it right away. It uses the GitHub sign-in that Git has on this computer; if
the settings say that GitHub did not let this computer in, run `gh auth login` (or
`git fetch` in the Sec-Mail folder) and have the person sign in.

By hand, or from a version before 2.0: `git pull`, then run step 3 again. Mailboxes and
settings are kept. A folder that came from a ZIP cannot update itself: clone it as in
step 1 into a new folder and install from there. The mailboxes must then be added again.

### Remove

Windows: `powershell -NoProfile -ExecutionPolicy Bypass -File .\install.ps1 -Uninstall`.
Mac: `bash Uninstall.command`. It asks whether to delete the saved sign-ins too, so let
the person run it. They then remove the extension in the browser and delete the folder.
