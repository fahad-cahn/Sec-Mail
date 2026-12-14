// The one place that decides what a page is given.
//
// A page asks (through the content script, the shortcut or the popup); this
// worker gets the code from the local service and answers with a "delivery":
//
//   { kind: "code", code, copied, text }   fill `code` in; the sender is this site
//   { kind: "copied", text, good }         copied only; the code is NOT given to the page
//   { kind: "link", host, text }           the email has a sign-in link instead of a code
//   { kind: "none", text }                 nothing arrived, or something went wrong
//   { kind: "silent" }                     automatic check found nothing worth showing
//
// A code only ever reaches a page whose site matches the email's sender.

import {
  FRESH_SECONDS,
  SAME_DOMAIN,
  ageText,
  copyInBackground,
  fetchCode,
  linkHost,
  markUsed,
  problemsText,
  senderText,
  siteOf,
} from "./lib.js";

async function resolve(tab, { auto }) {
  const site = siteOf(tab.url ?? "");
  let result;
  try {
    result = await fetchCode(site, { wait: auto ? 20 : 30, skipUsed: true });
  } catch (error) {
    return auto ? { kind: "silent" } : { kind: "none", text: error.message };
  }

  const from = result.sender_email ? `From ${senderText(result)}, ${ageText(result.age_seconds)}` : "";
  const trusted = result.site_match >= SAME_DOMAIN;

  if (result.code) {
    if (auto) {
      // Unasked, only the clear case is acted on, and the clipboard is left alone.
      if (!trusted || result.age_seconds > FRESH_SECONDS) return { kind: "silent" };
      await markUsed(result.key);
      return { kind: "code", code: result.code, copied: false, text: from };
    }
    const copied = await copyInBackground(result.code);
    if (trusted) {
      await markUsed(result.key);
      return { kind: "code", code: result.code, copied, text: from };
    }
    if (!copied) {
      return {
        kind: "none",
        text: `A code arrived, but it could not be copied. Click the Mailcode icon to see it.\n${from}`,
      };
    }
    await markUsed(result.key);
    return {
      kind: "copied",
      good: false,
      text: `Code copied, but not filled in: the sender is not this site. Check before you paste.\n${from}`,
    };
  }

  if (auto) return { kind: "silent" };

  const host = result.link ? linkHost(result.link) : "";
  if (host) {
    await chrome.storage.session.set({ [`link:${tab.id}`]: { url: result.link, key: result.key } });
    return { kind: "link", host, text: `This email has a sign-in link instead of a code.\n${from}` };
  }
  return { kind: "none", text: `No new code arrived by email.${problemsText(result.problems)}` };
}

// Talk to the page's content script, putting it there first if the tab was
// opened before the extension was loaded.
async function toPage(tabId, message) {
  try {
    return await chrome.tabs.sendMessage(tabId, message, { frameId: 0 });
  } catch {
    await chrome.scripting.executeScript({ target: { tabId }, files: ["content.js"] });
    return chrome.tabs.sendMessage(tabId, message, { frameId: 0 });
  }
}

async function flashBadge(text, color) {
  await chrome.action.setBadgeBackgroundColor({ color });
  await chrome.action.setBadgeText({ text });
  setTimeout(() => chrome.action.setBadgeText({ text: "" }), 8000);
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

  if (message?.type === "mailcode-grab" && sender.tab) {
    resolve(sender.tab, { auto: message.auto === true }).then(reply, (error) =>
      reply({ kind: message.auto ? "silent" : "none", text: String(error?.message ?? error) }),
    );
    return true; // the answer comes later
  }

  if (message?.type === "mailcode-open-link" && sender.tab) {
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

  // From the popup: fill a code the user is looking at into the tab behind it.
  const fromOwnPage = sender.url?.startsWith(chrome.runtime.getURL(""));
  if (message?.type === "mailcode-fill-tab" && fromOwnPage) {
    toPage(message.tabId, {
      type: "mailcode-apply",
      delivery: { kind: "code", code: message.code, copied: true, text: message.text },
    }).then(
      (answer) => reply(answer),
      () => reply({ filled: false }),
    );
    return true;
  }
});

chrome.runtime.onInstalled.addListener(({ reason }) => {
  if (reason === "install") chrome.runtime.openOptionsPage();
});
