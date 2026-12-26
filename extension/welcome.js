import { getSettings, getStatus, helper, INSTALLER, onMac, startService, updateIfChanged } from "./lib.js";
import { words } from "./motion.js";

updateIfChanged();

const $ = (id) => document.getElementById(id);
words($("title"));

function mark(step, done, text) {
  $(step).dataset.state = done ? "done" : "waiting";
  $(step).querySelector(".step-mark").textContent = done ? "✓" : $(step).dataset.number;
  if (text) $(step).querySelector(".muted").textContent = text;
}
for (const [i, step] of ["stepService", "stepMailbox"].entries()) $(step).dataset.number = i + 1;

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
      ? onMac("It starts by itself with Windows.", "It starts by itself when you log in.")
      : installed
        ? "It is installed but not running."
        : `${onMac("Double-click", "Run")} ${INSTALLER} in the Sec-Mail folder, then come back here.`,
  );
  $("serviceTitle").textContent = status ? "Sec-Mail is running" : "Start Sec-Mail";
  $("serviceAction").hidden = Boolean(status);
  $("serviceAction").textContent = installed ? "Start" : "Check again";

  const mailboxes = status ? Object.keys(status.accounts).length : 0;
  mark("stepMailbox", mailboxes > 0);
  $("mailboxAction").disabled = !status;
  showReady(mailboxes > 0);
}

// With a mailbox connected there is nothing left to do, so the steps make way.
let ready = false;
function showReady(now) {
  if (now === ready) return;
  ready = now;
  words($("title"), ready ? "Sec-Mail is ready" : "Set up Sec-Mail");
  $("lead").textContent = ready
    ? "The next time a website emails you a code, it is typed in for you. You can close this tab."
    : "It types in the codes that websites email you.";
  $("guide").hidden = ready;
  $("openSettings").hidden = !ready;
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
$("openSettings").addEventListener("click", () => chrome.runtime.openOptionsPage());

// The other tabs change things (a mailbox added): keep up.
chrome.storage.onChanged.addListener(check);
window.addEventListener("focus", check);
// Only while the page is in front: a welcome tab left open in the background
// should not start the helper every few seconds.
setInterval(() => document.visibilityState === "visible" && check(), 4000);
check();
