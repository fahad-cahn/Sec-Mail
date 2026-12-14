import {
  ageText,
  fetchCode,
  getRecent,
  getSettings,
  getStatus,
  isTrusted,
  linkHost,
  markUsed,
  problemsText,
  record,
  senderDomain,
  siteOf,
  startService,
  updateIfChanged,
} from "./lib.js";

const $ = (id) => document.getElementById(id);
let tab;
let site = "";
let current;
let shownAt = 0; // when `current` was shown, to keep its age ticking

const PARTS = ["waiting", "result", "problem", "fill", "open", "setup", "start", "copyLink", "copy", "again"];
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
  const all = title + text;
  const action = /stopped/i.test(all) ? "start" : /not set up|token/i.test(all) ? "setup" : "again";
  showOnly("problem", action);
  $("again").textContent = "Try again";
  $("again").className = "primary wide";
}

// A badge for a sender: the site's own icon when the email comes from the
// site that is open, otherwise the sender's initial on a colour of its own.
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
  element.style.background = `hsl(${hash} 52% 42%)`;
  element.textContent = (name.trim()[0] ?? "?").toUpperCase();
}

const senderName = (item) => item.sender_name || item.sender_email.split("@")[0];

// The code, one character per cell, like the boxes it is going into.
function showCode(code) {
  const cells = [...code].map((char, i) => {
    const cell = document.createElement("span");
    cell.textContent = char;
    cell.style.setProperty("--i", i);
    return cell;
  });
  $("code").replaceChildren(...cells);
  $("code").className = code.length > 8 ? "cells long" : "cells";
}

async function copy(text, done = "Copied") {
  try {
    await navigator.clipboard.writeText(text);
    say(done, "ok");
    return true;
  } catch {
    say("Could not copy", "warn");
    return false;
  }
}

async function copyCode() {
  if (!(await copy(current.code))) return;
  // The cells turn green and hop, one after the other.
  $("code").classList.remove("copied");
  void $("code").offsetWidth;
  $("code").classList.add("copied");
  setTimeout(() => $("code").classList.remove("copied"), 1100);
}

function tick() {
  if (!current || $("result").hidden) return;
  const age = current.age_seconds + Math.round((Date.now() - shownAt) / 1000);
  $("when").textContent = `${ageText(age)} · ${current.account}`;
}
setInterval(tick, 1000);

async function load(skipUsed) {
  showOnly("waiting");
  try {
    const result = await fetchCode(site, { wait: 30, skipUsed });
    const host = result.link ? linkHost(result.link) : "";
    if (!result.code && !host) {
      const failed = problemsText(result.problems).trim();
      fail("No new code yet", failed || "Nothing with a code or a link arrived in the last 10 minutes.");
      return;
    }

    current = result;
    shownAt = Date.now();
    const trusted = await isTrusted(site, result);
    const canFill = trusted && Boolean(tab?.id);
    avatar($("avatar"), senderName(result), trusted ? tab?.favIconUrl : "");
    $("fromName").textContent = senderName(result);
    $("fromEmail").textContent = result.sender_email;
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
      await copyCode();
    } else {
      const verify = result.link_kind === "verify";
      $("linkTitle").textContent = verify ? "Verification link" : "Sign-in link";
      $("linkhost").textContent = host;
      $("open").textContent = verify ? "Verify email" : "Open sign-in link";
      $("open").title = result.link;
      showOnly("result", "open", "copyLink", "again");
    }
    tick();
    await markUsed(result.key);
    if (result.account !== "practice") {
      await record({ site, sender: senderDomain(result), kind: result.code ? "code" : "link", how: "popup" });
    }
  } catch (error) {
    fail(error.message.split(". ")[0], error.message.split(". ").slice(1).join(". "));
  } finally {
    showRecent();
    showStatus();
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
      ...items.map((item, i) => {
        const row = document.createElement("li");
        row.style.animationDelay = `${i * 40}ms`;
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
          // For opening it somewhere else, such as another browser.
          const copyLink = document.createElement("button");
          copyLink.className = "recent-code link";
          copyLink.textContent = "Copy link";
          copyLink.addEventListener("click", async () => {
            if (await copy(item.link, "Link copied")) copyLink.textContent = "Copied";
            setTimeout(() => (copyLink.textContent = "Copy link"), 1400);
          });
          row.append(badge, who, copyLink, button);
          return row;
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
    // Nothing is shown while all is well; the line only appears when something needs attention.
    $("service").hidden = allFine;
    $("service").className = "state caution";
    // A mailbox needs signing in to again: one click takes you to where that is done.
    $("service").title = allFine ? "" : "Click to fix this in the settings";
    $("service").style.cursor = allFine ? "" : "pointer";
    $("service").onclick = allFine ? null : () => chrome.tabs.create({ url: chrome.runtime.getURL("options.html#mailboxes") });
  } catch {
    $("service").textContent = (await getSettings()).paused ? "Mailcode is stopped" : "Service not running";
    $("service").className = "state caution";
    $("service").hidden = false;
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

$("code").addEventListener("click", copyCode);
$("copy").addEventListener("click", copyCode);
$("copyLink").addEventListener("click", () => copy(current.link, "Link copied"));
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
$("start").addEventListener("click", async () => {
  $("start").disabled = true;
  await startService();
  $("start").disabled = false;
  load(false);
});
$("settings").addEventListener("click", () => chrome.runtime.openOptionsPage());
$("setup").addEventListener("click", () => chrome.runtime.openOptionsPage());

// The waiting cells shimmer one after the other.
[...document.querySelectorAll(".cells.ghost span")].forEach((cell, i) => cell.style.setProperty("--i", i));

if (await updateIfChanged()) {
  // A newer version is in the folder: the extension restarts itself, which closes this popup.
  fail("Mailcode was updated", "Click the icon again.");
  showOnly("problem");
} else {
  [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  site = siteOf(tab?.url ?? "");
  $("site").hidden = !site;
  $("site").textContent = site.replace(/^www\./, "");
  load(false);
}
