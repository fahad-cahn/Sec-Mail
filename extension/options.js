import {
  DEFAULT_ADDRESS,
  addMailbox,
  addMailboxWithPassword,
  cancelSignIn,
  checkForUpdate,
  checkProblems,
  clearHistory,
  DOWNLOAD_PAGE,
  getHistory,
  getSettings,
  getStatus,
  newerVersion,
  clock,
  pause,
  setAlwaysWatch,
  setSiteRule,
  siteRules,
  FIREFOX,
  helper,
  INSTALLER,
  onMac,
  removeMailbox,
  setAutostart,
  startService,
  stopService,
  trustedSenders,
  untrustSender,
  passing,
  updateIfChanged,
} from "./lib.js";
import { collapse, openTheme, slideTo, words } from "./motion.js";

updateIfChanged();

const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

function element(tag, className, text) {
  const made = document.createElement(tag);
  if (className) made.className = className;
  if (text !== undefined) made.textContent = text;
  return made;
}

let toastTimer;
function toast(text) {
  $("toast").hidden = true;
  void $("toast").offsetWidth; // play the entrance again
  $("toast").textContent = text;
  $("toast").hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($("toast").hidden = true), 2000);
}

// ---- The sections, one at a time ---------------------------------------------

const TABS = ["overview", "mailboxes", "pages", "trusted", "history", "advanced"];
function showTab(name) {
  const tab = TABS.includes(name) ? name : "overview";
  for (const each of TABS) $(`tab-${each}`).hidden = each !== tab;
  if (tab === "history") showHistory();
  for (const link of document.querySelectorAll(".nav a")) {
    const current = link.dataset.tab === tab;
    link.classList.toggle("current", current);
    if (current) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  markPlaces();
  // Each section's heading comes into focus word by word.
  const heading = $(`tab-${tab}`).querySelector(".tab-head h1");
  if (heading) words(heading);
}
window.addEventListener("hashchange", () => {
  showTab(location.hash.slice(1));
  scrollTo(0, 0);
});

// The line under the open section's name, and the plate behind the chosen theme.
function markPlaces() {
  const nav = document.querySelector(".nav");
  slideTo(nav, nav.querySelector(".current"));
  slideTo($("theme"), $("theme").querySelector('[aria-checked="true"]'));
}
window.addEventListener("resize", markPlaces);
document.fonts.ready.then(markPlaces);

window.addEventListener("scroll", () => document.querySelector(".top").classList.toggle("scrolled", scrollY > 8), { passive: true });
$("stage").addEventListener("click", () => {
  $("stage").classList.remove("play");
  void $("stage").offsetWidth;
  $("stage").classList.add("play");
});

// A row that stands in for an empty list.
function emptyRow(title, text) {
  const row = element("li", "empty");
  const words = element("div", "setting");
  words.append(element("strong", "", title), element("span", "muted", text));
  row.append(words);
  return row;
}

// A button that asks once more before it does something that cannot be undone:
// the first click turns it into "Remove?", the second one does it.
function confirmButton(label, action) {
  const button = element("button", "quiet", label);
  let armed;
  button.addEventListener("click", async () => {
    if (!button.classList.contains("danger")) {
      button.classList.add("danger");
      button.textContent = "Remove?";
      armed = setTimeout(() => {
        button.classList.remove("danger");
        button.textContent = label;
      }, 3500);
      return;
    }
    clearTimeout(armed);
    button.disabled = true;
    await action();
  });
  return button;
}

const avatarFor = (text) => element("span", "avatar", text[0].toUpperCase());

// ---- Status and mailboxes ------------------------------------------------------

const KINDS = {
  gmail: "Gmail · read-only sign-in",
  outlook: "Outlook · read-only sign-in",
  imap: "Signed in with an app password",
  eml_dir: "Folder of saved emails",
};
let hasHelper = false;
let pausedUntil = 0;
let running = false;
let canAdd = { gmail: false, outlook: false };

function showState(kind, title, summary) {
  $("statusCard").className = `status ${kind}`;
  // Only when it changed: this runs every few seconds.
  if ($("connectionState").textContent !== title) words($("connectionState"), title);
  $("connectionSummary").textContent = summary;
  // The corner of the sidebar stays quiet while all is well, and only speaks up when it is not.
  $("sideState").hidden = kind !== "stopped";
  $("sideState").textContent = pausedUntil ? "Paused" : running ? "Needs attention" : "Not running";
  $("sideState").className = "state caution";
  // Start and Stop need the helper; without it only the status is shown.
  $("power").hidden = (!hasHelper && !pausedUntil) || kind === "checking";
  $("power").textContent = pausedUntil ? "Resume" : running ? "Stop" : "Start";
  $("power").className = running && !pausedUntil ? "" : "primary";
}

let shownMailboxes = "";
function showMailboxes(status) {
  // This runs every few seconds; the list is only drawn again when something changed.
  const now = JSON.stringify([status.accounts, status.addresses, status.kinds, status.hosts]);
  if (now === shownMailboxes) return;
  shownMailboxes = now;
  const names = Object.entries(status.accounts);
  $("mailboxCount").hidden = !names.length;
  $("mailboxCount").textContent = names.length;
  markPlaces();
  $("tileMailboxes").textContent = names.length ? `${names.length} connected` : "None yet";
  if (!names.length) {
    $("mailboxes").replaceChildren(
      emptyRow("No mailbox yet", 'Click "Add mailbox" and choose where your sign-in codes arrive.'),
    );
    return;
  }
  $("mailboxes").replaceChildren(
    ...names.map(([name, state]) => {
      const row = element("li");
      const address = status.addresses?.[name] || name;
      const words = element("div", "setting");
      const kind = KINDS[status.kinds?.[name]] ?? "Mailbox";
      words.append(element("strong", "", address), element("span", "muted", state === "ok" ? kind : `${kind} · ${state}`));
      // A working mailbox needs no label; only one that needs attention gets one.
      const pill = element("span", "pill caution", passing(state) ? "Trying again" : "Needs attention");
      pill.hidden = state === "ok";
      // A mailbox whose sign-in ran out is fixed from here with one click.
      const again = element("button", "primary quiet", "Sign in again");
      again.hidden = state === "ok" || passing(state) || !["gmail", "outlook", "imap"].includes(status.kinds?.[name]);
      again.addEventListener("click", () => {
        const kindOfBox = status.kinds?.[name];
        if (kindOfBox === "imap") {
          const host = status.hosts?.[name] ?? "";
          $("addDialog").showModal();
          showPasswordForm(host !== "imap.gmail.com");
          $("passwordAddress").value = address;
          $("passwordHost").value = host;
          $("passwordValue").focus();
        } else {
          signIn(kindOfBox);
        }
      });
      const remove = confirmButton("Remove", async () => {
        try {
          await removeMailbox(name);
          toast(`Removed ${address}`);
          await collapse(row);
        } catch (error) {
          toast(error.message);
        }
        shownMailboxes = "";
        check();
      });
      remove.setAttribute("aria-label", `Remove ${address}`);
      row.append(avatarFor(address), words, pill, again, remove);
      return row;
    }),
  );
}

// Ask the service how things are, and show the answer everywhere it matters.
// `withHelper`: also ask the helper (which starts a small program each time);
// the regular refresh below only asks the service.
async function check(withHelper = true) {
  // First, before the slower helper: saving a form that is not filled in yet
  // would replace the service's address with the default one.
  // Not while someone is typing in the form (looked at last, right before writing).
  const settings = await getSettings();
  if (!$("connectionForm").contains(document.activeElement)) {
    $("address").value = settings.address;
    $("token").value = settings.token;
  }

  if (withHelper) {
    const info = await helper({ cmd: "info" });
    hasHelper = Boolean(info);
    $("autostartRow").hidden = !hasHelper;
    $("helperMissing").hidden = hasHelper;
    if (info) $("autostart").checked = info.autostart;
  }

  try {
    const status = await getStatus();
    running = true;
    canAdd = status.can_add ?? canAdd;
    const count = Object.keys(status.accounts).length;
    const working = Object.values(status.accounts).filter((state) => state === "ok").length;
    const mailboxes = !count
      ? "Add a mailbox to begin."
      : working === count
        ? `Watching ${count} ${count === 1 ? "mailbox" : "mailboxes"} for sign-in codes.`
        : `${working} of ${count} mailboxes connected.`;
    pausedUntil = status.paused_until || 0;
    $("alwaysWatch").checked = Boolean(status.always_watch);
    $("alwaysWatch").disabled = false;
    if (pausedUntil) showState("stopped", "Mailcode is paused", `It starts again by itself at ${clock(pausedUntil)}.`);
    else showState(count && working === count ? "running" : "stopped", count ? "Mailcode is running" : "Almost ready", mailboxes);
    showMailboxes(status);
    checkProblems(); // keep the mark on the toolbar icon in step with what is shown here
    $("signingIn").hidden = !status.signin?.running;
    $("formMessage").textContent = "";
    return status;
  } catch (error) {
    running = false;
    shownMailboxes = "";
    const stopped = (await getSettings()).paused;
    showState(
      "stopped",
      stopped ? "Mailcode is stopped" : hasHelper ? "Mailcode is not running" : "Not connected",
      stopped ? "No codes are fetched until you start it again." : error.message,
    );
    $("mailboxCount").hidden = true;
    $("tileMailboxes").textContent = "–";
    $("mailboxes").replaceChildren(emptyRow("Not available", "Mailboxes show here once Mailcode is running."));
    $("formMessage").textContent = error.message;
    $("formMessage").className = "warn";
    return null;
  }
}

$("power").addEventListener("click", async () => {
  if (pausedUntil) {
    try {
      await pause(0);
    } catch (error) {
      toast(`Mailcode could not resume: ${error.message}`);
      return;
    }
    pausedUntil = 0;
    await check();
    toast("Mailcode is running");
    return;
  }
  $("power").disabled = true;
  showState("checking", running ? "Stopping…" : "Starting…", "");
  if (running) await stopService();
  else await startService();
  $("power").disabled = false;
  const status = await check();
  toast(status ? "Mailcode is running" : "Mailcode is stopped");
});

$("autostart").addEventListener("change", async () => {
  const info = await setAutostart($("autostart").checked);
  if (info) $("autostart").checked = info.autostart;
  toast(info?.autostart ? onMac("Starts with Windows", "Starts when you log in") : onMac("Will not start with Windows", "Will not start when you log in"));
});

// ---- Adding a mailbox ----------------------------------------------------------

function showChooser() {
  $("chooser").hidden = false;
  $("passwordForm").hidden = true;
  $("passwordBack").hidden = true;
  $("addTitle").textContent = "Add a mailbox";
  // Gmail signs in with one click when a Google app is set up on this computer;
  // otherwise it goes the app-password way, which needs none.
  $("gmailHow").textContent = canAdd.gmail
    ? "Sign in on Google's page. Read-only access."
    : "Connect with an app password. Takes about a minute.";
  $("gmailPasswordLink").hidden = !canAdd.gmail;
}

function showPasswordForm(other) {
  $("chooser").hidden = true;
  $("passwordForm").hidden = false;
  $("passwordBack").hidden = false;
  $("addTitle").textContent = other ? "Another email provider" : "Gmail with an app password";
  $("gmailSteps").hidden = other;
  $("otherSteps").hidden = !other;
  $("hostRow").hidden = !other;
  $("passwordAddress").placeholder = other ? "you@example.com" : "you@gmail.com";
  $("passwordMessage").textContent = "";
  $("passwordAddress").focus();
}

$("addMailbox").addEventListener("click", () => {
  showChooser();
  $("addNote").textContent = "";
  $("addDialog").showModal();
});
$("addClose").addEventListener("click", () => $("addDialog").close());
$("passwordBack").addEventListener("click", showChooser);
$("chooseGmail").addEventListener("click", () => (canAdd.gmail ? signIn("gmail") : showPasswordForm(false)));
$("gmailPasswordLink").addEventListener("click", () => showPasswordForm(false));
$("chooseOutlook").addEventListener("click", () => signIn("outlook"));
$("chooseOther").addEventListener("click", () => showPasswordForm(true));
// A click on the dimmed area around the dialog closes it.
$("addDialog").addEventListener("click", (event) => event.target === $("addDialog") && $("addDialog").close());

// Opens the sign-in in the browser, then waits for it to finish.
async function signIn(kind) {
  $("addDialog").close();
  $("addMailbox").disabled = true;
  let note = "";
  try {
    await addMailbox(kind);
    $("signingIn").hidden = false;
    let status;
    do {
      await sleep(1200);
      status = await getStatus();
    } while (status.signin?.running);
    if (status.signin?.cancelled) toast("Sign-in cancelled");
    else if (status.signin?.error) note = status.signin.error;
    else toast(`Added ${status.addresses?.[status.signin?.added] || status.signin?.added || "the mailbox"}`);
  } catch (error) {
    note = error.message;
  }
  $("addMailbox").disabled = false;
  $("signingIn").hidden = true;
  await check();
  $("addNote").textContent = note;
}

$("cancelSignIn").addEventListener("click", async () => {
  $("cancelSignIn").disabled = true;
  try {
    await cancelSignIn();
    $("signingIn").hidden = true;
    $("addNote").textContent = "";
  } catch (error) {
    $("addNote").textContent = error.message;
  }
  $("cancelSignIn").disabled = false;
});

$("passwordForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  $("passwordSave").disabled = true;
  $("passwordMessage").textContent = "Signing in…";
  $("passwordMessage").className = "muted";
  try {
    const address = $("passwordAddress").value.trim();
    const host = $("hostRow").hidden ? "" : $("passwordHost").value.trim();
    await addMailboxWithPassword(address, $("passwordValue").value, host);
    $("passwordForm").reset();
    $("addDialog").close();
    toast(`Added ${address}`);
    await check();
  } catch (error) {
    $("passwordMessage").textContent = error.message;
    $("passwordMessage").className = "warn";
  }
  $("passwordSave").disabled = false;
});

// ---- Connecting by hand ----------------------------------------------------------

$("save").addEventListener("click", async () => {
  await chrome.storage.local.set({
    address: $("address").value.trim() || DEFAULT_ADDRESS,
    token: $("token").value.trim(),
    paused: false,
  });
  $("save").blur();
  if (await check()) toast("Connected");
});
$("reveal").addEventListener("click", () => {
  const hidden = $("token").type === "password";
  $("token").type = hidden ? "text" : "password";
  $("reveal").textContent = hidden ? "Hide" : "Show";
  $("reveal").setAttribute("aria-pressed", String(hidden));
});

// ---- Sign-in pages ---------------------------------------------------------------

// The switches save as soon as they are flipped.
for (const name of ["pageButton", "autoFill", "autoSubmit"]) {
  $(name).addEventListener("change", async () => {
    await chrome.storage.local.set({ [name]: $(name).checked });
    $("tileAuto").textContent = $("autoFill").checked ? "On" : "Off";
    toast("Saved");
  });
}

async function showTrusted() {
  const rows = Object.entries(await trustedSenders()).flatMap(([site, senders]) =>
    senders.map((sender) => [site, sender]),
  );
  if (!rows.length) {
    $("trusted").replaceChildren(
      emptyRow("None yet", 'When a code comes from another domain, the card on the page offers "Always fill from … here".'),
    );
    return;
  }
  $("trusted").replaceChildren(
    ...rows.map(([site, sender]) => {
      const row = element("li");
      const words = element("div", "setting");
      words.append(element("strong", "", sender), element("span", "muted", `Filled in on ${site}`));
      const remove = element("button", "quiet", "Remove");
      remove.setAttribute("aria-label", `Stop trusting ${sender} on ${site}`);
      remove.addEventListener("click", async () => {
        await collapse(row);
        await untrustSender(site, sender);
        toast("Removed");
      });
      row.append(avatarFor(sender), words, remove);
      return row;
    }),
  );
}
chrome.storage.onChanged.addListener((changes) => changes.trustedSenders && showTrusted());

async function showShortcut() {
  const commands = await chrome.commands.getAll();
  const keys = commands.find((command) => command.name === "grab-code")?.shortcut;
  $("tileShortcut").textContent = keys || "Not set";
  if (keys) {
    $("shortcut").replaceChildren(...keys.split("+").map((key) => element("kbd", "", key)));
  } else {
    $("shortcut").replaceChildren(element("span", "pill caution", "Not set"));
    $("shortcutNote").textContent = "The browser left it empty because another extension uses the keys. Choose your own.";
  }
}
$("changeShortcut").addEventListener("click", () => {
  if (!FIREFOX) return chrome.tabs.create({ url: "chrome://extensions/shortcuts" });
  // Firefox does not let an extension open its own pages. Newer ones have a call for exactly this.
  if (chrome.commands.openShortcutSettings) return chrome.commands.openShortcutSettings();
  $("shortcutNote").textContent = "Open the Add-ons page (Ctrl+Shift+A), click the gear at the top, then Manage Extension Shortcuts.";
});
// Coming back to this tab, show what changed meanwhile.
window.addEventListener("focus", () => {
  showShortcut();
  if (!$("addDialog").open) check();
});
// While the page is open and in front, keep the mailbox list current: a
// mailbox that stops working shows "Needs attention" without a reload.
setInterval(() => {
  if (document.visibilityState === "visible" && !$("addDialog").open) check(false).catch(() => {});
}, 5000);

// ---- Codes outside the browser, and "Check everything" --------------------------------

$("alwaysWatch").addEventListener("change", async () => {
  try {
    const answer = await setAlwaysWatch($("alwaysWatch").checked);
    $("alwaysWatch").checked = answer.always_watch;
    toast(answer.always_watch ? "Codes for other programs will be shown" : "Saved");
  } catch (error) {
    $("alwaysWatch").checked = !$("alwaysWatch").checked;
    toast(error.message);
  }
});

// One line of the check: a tick or a warning, what was looked at, and what to do about it.
function checkLine(good, title, text) {
  const row = element("li");
  const mark = element("span", good ? "tick" : "tick bad");
  mark.innerHTML = good
    ? '<svg viewBox="0 0 24 24"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>'
    : '<svg viewBox="0 0 24 24"><path d="M12 5v9M12 18.5v.1" /></svg>';
  row.append(mark);
  const words = element("div", "setting");
  words.append(element("strong", "", title), element("span", "muted", text));
  row.append(words);
  return row;
}

$("checkAll").addEventListener("click", async () => {
  $("checkAll").disabled = true;
  $("checkResults").hidden = false;
  $("checkResults").replaceChildren(checkLine(true, "Checking…", "This takes a few seconds."));
  const lines = [];

  const info = await helper({ cmd: "info" });
  lines.push(
    info
      ? checkLine(true, "Mailcode is installed on this computer", "The extension can find and start it by itself.")
      : checkLine(false, "The installer has not been run", `${onMac("Double-click", "Run")} ${INSTALLER} in the Mailcode folder. Until then Mailcode cannot start itself.`),
  );

  let status = null;
  try {
    status = await getStatus();
    lines.push(
      status.paused_until
        ? checkLine(false, "Mailcode is paused", `It starts again at ${clock(status.paused_until)}. Use Resume on the Overview to start it now.`)
        : checkLine(true, "The service is running", "It is reading your mailboxes when a page asks for a code."),
    );
  } catch (error) {
    lines.push(checkLine(false, "The service is not running", `${error.message} Use Start on the Overview.`));
  }

  if (status) {
    const boxes = Object.entries(status.accounts);
    if (!boxes.length) {
      lines.push(checkLine(false, "No mailbox is added", 'Open Mailboxes and click "Add mailbox".'));
    }
    for (const [name, state] of boxes) {
      const address = status.addresses?.[name] || name;
      lines.push(
        state === "ok"
          ? checkLine(true, `${address} can be read`, "Codes sent to this mailbox will be found.")
          : checkLine(false, `${address} cannot be read`, passing(state) ? `${state} Mailcode keeps trying by itself.` : `${state} Open Mailboxes and click "Sign in again".`),
      );
    }
  }

  if (info) {
    lines.push(
      info.autostart
        ? checkLine(true, onMac("Mailcode starts with Windows", "Mailcode starts when you log in"), "It is ready after every restart.")
        : checkLine(false, onMac("Mailcode does not start with Windows", "Mailcode does not start when you log in"), `Switch on ${onMac("Start with Windows", "Start when you log in")} above, or you will have to start it by hand.`),
    );
  }

  const stored = await chrome.storage.local.get({ autoFill: true });
  lines.push(
    stored.autoFill
      ? checkLine(true, "Codes are filled in automatically", "Pages that ask for a code get it without a click.")
      : checkLine(false, "Automatic filling is switched off", "Codes only come when you click the Mailcode button or icon. Switch it on under Sign-in pages."),
  );

  const keys = (await chrome.commands.getAll()).find((command) => command.name === "grab-code")?.shortcut;
  lines.push(
    keys
      ? checkLine(true, `The shortcut is ${keys}`, "It gets the code on the page you are on.")
      : checkLine(false, "No keyboard shortcut is set", "Another extension uses the keys. Choose your own under Sign-in pages."),
  );

  const version = await newerVersion();
  lines.push(
    version
      ? checkLine(false, `Version ${version} is available`, `Download it from GitHub and run ${INSTALLER} again.`)
      : checkLine(true, `Mailcode ${chrome.runtime.getManifest().version} is the newest version known`, "Nothing to update."),
  );

  $("checkResults").replaceChildren(...lines);
  $("checkAll").disabled = false;
  const problems = lines.filter((line) => line.querySelector(".bad")).length;
  toast(problems ? `${problems} ${problems === 1 ? "thing needs" : "things need"} attention` : "Everything is working");
});

// ---- Sites with their own rule -----------------------------------------------------

async function showSiteRules() {
  const rules = Object.entries(await siteRules());
  if (!rules.length) {
    $("siteRules").replaceChildren(
      emptyRow("None", 'In the Mailcode popup, "On this site" lets you turn Mailcode off for a site or make it ask first.'),
    );
    return;
  }
  $("siteRules").replaceChildren(
    ...rules.map(([site, rule]) => {
      const row = element("li");
      const words = element("div", "setting");
      words.append(element("strong", "", site), element("span", "muted", rule === "never" ? "Mailcode is off here" : "Always asks before filling"));
      const remove = element("button", "quiet", "Back to automatic");
      remove.addEventListener("click", async () => {
        await collapse(row);
        await setSiteRule(site, "auto");
        toast("Saved");
      });
      row.append(avatarFor(site), words, remove);
      return row;
    }),
  );
}
chrome.storage.onChanged.addListener((changes) => changes.siteRules && showSiteRules());

// ---- History ---------------------------------------------------------------------

const HOW = { filled: "Filled in", shown: "Shown", offered: "Link offered", popup: "Opened in the popup" };

function whenText(time) {
  const date = new Date(time);
  const today = new Date().toDateString() === date.toDateString();
  const clock = date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return today ? `Today, ${clock}` : `${date.toLocaleDateString([], { day: "numeric", month: "short" })}, ${clock}`;
}

async function showHistory() {
  const entries = (await getHistory()).slice().reverse();
  const month = entries.filter((entry) => Date.now() - entry.when < 30 * 24 * 3600 * 1000);
  const filled = month.filter((entry) => entry.how === "filled").length;
  $("historySummary").textContent = entries.length
    ? `In the last 30 days Mailcode helped ${month.length} ${month.length === 1 ? "time" : "times"} and typed in ${filled} ${filled === 1 ? "code" : "codes"}.`
    : "";
  $("clearHistory").hidden = !entries.length;
  if (!entries.length) {
    $("history").replaceChildren(emptyRow("Nothing yet", "The sites Mailcode helps you sign in to will be listed here."));
    return;
  }
  $("history").replaceChildren(
    ...entries.slice(0, 100).map((entry) => {
      const row = element("li");
      const site = entry.site || "A page";
      const words = element("div", "setting");
      words.append(
        element("strong", "", site),
        element("span", "muted", entry.sender ? `${entry.kind === "link" ? "Link" : "Code"} from ${entry.sender}` : entry.kind === "link" ? "Link" : "Code"),
      );
      const how = element("span", entry.how === "filled" ? "pill good" : "pill plain", HOW[entry.how] ?? entry.how);
      row.append(avatarFor(site), words, how, element("span", "when", whenText(entry.when)));
      return row;
    }),
  );
}
$("clearHistory").addEventListener("click", async () => {
  await clearHistory();
  toast("History cleared");
  showHistory();
});
chrome.storage.onChanged.addListener((changes) => changes.history && !$("tab-history").hidden && showHistory());

// ---- Appearance and updates --------------------------------------------------------

async function showTheme() {
  const { theme } = await chrome.storage.local.get({ theme: "system" });
  for (const button of document.querySelectorAll("#theme button")) {
    button.setAttribute("aria-checked", String(button.dataset.themeChoice === theme));
  }
  markPlaces();
}
for (const button of document.querySelectorAll("#theme button")) {
  button.addEventListener("click", () =>
    openTheme(button, async () => {
      const theme = button.dataset.themeChoice;
      if (theme === "system") delete document.documentElement.dataset.theme;
      else document.documentElement.dataset.theme = theme;
      await chrome.storage.local.set({ theme });
      await showTheme();
    }),
  );
}

async function showUpdate() {
  const version = await newerVersion();
  $("updateBanner").hidden = !version;
  $("updateBanner").href = DOWNLOAD_PAGE;
  $("updateTitle").textContent = version ? `Mailcode ${version} is available` : "";
}
$("updateCheck").addEventListener("change", async () => {
  await chrome.storage.local.set({ updateCheck: $("updateCheck").checked });
  toast("Saved");
  if ($("updateCheck").checked) await checkForUpdate({ force: true });
  else await chrome.storage.local.set({ latestVersion: "" });
  showUpdate();
});
chrome.storage.onChanged.addListener((changes) => changes.latestVersion && showUpdate());

// ---- Start -------------------------------------------------------------------------

const settings = await getSettings();
$("updateCheck").checked = (await chrome.storage.local.get({ updateCheck: true })).updateCheck;
showTheme();
showUpdate();
showSiteRules();
checkForUpdate().then(showUpdate);
$("pageButton").checked = settings.pageButton;
$("autoSubmit").checked = (await chrome.storage.local.get({ autoSubmit: false })).autoSubmit;
$("autoFill").checked = settings.autoFill;
$("tileAuto").textContent = settings.autoFill ? "On" : "Off";
$("version").textContent = `Version ${chrome.runtime.getManifest().version}`;
showTab(location.hash.slice(1));
showState("checking", "Checking…", "");
showTrusted();
showShortcut();
await check();
// Arriving from the welcome guide's "Add mailbox": open the chooser straight away.
if (new URLSearchParams(location.search).has("add")) $("addMailbox").click();
