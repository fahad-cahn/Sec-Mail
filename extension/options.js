import {
  DEFAULT_ADDRESS,
  addMailbox,
  addMailboxWithPassword,
  getSettings,
  getStatus,
  helper,
  removeMailbox,
  setAutostart,
  startService,
  stopService,
  trustedSenders,
  untrustSender,
  updateIfChanged,
} from "./lib.js";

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

// A row that stands in for an empty list.
function emptyRow(title, text) {
  const row = element("li", "empty");
  const words = element("div", "setting");
  words.append(element("strong", "", title), element("span", "muted", text));
  row.append(words);
  return row;
}

// A button that asks once more before it does something that cannot be undone:
// the first click turns it into "Sure?", the second one does it.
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

const KINDS = { gmail: "Gmail", outlook: "Outlook", imap: "App password", eml_dir: "Folder of saved emails" };
let canAdd = { gmail: false, outlook: false };
let hasHelper = false;
let running = false;

function showState(kind, title, summary) {
  $("statusCard").className = `status ${kind}`;
  $("connectionState").textContent = title;
  $("connectionSummary").textContent = summary;
  // Start and Stop need the helper; without it only the status is shown.
  $("power").hidden = !hasHelper || kind === "checking";
  $("power").textContent = running ? "Stop" : "Start";
  $("power").className = running ? "" : "primary";
}

function showMailboxes(status) {
  const names = Object.entries(status.accounts);
  if (!names.length) {
    $("mailboxes").replaceChildren(emptyRow("No mailbox yet", "Add the mailbox your sign-in codes arrive in."));
    return;
  }
  $("mailboxes").replaceChildren(
    ...names.map(([name, state]) => {
      const row = element("li");
      const address = status.addresses?.[name] || name;
      const badge = element("span", "avatar", address[0].toUpperCase());
      let hash = 0;
      for (const char of address) hash = (hash * 31 + char.charCodeAt(0)) % 360;
      badge.style.background = `hsl(${hash} 52% 42%)`;
      const words = element("div", "setting");
      const kind = KINDS[status.kinds?.[name]] ?? "Mailbox";
      words.append(element("strong", "", address), element("span", "muted", state === "ok" ? kind : `${kind} · ${state}`));
      const pill = element("span", state === "ok" ? "pill good" : "pill caution", state === "ok" ? "Connected" : "Needs attention");
      const remove = confirmButton("Remove", async () => {
        try {
          await removeMailbox(name);
          toast(`Removed ${address}`);
        } catch (error) {
          toast(error.message);
        }
        check();
      });
      remove.setAttribute("aria-label", `Remove ${address}`);
      row.append(badge, words, pill, remove);
      return row;
    }),
  );
}

// Ask the service how things are, and show the answer everywhere it matters.
async function check() {
  const info = await helper({ cmd: "info" });
  hasHelper = Boolean(info);
  $("autostartRow").hidden = !hasHelper;
  $("helperMissing").hidden = hasHelper;
  if (info) $("autostart").checked = info.autostart;

  // Not while someone is typing in the form.
  if (!$("advanced").open) {
    const settings = await getSettings();
    $("address").value = settings.address;
    $("token").value = settings.token;
  }
  try {
    const status = await getStatus();
    running = true;
    const count = Object.keys(status.accounts).length;
    const working = Object.values(status.accounts).filter((state) => state === "ok").length;
    const mailboxes = !count
      ? "Add a mailbox to begin"
      : working === count
        ? `Watching ${count} ${count === 1 ? "mailbox" : "mailboxes"}`
        : `${working} of ${count} mailboxes connected`;
    showState(count && working === count ? "running" : "stopped", count ? "Mailcode is running" : "Almost ready", mailboxes);
    showMailboxes(status);
    canAdd = status.can_add ?? canAdd;
    $("addNote").textContent = "";
    $("signingIn").hidden = !status.signin?.running;
    $("formMessage").textContent = "";
    return status;
  } catch (error) {
    running = false;
    const stopped = (await getSettings()).paused;
    showState(
      "stopped",
      stopped ? "Mailcode is stopped" : hasHelper ? "Mailcode is not running" : "Not connected",
      stopped ? "No codes are fetched until you start it again." : error.message,
    );
    $("mailboxes").replaceChildren(emptyRow("Not available", "Mailboxes show here once Mailcode is running."));
    $("formMessage").textContent = error.message;
    $("formMessage").className = "warn";
    return null;
  }
}

$("power").addEventListener("click", async () => {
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
  toast(info?.autostart ? "Starts with Windows" : "Will not start with Windows");
});

// Opens the sign-in in the browser, then waits for it to finish.
async function add(kind) {
  for (const id of ["addGmail", "addOutlook"]) $(id).disabled = true;
  $("addNote").textContent = "";
  try {
    await addMailbox(kind);
    $("signingIn").hidden = false;
    let status;
    do {
      await sleep(1200);
      status = await getStatus();
    } while (status.signin?.running);
    $("signingIn").hidden = true;
    if (status.signin?.error) $("addNote").textContent = status.signin.error;
    else toast(`Added ${status.addresses?.[status.signin?.added] || status.signin?.added || "the mailbox"}`);
  } catch (error) {
    $("addNote").textContent = error.message;
  }
  for (const id of ["addGmail", "addOutlook"]) $(id).disabled = false;
  $("signingIn").hidden = true;
  const note = $("addNote").textContent;
  await check();
  $("addNote").textContent = note;
  $("addNote").className = note ? "warn" : "muted";
}
// Gmail signs in with one click when a Google app is set up on this computer;
// otherwise it goes the app-password way, which needs none.
$("addGmail").addEventListener("click", () => (canAdd.gmail ? add("gmail") : openPasswordForm(false)));
$("addOutlook").addEventListener("click", () => add("outlook"));

function openPasswordForm(other) {
  $("passwordForm").hidden = false;
  $("gmailSteps").hidden = other;
  $("hostRow").hidden = !other;
  $("otherProvider").textContent = other ? "It is Gmail" : "Not Gmail?";
  $("passwordTitle").textContent = other ? "Add a mailbox with its password" : "Add Gmail with an app password";
  $("passwordAddress").placeholder = other ? "you@example.com" : "you@gmail.com";
  $("passwordMessage").textContent = "";
  $("passwordAddress").focus();
}
$("addPassword").addEventListener("click", () => openPasswordForm(false));
$("otherProvider").addEventListener("click", () => openPasswordForm($("hostRow").hidden));
$("passwordClose").addEventListener("click", () => ($("passwordForm").hidden = true));
$("passwordForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  $("passwordSave").disabled = true;
  $("passwordMessage").textContent = "Signing in…";
  $("passwordMessage").className = "muted";
  try {
    const host = $("hostRow").hidden ? "" : $("passwordHost").value.trim();
    await addMailboxWithPassword($("passwordAddress").value.trim(), $("passwordValue").value, host);
    toast(`Added ${$("passwordAddress").value.trim()}`);
    $("passwordForm").reset();
    $("passwordForm").hidden = true;
    await check();
  } catch (error) {
    $("passwordMessage").textContent = error.message;
    $("passwordMessage").className = "warn";
  }
  $("passwordSave").disabled = false;
});

$("save").addEventListener("click", async () => {
  await chrome.storage.local.set({
    address: $("address").value.trim() || DEFAULT_ADDRESS,
    token: $("token").value.trim(),
    paused: false,
  });
  if (await check()) {
    $("advanced").open = false;
    toast("Connected");
  }
});
$("reveal").addEventListener("click", () => {
  const hidden = $("token").type === "password";
  $("token").type = hidden ? "text" : "password";
  $("reveal").textContent = hidden ? "Hide" : "Show";
  $("reveal").setAttribute("aria-pressed", String(hidden));
});

// The switches save as soon as they are flipped.
for (const name of ["pageButton", "autoFill"]) {
  $(name).addEventListener("change", async () => {
    await chrome.storage.local.set({ [name]: $(name).checked });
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
        await untrustSender(site, sender);
        toast("Removed");
      });
      row.append(words, remove);
      return row;
    }),
  );
}
chrome.storage.onChanged.addListener((changes) => changes.trustedSenders && showTrusted());

async function showShortcut() {
  const commands = await chrome.commands.getAll();
  const keys = commands.find((command) => command.name === "grab-code")?.shortcut;
  if (keys) {
    $("shortcut").replaceChildren(...keys.split("+").map((key) => element("kbd", "", key)));
  } else {
    $("shortcut").replaceChildren(element("span", "pill caution", "Not set"));
    $("shortcutNote").textContent = "Chrome left it empty because another extension uses the keys. Choose your own.";
  }
}
$("changeShortcut").addEventListener("click", () => chrome.tabs.create({ url: "chrome://extensions/shortcuts" }));
// Coming back to this tab, show what changed meanwhile.
window.addEventListener("focus", () => {
  showShortcut();
  check();
});

const settings = await getSettings();
$("pageButton").checked = settings.pageButton;
$("autoFill").checked = settings.autoFill;
$("version").textContent = `Version ${chrome.runtime.getManifest().version}`;
showState("checking", "Checking…", "");
showTrusted();
showShortcut();
check();
