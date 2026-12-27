import {
  ageText,
  clock,
  fetchCode,
  getEmails,
  getRecent,
  getSettings,
  getStatus,
  isTrusted,
  linkHost,
  linkWords,
  markUsed,
  pause,
  problemsText,
  providerOf,
  siteOf,
  startService,
  updateIfChanged,
} from "./lib.js";
import "./motion.js";

const $ = (id) => document.getElementById(id);
let tab;
let site = "";
let current;
let shownAt = 0; // when `current` was shown, to keep its age ticking
let listed = new Set(); // the emails that came before the one shown

const PARTS = ["waiting", "result", "problem", "open", "setup", "start", "resume", "copyLink", "again"];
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
  const action = /paused/i.test(all) ? "resume" : /stopped/i.test(all) ? "start" : /not set up|token/i.test(all) ? "setup" : "again";
  showOnly("problem", action);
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

async function copy(text) {
  try {
    await navigator.clipboard.writeText(text);
    say("");
    return true;
  } catch {
    say("Could not copy", "warn");
    return false;
  }
}

// The button itself says that it worked, for a moment.
async function copyWith(button, text) {
  if (!(await copy(text))) return false;
  const label = (button.dataset.label ??= button.textContent);
  button.textContent = "Copied";
  setTimeout(() => (button.textContent = label), 1400);
  return true;
}

// A click on the code copies it and types it into the page's code box, if there
// is one. A code from someone other than the site is only copied.
async function useCode() {
  const item = current;
  if (await copy(item.code)) hop();
  if (!(await isTrusted(site, item)) || !(await pageHasField())) return;
  const answer = await chrome.runtime
    .sendMessage({
      type: "mailcode-fill-tab",
      tabId: tab.id,
      code: item.code,
      key: item.key,
      text: `From ${senderName(item)}`,
    })
    .catch(() => null);
  if (answer?.filled) window.close();
}

function hop() {
  $("code").classList.remove("fresh");
  // The cells turn dark and hop, one after the other.
  $("code").classList.remove("copied");
  void $("code").offsetWidth;
  $("code").classList.add("copied");
  setTimeout(() => $("code").classList.remove("copied"), 1100);
}

const currentAge = () => current.age_seconds + Math.round((Date.now() - shownAt) / 1000);

function tick() {
  if (!current || $("result").hidden) return;
  // From someone other than the site: who exactly matters more than when.
  $("fromEmail").textContent = $("match").hidden
    ? ageText(currentAge())
    : current.sender_email;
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

async function load() {
  showOnly("waiting");
  current = undefined;
  $("emails").hidden = true;
  let nothingFound = false;
  showRecent(); // what is already there can be used while waiting
  try {
    const result = await fetchCode(site, { wait: 30, to: await pageAddress(), older: true });
    const host = result.link ? linkHost(result.link) : "";
    if (result.paused_until) {
      fail("Sec-Mail is paused", `It starts again by itself at ${clock(result.paused_until)}.`);
      return;
    }
    if (!result.code && !host) {
      nothingFound = true;
      const failed = problemsText(result.problems).trim();
      fail("No new code yet", failed || "Nothing with a code or a link arrived in the last 10 minutes.");
      return;
    }

    await show(result);
  } catch (error) {
    fail(error.message.split(". ")[0], error.message.split(". ").slice(1).join(". "));
  } finally {
    if (nothingFound) showEmails();
    showStatus();
    await showRecent();
  }
  if (current && !$("result").hidden) watchForNewer();
}

// Which mailbox the email came to: its icon, and the name the user gave it.
async function showBox(item) {
  const draw = (box = {}) => {
    const name = document.createElement("span");
    name.textContent = item.mailbox || box.address?.split("@")[0] || item.account;
    $("box").title = box.address || name.textContent;
    $("box").replaceChildren(name);
    if (!box.provider) return;
    const icon = document.createElement("img");
    icon.src = `icons/${box.provider}.svg`;
    icon.alt = "";
    $("box").prepend(icon);
  };
  // Remembered while the browser is open, so the icon is there at once.
  const { boxes } = await chrome.storage.session.get({ boxes: {} });
  draw(boxes[item.account]);
  try {
    const { accounts, addresses, kinds, hosts } = await getStatus();
    const now = Object.fromEntries(
      Object.keys(accounts).map((name) => [
        name,
        { address: addresses?.[name] ?? "", provider: providerOf(kinds?.[name], hosts?.[name]) },
      ]),
    );
    await chrome.storage.session.set({ boxes: now });
    if (current === item) draw(now[item.account]);
  } catch {
    // Without it the name alone is shown.
  }
}

// Is there a box for a code on the page, or in one of its frames?
async function pageHasField() {
  try {
    const frames = await chrome.scripting.executeScript({
      target: { tabId: tab.id, allFrames: true },
      func: () => globalThis.__mailcodeHasField?.() === true,
    });
    return frames.some((frame) => frame.result);
  } catch {
    return false; // a page no extension may touch
  }
}

// Puts a code or a link in the big card.
async function show(result) {
  const host = result.link ? linkHost(result.link) : "";
  current = result;
  shownAt = Date.now();
  const trusted = await isTrusted(site, result);
  avatar($("avatar"), senderName(result), trusted ? tab?.favIconUrl : "");
  $("fromName").textContent = senderName(result);
  $("fromName").title = result.sender_email;
  $("match").hidden = !site || trusted; // only said when there is something to look out for
  // Next to a warning there is no room for it, and the warning matters more.
  $("box").hidden = !$("match").hidden;
  showBox(result);
  $("code").hidden = !result.code;
  $("linkbox").hidden = Boolean(result.code);
  say("");

  if (result.code) {
    showCode(result.code);
    showOnly("result");
    $("code").title = trusted ? "Copy and fill in" : "Copy the code";
    $("code").setAttribute("aria-label", `${$("code").title}: ${result.code}`);
    // Copied straight away; the cells turn dark once they have all landed.
    if (await copy(result.code)) setTimeout(hop, 650 + result.code.length * 60);
  } else {
    const words = linkWords(result.link_kind);
    $("linkTitle").textContent = words.title;
    $("linkhost").textContent = host;
    $("open").textContent = words.open;
    $("open").title = result.link;
    showOnly("result", "open", "copyLink");
  }
  tick();
  await markUsed(result.key);
}

const pauseBriefly = (ms) => new Promise((done) => setTimeout(done, ms));

// As long as the popup is open it keeps looking for a newer email, such as after
// "send me another code". What is shown stays until one is really there; then it
// moves down to "Earlier".
async function watchForNewer() {
  const before = current;
  const passed = new Set([before.key]);
  const over = () => current !== before || $("result").hidden; // paused, or loaded again
  while (!over()) {
    try {
      // Passed over: this one, what is under "Earlier", and anything older.
      const age = currentAge();
      for (const item of await getRecent(site)) {
        if (listed.has(item.key) || item.age_seconds >= age) passed.add(item.key);
      }
      const result = await fetchCode(site, { wait: 30, skip: [...passed], to: await pageAddress() });
      if (over()) return;
      if (result.paused_until) {
        fail("Sec-Mail is paused", `It starts again by itself at ${clock(result.paused_until)}.`);
        return;
      }
      if (!result.key) continue;
      passed.add(result.key);
      // Someone else's email does not push out the site's own; it shows under "Earlier".
      if (result.site_match >= before.site_match && (result.code || linkHost(result.link ?? ""))) {
        previous = before.key;
        await show(result);
        await showRecent();
        watchForNewer();
        return;
      }
      await showRecent();
    } catch {
      await pauseBriefly(5000); // the service may be restarting; what is shown is still good
    }
  }
}

// The code or link before this one, one click away.
let previous = "";
async function showRecent() {
  try {
    const items = (await getRecent(site)).filter(
      (item) => item.key !== current?.key && (item.code || linkHost(item.link ?? "")),
    );
    listed = new Set(items.map((item) => item.key));
    // What was in the big card until just now comes first, then the newest.
    items.sort((a, b) => (b.key === previous) - (a.key === previous));
    $("recent").hidden = items.length === 0;
    $("recentList").replaceChildren(
      ...items.slice(0, 1).map((item) => {
        const row = document.createElement("li");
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
          button.textContent = linkWords(item.link_kind).short;
          button.title = `Opens ${linkHost(item.link)}`;
          button.addEventListener("click", () => chrome.tabs.create({ url: item.link }));
          // For opening it somewhere else, such as another browser.
          const copyLink = document.createElement("button");
          copyLink.className = "recent-code link";
          copyLink.textContent = "Copy link";
          copyLink.addEventListener("click", async () => {
            if (await copy(item.link)) copyLink.textContent = "Copied";
            setTimeout(() => (copyLink.textContent = "Copy link"), 1400);
          });
          row.append(who, copyLink, button);
          return row;
        }
        row.append(who, button);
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
      age.textContent = `${ageText(item.age_seconds)} · ${item.mailbox || item.account}`;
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

// The line at the bottom: is the service there, and what does Sec-Mail see on this page?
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
    $("service").textContent = (await getSettings()).paused ? "Sec-Mail is stopped" : "Service not running";
    $("service").className = "state caution";
    $("service").hidden = false;
  }
  if (!site) return;
  try {
    await chrome.tabs.sendMessage(tab.id, { type: "mailcode-status" }, { frameId: 0 });
    $("page").textContent = "";
  } catch {
    $("page").textContent = "Reload this page to use Sec-Mail on it";
  }
}

$("code").addEventListener("click", useCode);
$("copyLink").addEventListener("click", () => copyWith($("copyLink"), current.link));
$("again").addEventListener("click", load);
$("open").addEventListener("click", async () => {
  await chrome.tabs.create({ url: current.link });
  window.close();
});
$("start").addEventListener("click", async () => {
  $("start").disabled = true;
  await startService();
  $("start").disabled = false;
  load();
});
$("resume").addEventListener("click", async () => {
  try {
    await pause(0);
  } catch (error) {
    fail("Sec-Mail could not resume", error.message);
    return;
  }
  load();
});
$("settings").addEventListener("click", () => chrome.runtime.openOptionsPage());
$("setup").addEventListener("click", () => chrome.runtime.openOptionsPage());

// The waiting cells breathe one after the other.
[...document.querySelectorAll(".cells.ghost span")].forEach((cell, i) => cell.style.setProperty("--i", i));

if (await updateIfChanged()) {
  // A newer version is in the folder: the extension restarts itself, which closes this popup.
  fail("Sec-Mail was updated", "Click the icon again.");
  showOnly("problem");
} else {
  [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  site = siteOf(tab?.url ?? "");
  load();
}
