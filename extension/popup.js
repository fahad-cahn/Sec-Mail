import {
  ageText,
  clock,
  fetchCode,
  getEmails,
  getRecent,
  getSettings,
  getStatus,
  isTrusted,
  ISSUES_PAGE,
  linkHost,
  markUsed,
  pause,
  problemsText,
  record,
  senderDomain,
  setSiteRule,
  siteOf,
  siteRules,
  startService,
  updateIfChanged,
} from "./lib.js";
import "./motion.js";

const $ = (id) => document.getElementById(id);
let tab;
let site = "";
let current;
let shownAt = 0; // when `current` was shown, to keep its age ticking

const PARTS = ["waiting", "result", "problem", "fill", "open", "setup", "start", "resume", "copyLink", "copy", "again"];
function showOnly(...ids) {
  for (const id of PARTS) $(id).hidden = !ids.includes(id);
  // The envelope in the corner opens and closes while Mailcode waits.
  document.body.classList.toggle("waiting", ids.includes("waiting"));
}

function say(text, tone = "muted") {
  $("note").textContent = text;
  $("note").className = tone;
}

function fail(title, text = "") {
  $("problemTitle").textContent = title;
  $("problemText").textContent = text;
  const all = title + text;
  const action = /paused/i.test(all) ? "resume" : /stopped/i.test(all) ? "start" : /not set up|token/i.test(all) ? "setup" : "again";
  $("pauseHour").hidden = action !== "again";
  showOnly("problem", action);
  $("again").textContent = "Try again";
  $("again").className = "primary wide";
}

// A badge for a sender: the site's own icon when the email comes from the
// site that is open, otherwise the sender's initial.
function avatar(element, name, iconUrl) {
  element.replaceChildren();
  if (iconUrl) {
    const image = document.createElement("img");
    image.src = iconUrl;
    image.alt = "";
    image.addEventListener("error", () => avatar(element, name));
    element.append(image);
    return;
  }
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
  // Letters and digits together get the typeface where 0 and O cannot be confused.
  $("code").className = `cells fresh${code.length > 8 ? " long" : ""}${/[a-z]/i.test(code) ? " mixed" : ""}`;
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
  hop();
}

function hop() {
  $("code").classList.remove("fresh");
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

// The address the page behind the popup says its code was sent to, if it says.
async function pageAddress() {
  if (!site) return "";
  try {
    return (await chrome.tabs.sendMessage(tab.id, { type: "mailcode-status" }, { frameId: 0 })).address ?? "";
  } catch {
    return "";
  }
}

async function load(skipUsed) {
  showOnly("waiting");
  $("emails").hidden = true;
  let nothingFound = false;
  try {
    const result = await fetchCode(site, { wait: 30, skipUsed, to: await pageAddress() });
    const host = result.link ? linkHost(result.link) : "";
    if (result.paused_until) {
      fail("Mailcode is paused", `It starts again by itself at ${clock(result.paused_until)}.`);
      return;
    }
    $("pauseHour").hidden = false;
    if (!result.code && !host) {
      nothingFound = true;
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
      // Copied straight away; the cells turn green once they have all landed.
      if (await copy(result.code)) setTimeout(hop, 650 + result.code.length * 60);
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
    if (nothingFound) showEmails();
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

// No code was found: the last few emails themselves, in case the code is in
// one of them after all. A click on an email shows more of its text.
async function showEmails() {
  let items = [];
  try {
    items = await getEmails();
  } catch {
    // The list is only an extra; the message above it already says what is wrong.
  }
  $("emails").hidden = items.length === 0;
  $("emailList").replaceChildren(
    ...items.map((item) => {
      const row = document.createElement("li");
      const email = document.createElement("details");
      email.className = "email";
      const top = document.createElement("summary");
      const name = document.createElement("strong");
      name.textContent = senderName(item);
      name.title = item.sender_email;
      const age = document.createElement("span");
      age.className = "muted";
      age.textContent = `${ageText(item.age_seconds)} · ${item.account}`;
      const subject = document.createElement("span");
      subject.className = "subject";
      subject.textContent = item.subject || "(no subject)";
      const start = document.createElement("span");
      start.className = "muted start";
      start.textContent = item.text.slice(0, 160);
      top.append(name, age, subject, start);
      const text = document.createElement("p");
      text.textContent = item.text || "This email has no text.";
      email.append(top, text);
      row.append(email);
      return row;
    }),
  );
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
$("resume").addEventListener("click", async () => {
  try {
    await pause(0);
  } catch (error) {
    fail("Mailcode could not resume", error.message);
    return;
  }
  load(false);
});
$("pauseHour").addEventListener("click", async () => {
  try {
    const { paused_until: until } = await pause(60);
    fail("Mailcode is paused", `It starts again by itself at ${clock(until)}.`);
  } catch (error) {
    say(error.message, "warn");
  }
});
$("siteRule").addEventListener("change", async () => {
  await setSiteRule(site, $("siteRule").value);
  say({ auto: "Fills in by itself here", ask: "Will ask first here", never: "Off for this site" }[$("siteRule").value], "ok");
});

// "Report a problem": a short summary of what Mailcode saw, copied for pasting
// into a GitHub issue. It holds no code, no email text and no email address.
let reported = false;
$("report").addEventListener("click", async () => {
  if (reported) {
    chrome.tabs.create({ url: ISSUES_PAGE });
    return;
  }
  const lines = [
    "**Mailcode problem report**",
    "",
    `- Mailcode ${chrome.runtime.getManifest().version}`,
    `- Browser: ${navigator.userAgent.match(/(Edg|Firefox|Chrome)\/[\d.]+/)?.[0] ?? "unknown"}`,
    `- Site: ${site || "(not a web page)"}`,
    `- Rule for this site: ${(await siteRules())[site] ?? "automatic"}`,
  ];
  try {
    const seen = await chrome.tabs.sendMessage(tab.id, { type: "mailcode-diagnose" }, { frameId: 0 });
    lines.push("- What Mailcode sees on the page:", ...Object.entries(seen).map(([name, value]) => `  - ${name}: ${value}`));
  } catch {
    lines.push("- The page: Mailcode is not running in it (it needs a reload, or it is not a web page)");
  }
  try {
    const status = await getStatus();
    const boxes = Object.entries(status.accounts);
    lines.push(`- Service: running${status.paused_until ? ", paused" : ""}, ${boxes.length} ${boxes.length === 1 ? "mailbox" : "mailboxes"}`);
    boxes.forEach(([name, state], i) => lines.push(`  - Mailbox ${i + 1}: ${status.kinds?.[name] ?? "?"}, ${state === "ok" ? "working" : state}`));
    const recent = await getRecent(site);
    lines.push(`- Emails with a code or link in the last 10 minutes: ${recent.length}`);
    for (const item of recent) {
      const what = item.code ? `a code of ${item.code.length} characters` : `a ${item.link_kind ?? ""} link`;
      lines.push(`  - from ${senderDomain(item)}, ${ageText(item.age_seconds)}, ${what}, sender matches this site: ${item.site_match >= 2 ? "yes" : "no"}`);
    }
  } catch (error) {
    lines.push(`- Service: ${error.message}`);
  }
  lines.push("", "**What I expected:**", "", "**What happened instead:**", "");
  if (await copy(lines.join("\n"), "Report copied")) {
    reported = true;
    $("report").textContent = "Copied. Open GitHub to paste it";
  }
});

$("settings").addEventListener("click", () => chrome.runtime.openOptionsPage());
$("setup").addEventListener("click", () => chrome.runtime.openOptionsPage());

// The waiting cells breathe one after the other.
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
  $("siteRow").hidden = !site;
  if (site) $("siteRule").value = (await siteRules())[site] ?? "auto";
  load(false);
}
