// The one place that decides what a page is given.
//
// A page asks (through the content script, the shortcut or the popup); this
// worker gets the code from the local service and answers with a "delivery":
//
//   { kind: "code", code, copied, text }          fill `code` in: the sender is trusted for this site
//   { kind: "show", code, copied, sender, text }  show `code` but do not fill it: the sender is not this site
//   { kind: "link", host, words, trusted, text } the email has a link to click instead of a code
//   { kind: "none", text }                        nothing arrived, or something went wrong
//   { kind: "silent", skip? }                     a background check found nothing worth showing
//
// A code is only typed into a page when the email's sender is on that site's
// domain, or the user chose to trust that sender for that site. A code that is
// only shown sits in the extension's own sealed part of the page.

import {
  FRESH_SECONDS,
  addDot,
  ageText,
  boxName,
  checkProblems,
  clock,
  copyInBackground,
  fetchCode,
  getLinks,
  getSettings,
  isTrusted,
  knownBoxes,
  linkHost,
  linkWords,
  markUsed,
  problemsText,
  readBoxes,
  senderDomain,
  senderText,
  siteOf,
  siteRules,
  pair,
  showBadge,
  trustSender,
  updateIfChanged,
  usedKeys,
  warm,
} from "./lib.js";

// Older versions kept a list of the sites Sec-Mail helped with, and had switches
// for the button and the update check. Those are gone, so what they saved goes too.
chrome.storage.local.remove(["history", "pageButton", "updateCheck", "updateCheckedAt", "latestVersion"]);

async function decide(tab, { auto, watching = 0, skip = [], to = "", frameUrl, again = false, given = [] }) {
  const site = siteOf(frameUrl ?? tab.url ?? "");
  // A site with its own rule ("never" or "always ask") gets nothing unasked.
  if (auto && (await siteRules())[site]) return { kind: "silent", stop: true };
  let result;
  try {
    // Asked for with an empty box: the newest code may be one used before, when
    // it was typed in on this very page, or is so new that it is the one meant.
    if (again) {
      const newest = await fetchCode(site, { wait: 0, to });
      const meant = given.includes(newest.key) || newest.age_seconds <= FRESH_SECONDS;
      if (newest.code && meant && (await isTrusted(site, newest))) result = newest;
    }
    result ??= await fetchCode(site, { wait: auto ? 10 : 30, skipUsed: true, skip, to });
  } catch (error) {
    // Service not reachable: an unasked wait asks again in a few seconds, not every 300 ms.
    return auto ? { kind: "silent", retryIn: 5000 } : { kind: "none", text: error.message };
  }

  if (result.paused_until) {
    if (auto) return { kind: "silent", stop: true };
    return { kind: "none", text: `Sec-Mail is paused until ${clock(result.paused_until)}. Click the Sec-Mail icon to resume.` };
  }

  const from = result.sender_email ? `From ${senderText(result)}, ${ageText(result.age_seconds)}` : "";

  if (result.code) {
    const trusted = await isTrusted(site, result);
    // The page reports back once it has shown the code ("mailcode-used"); only
    // then is the email passed over next time. A page that was closed while
    // waiting must not use a code up.
    const shown = { code: result.code, key: result.key, account: result.account, sender: senderDomain(result), text: from };
    if (auto) {
      // Unasked, the clipboard is left alone and only a fresh code counts.
      if (result.age_seconds > FRESH_SECONDS) return { kind: "silent", skip: result.key };
      if (trusted) return { kind: "code", copied: false, ...shown };
      // Another sender: only when the email arrived while this page was
      // already waiting for a code, which ties the two together.
      if (result.age_seconds <= watching + 15) return { kind: "show", copied: false, ...shown };
      return { kind: "silent", skip: result.key };
    }
    const copied = await copyInBackground(result.code);
    return { kind: trusted ? "code" : "show", copied, ...shown };
  }

  const host = result.link ? linkHost(result.link) : "";
  if (host) {
    // Unasked, a link is only offered when its email arrived while the page
    // was waiting. It is never opened without a click.
    if (auto && result.age_seconds > watching + 15) return { kind: "silent", skip: result.key };
    // And only from the page's own site: an email from anyone else that says
    // "click to verify" is exactly what a phishing email looks like. Such a
    // link is still there in the popup, for a user who goes looking for it.
    const linkTrusted = await isTrusted(site, result);
    if (auto && !linkTrusted) return { kind: "silent", skip: result.key };
    return linkDelivery(tab, result, linkTrusted);
  }
  if (auto) return { kind: "silent", skip: result.key };
  const problems = problemsText(result.problems);
  return { kind: "none", quiet: !problems.trim(), text: `No new code arrived by email.${problems}` };
}

// ---- Links that arrive by themselves ----------------------------------------------
// A new link from the site in front gets a card on that page, whatever the page says.
// Any other link only puts a dot on the icon: an email from elsewhere that wants a
// click is what a phishing email looks like.

const QUICK_MS = 3 * 60_000; // how long to look closely once an email is expected
const RETRY_MS = 5 * 60_000; // the service cannot be reached: leave it for a while

// The site's own icon for the card, as a small PNG in base64, or "". It goes over as
// bytes and is drawn there: a page's rules may forbid loading a picture.
async function siteIcon(url) {
  try {
    if (!url) return "";
    const file = await fetch(url, { credentials: "omit", cache: "force-cache", signal: AbortSignal.timeout(1500) });
    const picture = await createImageBitmap(await file.blob());
    const canvas = new OffscreenCanvas(40, 40);
    const scale = 40 / Math.max(picture.width, picture.height);
    const [width, height] = [picture.width * scale, picture.height * scale];
    const draw = canvas.getContext("2d");
    draw.imageSmoothingQuality = "high";
    draw.drawImage(picture, (40 - width) / 2, (40 - height) / 2, width, height);
    const bytes = new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer());
    return btoa(String.fromCharCode(...bytes));
  } catch {
    return ""; // no icon, or a kind that cannot be read here: the card shows a letter
  }
}

// The mailbox the email came to. Not known yet: asked for, but the card does not wait long.
async function mailboxOf(result) {
  const box = (await knownBoxes())[result.account] ?? (await Promise.race([
    readBoxes().then((boxes) => boxes[result.account], () => undefined),
    new Promise((done) => setTimeout(done, 1500)),
  ]));
  return { name: boxName(result, box), provider: box?.provider ?? "" };
}

async function linkDelivery(tab, result, trusted) {
  await chrome.storage.session.set({ [`link:${tab.id}`]: { url: result.link, key: result.key } });
  return {
    kind: "link",
    key: result.key,
    account: result.account,
    sender: senderDomain(result),
    host: linkHost(result.link),
    words: linkWords(result.link_kind),
    trusted,
    from: result.sender_name || senderDomain(result),
    email: result.sender_email ?? "",
    mailbox: await mailboxOf(result),
    icon: trusted ? await siteIcon(tab.favIconUrl) : "", // never next to someone else's email
    iconUrl: trusted ? tab.favIconUrl ?? "" : "",
  };
}

// Each link gets one card, also when a waiting page and the look below find it at the
// same moment. The page asks just before it shows one; true for the first to ask.
let cardTurn = Promise.resolve();
function firstCard(key) {
  const mine = cardTurn.then(async () => {
    const { carded } = await chrome.storage.session.get({ carded: [] });
    if (carded.includes(key)) return false;
    await chrome.storage.session.set({ carded: [...carded, key].slice(-30) });
    return true;
  });
  cardTurn = mine.catch(() => {});
  return mine;
}

let offering = false;
async function offerLinks(waiting) {
  if (offering) return;
  offering = true;
  try {
    const { token, paused, autoFill } = await getSettings();
    const { linksRetryAt, carded, noticed } = await chrome.storage.session.get({ linksRetryAt: 0, carded: [], noticed: [] });
    if (!token || paused || !autoFill || Date.now() < linksRetryAt) return;
    const front = async () => (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0];
    let tab = await front();
    const site = siteOf(tab?.url ?? "");
    let items;
    try {
      items = await getLinks(site, waiting);
    } catch {
      await chrome.storage.session.set({ linksRetryAt: Date.now() + RETRY_MS });
      return;
    }
    const seen = new Set([...carded, ...noticed, ...(await usedKeys())]);
    const fresh = items.filter((item) => !seen.has(item.key) && linkHost(item.link));
    if (!fresh.length) return;
    // The look took a moment: is that page still the one in front?
    const now = await front();
    const same = now?.id === tab?.id && siteOf(now?.url ?? "") === site;
    tab = now;
    let mine;
    if (same && site && !(await siteRules())[site]) {
      for (const item of fresh) if (!mine && (await isTrusted(site, item))) mine = item;
    }
    // One card or one dot says it; the others are in the popup too.
    await chrome.storage.session.set({ noticed: [...noticed, ...fresh.map((item) => item.key)].slice(-30) });
    if (mine) {
      if (tab.url === mine.link) return;
      try {
        await toPage(tab.id, { type: "mailcode-apply", delivery: await linkDelivery(tab, mine, true) }, 0);
        return;
      } catch {
        // A page that cannot be reached: the dot it is.
      }
    }
    const newest = mine ?? fresh[0];
    await addDot(newest.key, senderDomain(newest));
  } finally {
    offering = false;
  }
}

// An email is probably on its way: look every two seconds for a few minutes.
let quickUntil = 0;
let quick = false;
async function expectLink() {
  quickUntil = Date.now() + QUICK_MS;
  if (quick) return;
  quick = true;
  try {
    while (Date.now() < quickUntil) {
      await offerLinks(true);
      await new Promise((done) => setTimeout(done, 2000));
    }
  } finally {
    quick = false;
  }
}

// Talk to the page's content script, putting it there first if the tab was
// opened before the extension was loaded.
// Which frame of the tab holds the code field: the page itself (frame 0) unless
// the field sits in a frame loaded from another address.
async function fieldFrame(tabId) {
  try {
    const frames = await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      func: () => ({ field: globalThis.__mailcodeHasField?.() === true, host: location.hostname }),
    });
    // Only the page itself, or a frame on the same site as it (a sign-in box
    // on login.example.com inside example.com). Never an advert or widget
    // from somewhere else.
    const top = frames.find((frame) => frame.frameId === 0)?.result?.host ?? "";
    const sameSite = (host) => host === top || host.endsWith(`.${top}`) || top.endsWith(`.${host}`) ||
      (host.split(".").slice(-2).join(".") === top.split(".").slice(-2).join(".") && top.split(".").length > 2);
    return frames.find((frame) => frame.result?.field && sameSite(frame.result.host))?.frameId ?? 0;
  } catch {
    return 0;
  }
}

async function toPage(tabId, message, frameId) {
  const send = async () => chrome.tabs.sendMessage(tabId, message, { frameId: frameId ?? (await fieldFrame(tabId)) });
  try {
    return await send();
  } catch {
    await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, files: ["content.js"] });
    return send();
  }
}

async function flashBadge(text, color) {
  await chrome.action.setBadgeBackgroundColor({ color });
  await chrome.action.setBadgeText({ text });
  setTimeout(showBadge, 8000); // back to showing whether a mailbox needs attention
}

chrome.commands.onCommand.addListener(async (command, tab) => {
  if (command !== "grab-code") return;
  const target = tab ?? (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0];
  if (!target?.id) return;
  try {
    // The content script shows its own progress, asks us for the delivery and applies it.
    await toPage(target.id, { type: "mailcode-start" });
  } catch {
    // Pages like chrome:// cannot be reached. The popup still works there.
    await flashBadge("!", "#9a3412");
  }
});

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id) return;
  const type = message?.type;

  if (type === "mailcode-warm" && sender.tab) {
    warm();
    expectLink();
    return;
  }

  if (type === "mailcode-grab" && sender.tab) {
    const auto = message.auto === true;
    const options = {
      auto,
      watching: Number(message.watching) || 0,
      skip: Array.isArray(message.skip) ? message.skip.slice(-30).map(String) : [],
      to: String(message.to ?? "").slice(0, 254), // the address the page says it emailed
      frameUrl: sender.frameId ? sender.url : undefined,
      again: !auto && message.again === true,
      given: Array.isArray(message.given) ? message.given.slice(-30).map(String) : [],
    };
    decide(sender.tab, options).then(reply, (error) =>
      reply({ kind: auto ? "silent" : "none", text: String(error?.message ?? error) }),
    );
    return true; // the answer comes later
  }

  // The link itself stays here; the page only ever asks for it to be opened or copied.
  if (type === "mailcode-copy-link" && sender.tab) {
    const name = `link:${sender.tab.id}`;
    chrome.storage.session.get(name).then(async (stored) => {
      const link = stored[name];
      reply(Boolean(link && linkHost(link.url)) && (await copyInBackground(link.url)));
    });
    return true;
  }

  if (type === "mailcode-open-link" && sender.tab) {
    const name = `link:${sender.tab.id}`;
    chrome.storage.session.get(name).then(async (stored) => {
      const link = stored[name];
      if (link && linkHost(link.url)) {
        await chrome.tabs.create({ url: link.url, index: sender.tab.index + 1 });
        await markUsed(link.key);
        await chrome.storage.session.remove(name);
      }
      reply(true);
    });
    return true;
  }

  // "Always fill codes from this sender here", clicked in the page notice.
  if (type === "mailcode-trust" && sender.tab) {
    const site = siteOf((sender.frameId ? sender.url : sender.tab.url) ?? "");
    const from = String(message.sender ?? "");
    if (site && /^[a-z0-9.-]+$/.test(from)) trustSender(site, from).then(() => reply(true));
    else reply(false);
    return true;
  }

  if (type === "mailcode-first-card" && sender.tab) {
    firstCard(String(message.key ?? "")).then(reply);
    return true;
  }

  if (type === "mailcode-used" && sender.tab) {
    markUsed(String(message.key ?? "")).then(() => reply(true));
    return true;
  }

  if (type === "mailcode-copy-text" && sender.tab) {
    copyInBackground(String(message.text ?? "").slice(0, 64)).then(reply);
    return true;
  }

  // From the popup: fill a code the user is looking at into the tab behind it.
  const fromOwnPage = sender.url?.startsWith(chrome.runtime.getURL(""));
  if (type === "mailcode-fill-tab" && fromOwnPage) {
    toPage(message.tabId, {
      type: "mailcode-apply",
      delivery: { kind: "code", code: message.code, key: message.key, copied: true, text: message.text },
    }).then(
      (answer) => reply(answer),
      () => reply({ filled: false }),
    );
    return true;
  }
});

chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  if (reason === "install") chrome.tabs.create({ url: chrome.runtime.getURL("welcome.html") });
  // Tabs that were already open have no content script (or a dead one from
  // the version before): put the current one in, so nobody has to reload pages.
  for (const tab of await chrome.tabs.query({ url: ["http://*/*", "https://*/*"] })) {
    chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, files: ["content.js"] }).catch(() => {});
  }
});

// Pick up a newer version from the extension's folder without anyone pressing "reload".
updateIfChanged();
// Reloading closes the settings page. When "Update" was clicked there, open it again.
chrome.storage.local.get({ reopen: 0 }).then(async ({ reopen }) => {
  if (!reopen) return;
  await chrome.storage.local.remove("reopen");
  if (Date.now() - reopen < 60_000) chrome.tabs.create({ url: chrome.runtime.getURL("options.html?updated#settings") });
});
// A fresh install has no token yet: ask the helper for it, so pages work at once.
chrome.storage.local.get({ token: "" }).then(({ token }) => token || pair());
chrome.runtime.onStartup.addListener(updateIfChanged);
// `alarms` is missing only while a version from before it was added is still loaded.
chrome.alarms?.create("mailcode-update", { periodInMinutes: 1 });
chrome.alarms?.create("mailcode-links", { periodInMinutes: 0.5 });
chrome.alarms?.onAlarm.addListener(async (alarm) => {
  if (alarm.name === "mailcode-links") {
    await offerLinks(false);
    await showBadge(); // a dot goes away after a few minutes
    return;
  }
  if (alarm.name !== "mailcode-update") return;
  if (await updateIfChanged()) return;
  // Every five minutes: does a mailbox need signing in to again?
  const { ticks = 0 } = await chrome.storage.session.get("ticks");
  await chrome.storage.session.set({ ticks: ticks + 1 });
  if (ticks % 5 === 0) {
    await checkProblems();
  }
});
showBadge();
