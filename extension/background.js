// Handles the keyboard shortcut: get the code, copy it, and fill it in when
// the email really comes from the site that is open.

import { SAME_DOMAIN, ageText, copyInBackground, deliverInPage, fetchCode, markUsed, senderText, siteOf } from "./lib.js";

async function inPage(tabId, payload) {
  const [injected] = await chrome.scripting.executeScript({
    target: { tabId },
    func: deliverInPage,
    args: [payload],
  });
  return injected?.result;
}

async function flashBadge(text, color) {
  await chrome.action.setBadgeBackgroundColor({ color });
  await chrome.action.setBadgeText({ text });
  setTimeout(() => chrome.action.setBadgeText({ text: "" }), 8000);
}

async function grabForTab(tab) {
  const site = siteOf(tab.url ?? "");
  try {
    await inPage(tab.id, { notice: "Looking for the emailed code…" });
  } catch {
    // Pages like chrome:// cannot show a notice or take a copy. The popup still works there.
    await flashBadge("!", "#9a3412");
    return;
  }

  try {
    const result = await fetchCode(site, { wait: 30, skipUsed: true });
    if (!result.code) {
      const failed = Object.keys(result.problems ?? {});
      const extra = failed.length ? `\nCould not read: ${failed.join(", ")}` : "";
      await inPage(tab.id, { notice: `No new code arrived by email.${extra}`, good: false });
      return;
    }
    const trusted = result.site_match >= SAME_DOMAIN;
    const from = `From ${senderText(result)}, ${ageText(result.age_seconds)}`;
    const warning = trusted ? "" : "\nNot filled in: the sender is not this site. Check before you paste.";
    const copied = await copyInBackground(result.code);
    await inPage(tab.id, { code: result.code, fill: trusted, copied, notice: from + warning, good: trusted });
    await markUsed(result.key);
    await flashBadge("✓", "#1f3a8a");
  } catch (error) {
    await inPage(tab.id, { notice: error.message, good: false }).catch(() => {});
    await flashBadge("!", "#9a3412");
  }
}

chrome.commands.onCommand.addListener(async (command, tab) => {
  if (command !== "grab-code") return;
  const target = tab ?? (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0];
  if (target?.id) await grabForTab(target);
});

chrome.runtime.onInstalled.addListener(({ reason }) => {
  if (reason === "install") chrome.runtime.openOptionsPage();
});
