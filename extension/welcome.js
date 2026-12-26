import { getSettings, getStatus, helper, INSTALLER, onMac, startService, updateIfChanged } from "./lib.js";
import { confetti, words } from "./motion.js";

updateIfChanged();

const $ = (id) => document.getElementById(id);
words(document.querySelector("h1"));

function mark(step, done, text) {
  $(step).dataset.state = done ? "done" : "waiting";
  $(step).querySelector(".step-mark").textContent = done ? "✓" : $(step).dataset.number;
  if (text) $(step).querySelector(".muted").textContent = text;
}
for (const [i, step] of ["stepService", "stepMailbox", "stepPractice"].entries()) $(step).dataset.number = i + 1;

let wasDone; // not known until the first look

// Looks at how far the setup has come, and shows it.
async function check() {
  let status = null;
  try {
    status = await getStatus();
  } catch {
    // Not running, or not installed yet.
  }
  const installed = Boolean(await helper({ cmd: "info" }));
  mark(
    "stepService",
    Boolean(status),
    status
      ? onMac("Running in the background. It starts by itself with Windows.", "Running in the background. It starts by itself when you log in.")
      : installed
        ? "It is installed but not running."
        : `${onMac("Double-click", "Run")} ${INSTALLER} in the Mailcode folder, then come back here.`,
  );
  $("serviceAction").hidden = Boolean(status);
  $("serviceAction").textContent = installed ? "Start" : "Check again";

  const mailboxes = status ? Object.keys(status.accounts).length : 0;
  mark(
    "stepMailbox",
    mailboxes > 0,
    mailboxes > 0
      ? `${mailboxes} ${mailboxes === 1 ? "mailbox" : "mailboxes"} connected.`
      : "Gmail, Outlook or another provider. Mailcode can only read it.",
  );
  $("mailboxAction").textContent = mailboxes > 0 ? "Add another" : "Add mailbox";
  $("mailboxAction").className = mailboxes > 0 ? "" : "primary";
  $("mailboxAction").disabled = !status;

  const { practiced } = await chrome.storage.local.get({ practiced: false });
  mark(
    "stepPractice",
    practiced,
    practiced
      ? "You saw Mailcode fill in a code."
      : "A practice sign-in page with a pretend code. Nothing real is used.",
  );
  $("practiceAction").textContent = practiced ? "Try again" : "Open practice page";
  $("practiceAction").className = !practiced && mailboxes > 0 ? "primary" : "";
  $("practiceAction").disabled = !status;

  // The last step done while this page is open gets a small celebration.
  const done = Boolean(status && mailboxes > 0 && practiced);
  if (done && wasDone === false) confetti();
  if (status) wasDone = done;
  $("allDone").hidden = !done;
}

$("serviceAction").addEventListener("click", async () => {
  $("serviceAction").disabled = true;
  await startService();
  $("serviceAction").disabled = false;
  check();
});
$("mailboxAction").addEventListener("click", () =>
  chrome.tabs.create({ url: chrome.runtime.getURL("options.html?add=1#mailboxes") }),
);
$("practiceAction").addEventListener("click", async () => {
  const { address } = await getSettings();
  chrome.tabs.create({ url: `${address}/practice` });
});
$("openSettings").addEventListener("click", () => chrome.runtime.openOptionsPage());

// The other tabs change things (a mailbox added, the practice done): keep up.
chrome.storage.onChanged.addListener(check);
window.addEventListener("focus", check);
// Only while the page is in front: a welcome tab left open in the background
// should not start the helper every few seconds.
setInterval(() => document.visibilityState === "visible" && check(), 4000);
check();
