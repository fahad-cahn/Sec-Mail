import {
  DEFAULT_ADDRESS,
  addMailbox,
  addMailboxWithPassword,
  nameMailbox,
  cancelSignIn,
  checkProblems,
  getSettings,
  getStatus,
  clock,
  pause,
  providerOf,
  setAlwaysWatch,
  setSiteRule,
  siteRules,
  helper,
  onMac,
  removeMailbox,
  setAutostart,
  startService,
  stopService,
  trustedSenders,
  untrustSender,
  update,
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

// ---- The two pages, one at a time -------------------------------------------

const TABS = ["mailboxes", "settings"];
function showTab(name) {
  // Links from before there were two pages (#advanced, #pages) lead to the settings.
  const tab = !name || name === "mailboxes" ? "mailboxes" : "settings";
  for (const each of TABS) $(`tab-${each}`).hidden = each !== tab;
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

let hasHelper = false;
let pausedUntil = 0;
let running = false;
let canAdd = { gmail: false, outlook: false };

function showState(kind, title, summary) {
  // Only when it changed: this runs every few seconds.
  if ($("connectionState").textContent !== title) words($("connectionState"), title);
  $("connectionSummary").textContent = summary;
  // Only said when there is something to do or to know.
  $("connectionSummary").hidden = !summary || kind === "running";
  // The top corner stays quiet while all is well, and only speaks up when it is not.
  $("sideState").hidden = kind !== "stopped";
  $("sideState").textContent = pausedUntil ? "Paused" : running ? "Needs attention" : "Not running";
  $("sideState").className = "state caution";
  // Start and Stop need the helper; without it only the status is shown.
  $("power").hidden = (!hasHelper && !pausedUntil) || kind === "checking";
  $("power").textContent = pausedUntil ? "Resume" : running ? "Stop" : "Start";
  $("power").className = running && !pausedUntil ? "quiet" : "primary quiet";
}

// Gmail's or Outlook's logo, also for one added with an app password; a letter for the rest.
function mailboxIcon(shownName, kind, host = "") {
  const provider = providerOf(kind, host);
  if (!provider) return avatarFor(shownName);
  const icon = element("span", "avatar logo");
  const image = element("img");
  image.src = `icons/${provider}.svg`;
  image.alt = "";
  icon.append(image);
  return icon;
}

// Behind the address of a mailbox added with an app password; the words show on pointing at it.
function keyIcon() {
  const key = element("span", "key");
  key.title = "Added with an app password";
  key.setAttribute("role", "img");
  key.setAttribute("aria-label", key.title);
  key.innerHTML =
    '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="7.5" cy="16.5" r="4.5"/><path d="M10.7 13.3 20 4M16 8l3 3"/></svg>';
  return key;
}

// The name of a mailbox, and a pencil to change it. Empty goes back to the address.
function mailboxName(name, label, address) {
  const line = element("span", "named");
  const show = () => {
    const pencil = element("button", "icon-button");
    pencil.type = "button";
    pencil.title = "Change the name";
    pencil.setAttribute("aria-label", `Change the name of ${address}`);
    pencil.innerHTML =
      '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20l1-4.5L16.5 4a2.1 2.1 0 0 1 3 3L8.5 19z" /></svg>';
    pencil.addEventListener("click", edit);
    line.replaceChildren(element("strong", "", label || address), pencil);
  };
  const edit = () => {
    const input = element("input");
    input.type = "text";
    input.maxLength = 40;
    input.value = label;
    input.placeholder = "Name, such as Work";
    input.setAttribute("aria-label", `Name of ${address}`);
    let done = false;
    const finish = async (keep) => {
      if (done) return;
      done = true;
      const wanted = input.value.trim();
      if (!keep || wanted === label) return show();
      try {
        await nameMailbox(name, wanted);
      } catch (error) {
        toast(error.message);
      }
      shownMailboxes = "";
      check(false);
    };
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") finish(true);
      if (event.key === "Escape") finish(false);
    });
    input.addEventListener("blur", () => finish(true));
    line.replaceChildren(input);
    input.focus();
  };
  show();
  return line;
}

let shownMailboxes = "";
function showMailboxes(status) {
  // This runs every few seconds; the list is only drawn again when something changed.
  const now = JSON.stringify([status.accounts, status.addresses, status.kinds, status.hosts, status.labels]);
  if (now === shownMailboxes) return;
  shownMailboxes = now;
  const names = Object.entries(status.accounts);
  $("mailboxCount").hidden = !names.length;
  $("mailboxCount").textContent = names.length;
  markPlaces();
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
      const label = status.labels?.[name] ?? "";
      const title = mailboxName(name, label, address);
      words.append(title);
      const details = [label && address, state !== "ok" && state].filter(Boolean).join(" · ");
      if (details) words.append(element("span", "muted", details));
      if (status.kinds?.[name] === "imap") (label ? words.lastChild : title).append(keyIcon());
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
          $("passwordName").value = label;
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
      row.append(mailboxIcon(label || address, status.kinds?.[name], status.hosts?.[name]), words, pill, again, remove);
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
    if (pausedUntil) showState("stopped", "Sec-Mail is paused", `It starts again by itself at ${clock(pausedUntil)}.`);
    else showState(count && working === count ? "running" : "stopped", count ? "Sec-Mail is running" : "Almost ready", mailboxes);
    showMailboxes(status);
    checkProblems(); // keep the mark on the toolbar icon in step with what is shown here
    $("signingIn").hidden = !status.signin?.running;
    showUpdate(status.update);
    $("connectionForm").hidden = true; // connected: nothing to type here
    $("formMessage").textContent = "";
    return status;
  } catch (error) {
    running = false;
    shownMailboxes = "";
    showUpdate(null);
    const stopped = (await getSettings()).paused;
    showState(
      "stopped",
      stopped ? "Sec-Mail is stopped" : hasHelper ? "Sec-Mail is not running" : "Not connected",
      stopped ? "No codes are fetched until you start it again." : error.message,
    );
    // Only offered when connecting fails, not when Sec-Mail was stopped on purpose.
    $("connectionForm").hidden = Boolean(stopped);
    $("mailboxCount").hidden = true;
    $("mailboxes").replaceChildren(emptyRow("Not available", "Mailboxes show here once Sec-Mail is running. Start it under Settings."));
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
      toast(`Sec-Mail could not resume: ${error.message}`);
      return;
    }
    pausedUntil = 0;
    await check();
    toast("Sec-Mail is running");
    return;
  }
  $("power").disabled = true;
  showState("checking", running ? "Stopping…" : "Starting…", "");
  if (running) await stopService();
  else await startService();
  $("power").disabled = false;
  const status = await check();
  toast(status ? "Sec-Mail is running" : "Sec-Mail is stopped");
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
  // Signing in on Google's page needs a Google app set up on this computer.
  $("gmailSignInLink").hidden = !canAdd.gmail;
}

function showPasswordForm(other) {
  $("chooser").hidden = true;
  $("passwordForm").hidden = false;
  $("passwordBack").hidden = false;
  $("addTitle").textContent = other ? "Another email provider" : "Add Gmail";
  $("gmailSteps").hidden = other;
  $("otherSteps").hidden = !other;
  $("hostRow").hidden = !other;
  $("passwordAddress").placeholder = other ? "you@example.com" : "you@gmail.com";
  $("passwordMessage").textContent = "";
  $("passwordName").focus();
}

$("addMailbox").addEventListener("click", () => {
  showChooser();
  $("addNote").textContent = "";
  $("addDialog").showModal();
});
$("addClose").addEventListener("click", () => $("addDialog").close());
$("passwordBack").addEventListener("click", showChooser);
// Gmail: Google's page for making the app password opens in a new tab, and the
// form waits here for it.
$("chooseGmail").addEventListener("click", () => {
  showPasswordForm(false);
  chrome.tabs.create({ url: $("appPasswordLink").href });
});
$("gmailSignInLink").addEventListener("click", () => signIn("gmail"));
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
    await addMailboxWithPassword(address, $("passwordValue").value, host, $("passwordName").value.trim());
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

// ---- Filling in ---------------------------------------------------------------

// The switches save as soon as they are flipped.
for (const name of ["autoFill", "autoSubmit"]) {
  $(name).addEventListener("change", async () => {
    await chrome.storage.local.set({ [name]: $(name).checked });
    toast("Saved");
  });
}

async function showTrusted() {
  const rows = Object.entries(await trustedSenders()).flatMap(([site, senders]) =>
    senders.map((sender) => [site, sender]),
  );
  $("trustedGroup").hidden = !rows.length;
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
      row.append(words, remove);
      return row;
    }),
  );
}
chrome.storage.onChanged.addListener((changes) => changes.trustedSenders && showTrusted());

// Coming back to this tab, show what changed meanwhile.
window.addEventListener("focus", () => {
  if (!$("addDialog").open) check();
});
// While the page is open and in front, keep the mailbox list current: a
// mailbox that stops working shows "Needs attention" without a reload.
setInterval(() => {
  if (document.visibilityState === "visible" && !$("addDialog").open) check(false).catch(() => {});
}, 5000);

// ---- Codes outside the browser -----------------------------------------------------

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

// ---- Sites with their own rule -----------------------------------------------------

async function showSiteRules() {
  const rules = Object.entries(await siteRules());
  $("siteRulesGroup").hidden = !rules.length;
  $("siteRules").replaceChildren(
    ...rules.map(([site, rule]) => {
      const row = element("li");
      const words = element("div", "setting");
      words.append(element("strong", "", site), element("span", "muted", rule === "never" ? "Sec-Mail is off here" : "Always asks before filling"));
      const remove = element("button", "quiet", "Back to automatic");
      remove.addEventListener("click", async () => {
        await collapse(row);
        await setSiteRule(site, "auto");
        toast("Saved");
      });
      row.append(words, remove);
      return row;
    }),
  );
}
chrome.storage.onChanged.addListener((changes) => changes.siteRules && showSiteRules());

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

function showUpdate(update) {
  $("updateRow").hidden = !update;
  if (!update) return;
  const day = (when) => {
    const date = new Date(when * 1000);
    return date.toDateString() === new Date().toDateString()
      ? "today"
      : `on ${date.toLocaleDateString([], { day: "numeric", month: "long" })}`;
  };
  $("updateText").textContent = !update.possible
    ? "Only when Sec-Mail was installed with Git."
    : update.running
      ? update.installing ? `Installing ${update.installing}…` : "Looking for a new version…"
      : update.problem ||
        (update.updated ? `Updated to ${update.updated.version} ${day(update.updated.when)}.` : "New versions install by themselves.");
  $("update").hidden = !update.possible;
  $("update").disabled = update.running;
}

$("update").addEventListener("click", async () => {
  try {
    await update();
    let state;
    do {
      await sleep(700);
      state = (await getStatus()).update;
      showUpdate(state);
    } while (state.running);
    if (state.problem) return;
    // The new files are here: the extension reloads, and this page opens again by itself.
    await chrome.storage.local.set({ reopen: Date.now() });
    if (await updateIfChanged()) return;
    await chrome.storage.local.remove("reopen");
    toast("You have the newest version");
  } catch (error) {
    toast(error.message);
  }
});

// ---- Start -------------------------------------------------------------------------

const settings = await getSettings();
showTheme();
showSiteRules();
$("autoSubmit").checked = (await chrome.storage.local.get({ autoSubmit: false })).autoSubmit;
$("autoFill").checked = settings.autoFill;
$("version").textContent = `Version ${chrome.runtime.getManifest().version}`;
showTab(location.hash.slice(1));
showState("checking", "Checking…", "");
showTrusted();
await check();
// Arriving from the welcome guide's "Add mailbox": open the chooser straight away.
if (new URLSearchParams(location.search).has("add")) $("addMailbox").click();
if (new URLSearchParams(location.search).has("updated")) toast(`Updated to ${chrome.runtime.getManifest().version}`);
