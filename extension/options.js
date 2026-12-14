import {
  DEFAULT_ADDRESS,
  getSettings,
  getStatus,
  trustedSenders,
  untrustSender,
  updateIfChanged,
} from "./lib.js";

updateIfChanged();

const $ = (id) => document.getElementById(id);

function line(text, className) {
  const p = document.createElement("p");
  p.textContent = text;
  if (className) p.className = className;
  return p;
}

async function test() {
  const status = $("status");
  status.replaceChildren(line("Checking…", "muted"));
  try {
    const { accounts } = await getStatus();
    const names = Object.entries(accounts);
    if (!names.length) {
      status.replaceChildren(
        line("Connected, but no mailbox is added yet.", "warn"),
        line("Add one with: python -m mailcode.signin gmail NAME", "muted"),
      );
      return;
    }
    const list = document.createElement("ul");
    list.className = "mailboxes";
    for (const [name, state] of names) {
      const item = document.createElement("li");
      item.textContent = state === "ok" ? `${name}: connected` : `${name}: ${state}`;
      item.className = state === "ok" ? "ok" : "warn";
      list.append(item);
    }
    status.replaceChildren(line("Connected to the Mailcode service."), list);
  } catch (error) {
    status.replaceChildren(line(error.message, "warn"));
  }
}

$("save").addEventListener("click", async () => {
  await chrome.storage.local.set({
    address: $("address").value.trim() || DEFAULT_ADDRESS,
    token: $("token").value.trim(),
  });
  await test();
});

// The switches save as soon as they are flipped.
for (const name of ["pageButton", "autoFill"]) {
  $(name).addEventListener("change", () => chrome.storage.local.set({ [name]: $(name).checked }));
}

const settings = await getSettings();
$("address").value = settings.address;
$("token").value = settings.token;
$("pageButton").checked = settings.pageButton;
$("autoFill").checked = settings.autoFill;
if (settings.token) test();

async function showTrusted() {
  const list = $("trusted");
  const rows = Object.entries(await trustedSenders()).flatMap(([site, senders]) =>
    senders.map((sender) => [site, sender]),
  );
  if (!rows.length) {
    const none = document.createElement("li");
    none.textContent = "None yet.";
    none.className = "muted";
    list.replaceChildren(none);
    return;
  }
  list.replaceChildren(
    ...rows.map(([site, sender]) => {
      const item = document.createElement("li");
      const text = document.createElement("span");
      text.textContent = `${sender} on ${site}`;
      const remove = document.createElement("button");
      remove.textContent = "Remove";
      remove.setAttribute("aria-label", `Stop trusting ${sender} on ${site}`);
      remove.addEventListener("click", async () => {
        await untrustSender(site, sender);
        showTrusted();
      });
      item.append(text, remove);
      return item;
    }),
  );
}
showTrusted();
chrome.storage.onChanged.addListener((changes) => changes.trustedSenders && showTrusted());

$("version").textContent = `Mailcode ${chrome.runtime.getManifest().version}`;

const commands = await chrome.commands.getAll();
const keys = commands.find((command) => command.name === "grab-code")?.shortcut;
$("shortcut").textContent = keys
  ? `${keys} gets the code on the page you are on.`
  : "No shortcut is set. Chrome leaves it empty when another extension already uses the keys.";
if (!keys) $("shortcut").className = "warn";
