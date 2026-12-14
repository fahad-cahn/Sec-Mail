import {
  ageText,
  fetchCode,
  getRecent,
  getStatus,
  isTrusted,
  linkHost,
  markUsed,
  problemsText,
  senderText,
  siteOf,
  updateIfChanged,
} from "./lib.js";

const $ = (id) => document.getElementById(id);
let tab;
let site = "";
let current;

function showOnly(...ids) {
  for (const id of ["waiting", "result", "problem", "fill", "open", "copy", "again"]) {
    $(id).hidden = !ids.includes(id);
  }
}

function say(text, className = "muted") {
  $("note").textContent = text;
  $("note").className = className;
}

function fail(text) {
  $("problem").textContent = text;
  showOnly("problem", "again");
  $("again").textContent = "Try again";
}

async function copy(code = current.code) {
  try {
    await navigator.clipboard.writeText(code);
    say("Copied to the clipboard.", "ok");
    return true;
  } catch {
    say("Could not copy. Select the code and press Ctrl+C.", "warn");
    return false;
  }
}

async function load(skipUsed) {
  showOnly("waiting");
  try {
    const result = await fetchCode(site, { wait: 30, skipUsed });
    const host = result.link ? linkHost(result.link) : "";
    if (!result.code && !host) {
      fail(`No new code arrived by email.${problemsText(result.problems)}`);
      return;
    }

    current = result;
    const trusted = await isTrusted(site, result);
    $("from").textContent = senderText(result);
    $("when").textContent = `${ageText(result.age_seconds)} · ${result.account}`;
    $("again").textContent = "Next";
    $("code").hidden = !result.code;
    $("linkbox").hidden = Boolean(result.code);

    if (result.code) {
      $("code").textContent = result.code;
      showOnly("result", "copy", "again", ...(trusted && tab?.id ? ["fill"] : []));
      $("copy").className = trusted && tab?.id ? "" : "primary";
      const copied = await copy();
      if (copied && !trusted && site) {
        say("Copied. The sender is not this site, so check before you paste.", "warn");
      }
    } else {
      $("linkhost").textContent = host;
      showOnly("result", "open", "again");
      say(trusted || !site ? "" : "The sender is not this site, so check the address first.", "warn");
    }
    await markUsed(result.key);
  } catch (error) {
    fail(error.message);
  } finally {
    showRecent();
  }
}

// The other codes of the last few minutes, each one click away from the clipboard.
async function showRecent() {
  try {
    const items = (await getRecent(site)).filter((item) => item.code && item.key !== current?.key);
    $("recent").hidden = items.length === 0;
    $("recentList").replaceChildren(
      ...items.map((item) => {
        const row = document.createElement("li");
        const button = document.createElement("button");
        button.className = "recent-code";
        button.textContent = item.code;
        button.title = "Copy this code";
        button.addEventListener("click", async () => {
          if (await copy(item.code)) button.textContent = "Copied ✓";
          setTimeout(() => (button.textContent = item.code), 1500);
        });
        const from = document.createElement("span");
        from.className = "muted";
        from.textContent = `${item.sender_name || item.sender_email} · ${ageText(item.age_seconds)}`;
        row.append(button, from);
        return row;
      }),
    );
  } catch {
    $("recent").hidden = true;
  }
}

// The line at the bottom: is the service there, and what does Mailcode see on this page?
async function showStatus() {
  try {
    const states = Object.values((await getStatus()).accounts);
    const working = states.filter((state) => state === "ok").length;
    $("service").textContent =
      working === states.length
        ? `● ${working} ${working === 1 ? "mailbox" : "mailboxes"} connected`
        : `● ${working} of ${states.length} mailboxes connected`;
    $("service").className = working === states.length && working ? "ok" : "warn";
  } catch {
    $("service").textContent = "● Service not running";
    $("service").className = "warn";
  }
  if (!site) return;
  try {
    const seen = await chrome.tabs.sendMessage(tab.id, { type: "mailcode-status" }, { frameId: 0 });
    $("page").textContent = seen.field
      ? "Code field found on this page"
      : seen.asks
        ? "Page asks for a code"
        : "No code field on this page";
  } catch {
    $("page").textContent = "Reload this page to use Mailcode on it";
    $("page").className = "warn";
  }
}

$("copy").addEventListener("click", () => copy());
$("again").addEventListener("click", () => load(true));
$("fill").addEventListener("click", async () => {
  const answer = await chrome.runtime.sendMessage({
    type: "mailcode-fill-tab",
    tabId: tab.id,
    code: current.code,
    text: `From ${senderText(current)}`,
  });
  if (answer?.filled) window.close();
  else say("No code field was found on this page. Paste the code instead.", "warn");
});
$("open").addEventListener("click", async () => {
  await chrome.tabs.create({ url: current.link });
  window.close();
});
$("settings").addEventListener("click", () => chrome.runtime.openOptionsPage());

if (await updateIfChanged()) {
  // A newer version is in the folder: the extension restarts itself, which closes this popup.
  showOnly("problem");
  $("problem").className = "muted";
  $("problem").textContent = "Mailcode was updated. Click the icon again.";
} else {
  [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  site = siteOf(tab?.url ?? "");
  showStatus();
  load(false);
}
