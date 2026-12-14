import {
  ageText,
  fetchCode,
  getRecent,
  getStatus,
  isTrusted,
  linkHost,
  markUsed,
  problemsText,
  siteOf,
  updateIfChanged,
} from "./lib.js";

const $ = (id) => document.getElementById(id);
let tab;
let site = "";
let current;

const PARTS = ["waiting", "result", "problem", "fill", "open", "setup", "copy", "again"];
function showOnly(...ids) {
  for (const id of PARTS) $(id).hidden = !ids.includes(id);
}

function say(text, tone = "muted") {
  $("note").textContent = text;
  $("note").className = tone;
}

function fail(title, text = "") {
  $("problemTitle").textContent = title;
  $("problemText").textContent = text;
  const needsSetup = /not set up|token/i.test(title + text);
  showOnly("problem", needsSetup ? "setup" : "again");
  $("again").textContent = "Try again";
  $("again").className = "primary wide";
}

// A round badge for a sender: the site's own icon when the email comes from
// the site that is open, otherwise the sender's initial on a colour of its own.
function avatar(element, name, iconUrl) {
  element.replaceChildren();
  element.style.background = "";
  if (iconUrl) {
    const image = document.createElement("img");
    image.src = iconUrl;
    image.alt = "";
    image.addEventListener("error", () => avatar(element, name));
    element.append(image);
    element.classList.add("has-icon");
    return;
  }
  element.classList.remove("has-icon");
  let hash = 0;
  for (const char of name) hash = (hash * 31 + char.charCodeAt(0)) % 360;
  element.style.background = `hsl(${hash} 55% 42%)`;
  element.textContent = (name.trim()[0] ?? "?").toUpperCase();
}

const senderName = (item) => item.sender_name || item.sender_email.split("@")[0];

// The code, one character per cell, like the boxes it is going into.
function showCode(code) {
  const cells = [...code].map((char) => {
    const cell = document.createElement("span");
    cell.textContent = char;
    return cell;
  });
  $("code").replaceChildren(...cells);
  $("code").classList.toggle("long", code.length > 8);
}

async function copy(code = current.code) {
  try {
    await navigator.clipboard.writeText(code);
    say("Copied", "ok");
    return true;
  } catch {
    say("Could not copy", "warn");
    return false;
  }
}

async function load(skipUsed) {
  showOnly("waiting");
  try {
    const result = await fetchCode(site, { wait: 30, skipUsed });
    const host = result.link ? linkHost(result.link) : "";
    if (!result.code && !host) {
      const failed = problemsText(result.problems).trim();
      fail("No new code yet", failed || "Nothing with a code or a sign-in link arrived in the last 10 minutes.");
      return;
    }

    current = result;
    const trusted = await isTrusted(site, result);
    const canFill = trusted && Boolean(tab?.id);
    avatar($("avatar"), senderName(result), trusted ? tab?.favIconUrl : "");
    $("fromName").textContent = senderName(result);
    $("fromEmail").textContent = result.sender_email;
    $("when").textContent = `${ageText(result.age_seconds)} · ${result.account}`;
    $("match").hidden = !site;
    $("match").textContent = trusted ? "Matches this site" : "Different sender";
    $("match").className = trusted ? "pill good" : "pill caution";
    $("again").textContent = "Next";
    $("again").className = "";
    $("code").hidden = !result.code;
    $("linkbox").hidden = Boolean(result.code);
    say("");

    if (result.code) {
      showCode(result.code);
      showOnly("result", "copy", "again", ...(canFill ? ["fill"] : []));
      $("copy").className = canFill ? "" : "primary";
      await copy();
    } else {
      const verify = result.link_kind === "verify";
      $("linkTitle").textContent = verify ? "Verification link" : "Sign-in link";
      $("linkhost").textContent = host;
      $("open").textContent = verify ? "Verify email" : "Open sign-in link";
      $("open").title = result.link;
      showOnly("result", "open", "again");
    }
    await markUsed(result.key);
  } catch (error) {
    fail(error.message.split(". ")[0], error.message.split(". ").slice(1).join(". "));
  } finally {
    showRecent();
  }
}

// The other codes and links of the last few minutes, one click away.
async function showRecent() {
  try {
    const items = (await getRecent(site)).filter(
      (item) => item.key !== current?.key && (item.code || linkHost(item.link ?? "")),
    );
    $("recent").hidden = items.length === 0;
    $("recentList").replaceChildren(
      ...items.map((item) => {
        const row = document.createElement("li");
        const badge = document.createElement("span");
        badge.className = "avatar small";
        avatar(badge, senderName(item));
        const who = document.createElement("div");
        who.className = "who";
        const name = document.createElement("strong");
        name.textContent = senderName(item);
        const age = document.createElement("span");
        age.className = "muted";
        age.textContent = ageText(item.age_seconds);
        who.append(name, age);
        const button = document.createElement("button");
        button.className = "recent-code";
        if (item.code) {
          button.textContent = item.code;
          button.title = "Copy this code";
          button.addEventListener("click", async () => {
            if (await copy(item.code)) button.textContent = "Copied";
            setTimeout(() => (button.textContent = item.code), 1400);
          });
        } else {
          button.classList.add("link");
          button.textContent = item.link_kind === "verify" ? "Verify" : "Open";
          button.title = `Opens ${linkHost(item.link)}`;
          button.addEventListener("click", () => chrome.tabs.create({ url: item.link }));
        }
        row.append(badge, who, button);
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
    const accounts = Object.entries((await getStatus()).accounts);
    const working = accounts.filter(([, state]) => state === "ok");
    const allFine = working.length === accounts.length && working.length > 0;
    $("service").textContent = !accounts.length
      ? "No mailbox added"
      : allFine
        ? working.length === 1
          ? `${working[0][0]} connected`
          : `${working.length} mailboxes connected`
        : `${working.length} of ${accounts.length} mailboxes connected`;
    $("service").className = allFine ? "state good" : "state caution";
  } catch {
    $("service").textContent = "Service not running";
    $("service").className = "state caution";
  }
  if (!site) return;
  try {
    const seen = await chrome.tabs.sendMessage(tab.id, { type: "mailcode-status" }, { frameId: 0 });
    $("page").textContent = seen.field
      ? "Code field found"
      : seen.asks
        ? "Page is waiting for an email"
        : "No code field here";
  } catch {
    $("page").textContent = "Reload this page to use Mailcode on it";
  }
}

$("code").addEventListener("click", () => copy());
$("copy").addEventListener("click", () => copy());
$("again").addEventListener("click", () => load(true));
$("fill").addEventListener("click", async () => {
  const answer = await chrome.runtime.sendMessage({
    type: "mailcode-fill-tab",
    tabId: tab.id,
    code: current.code,
    text: `From ${senderName(current)}`,
  });
  if (answer?.filled) window.close();
  else say("No code field on this page", "warn");
});
$("open").addEventListener("click", async () => {
  await chrome.tabs.create({ url: current.link });
  window.close();
});
$("settings").addEventListener("click", () => chrome.runtime.openOptionsPage());
$("setup").addEventListener("click", () => chrome.runtime.openOptionsPage());

if (await updateIfChanged()) {
  // A newer version is in the folder: the extension restarts itself, which closes this popup.
  fail("Mailcode was updated", "Click the icon again.");
  showOnly("problem");
} else {
  [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  site = siteOf(tab?.url ?? "");
  $("site").hidden = !site;
  $("site").textContent = site.replace(/^www\./, "");
  showStatus();
  load(false);
}
