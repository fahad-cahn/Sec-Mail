// Shared by the popup, the settings page and the background worker.

export const DEFAULT_ADDRESS = "http://127.0.0.1:8377";
// Only a sender on the site's own domain is trusted enough to fill the page.
export const SAME_DOMAIN = 2;
// Filling without being asked only happens for a code this young.
export const FRESH_SECONDS = 180;

export const DEFAULT_SETTINGS = {
  address: DEFAULT_ADDRESS,
  token: "",
  pageButton: true, // show a button next to code fields
  autoFill: true, // fill a fresh code from a matching sender without being asked
};

// An extension loaded from a folder keeps running the version it was loaded
// with until someone presses "reload" on Chrome's extensions page. This does
// that by itself: when the manifest in the folder has a different version
// from the one that is running, the extension reloads. Returns true when a
// reload was started. (An extension installed from a store never differs.)
export async function updateIfChanged() {
  try {
    const response = await fetch(chrome.runtime.getURL("manifest.json"), { cache: "no-store" });
    const onDisk = (await response.json()).version;
    if (onDisk && onDisk !== chrome.runtime.getManifest().version) {
      chrome.runtime.reload();
      return true;
    }
  } catch {
    // Not readable right now; try again next time.
  }
  return false;
}

export async function getSettings() {
  const saved = await chrome.storage.local.get(DEFAULT_SETTINGS);
  return { ...saved, address: saved.address.replace(/\/+$/, "") };
}

async function ask(path, settings) {
  let response;
  try {
    response = await fetch(settings.address + path, {
      headers: { Authorization: `Bearer ${settings.token}` },
      cache: "no-store",
    });
  } catch {
    throw new Error("The Mailcode service is not running on this computer.");
  }
  if (response.status === 401) throw new Error("The token is wrong. Check it in the settings.");
  if (!response.ok) throw new Error(`The Mailcode service answered with error ${response.status}.`);
  return response.json();
}

export async function getStatus(settings) {
  return ask("/v1/status", settings ?? (await getSettings()));
}

// The codes and sign-in links of the last few minutes, newest first.
export async function getRecent(site) {
  const { items } = await ask(`/v1/recent?${new URLSearchParams({ site })}`, await getSettings());
  return items;
}

// Emails already handed out in this browser session, so asking again brings the next one.
async function usedKeys() {
  return (await chrome.storage.session.get({ used: [] })).used;
}

export async function markUsed(key) {
  const used = (await usedKeys()).filter((k) => k !== key);
  used.push(key);
  await chrome.storage.session.set({ used: used.slice(-30) });
}

// The newest code (or sign-in link) for `site`. Waits up to `wait` seconds for
// the email to arrive. With `skipUsed`, emails already handed out are passed over.
export async function fetchCode(site, { wait = 30, skipUsed = false, skip = [] } = {}) {
  const settings = await getSettings();
  if (!settings.token) throw new Error("Not set up yet. Open the settings and paste the token.");
  const query = new URLSearchParams({ site, wait: String(wait) });
  const exclude = new Set(skip);
  if (skipUsed) for (const key of await usedKeys()) exclude.add(key);
  for (const key of exclude) query.append("exclude", key);
  return ask(`/v1/code?${query}`, settings);
}

// Senders the user chose to trust for a site, as { "site.example": ["sender.example"] }.
export async function trustedSenders() {
  return (await chrome.storage.local.get({ trustedSenders: {} })).trustedSenders;
}

export async function trustSender(site, sender) {
  const all = await trustedSenders();
  all[site] = [...new Set([...(all[site] ?? []), sender])];
  await chrome.storage.local.set({ trustedSenders: all });
}

export async function untrustSender(site, sender) {
  const all = await trustedSenders();
  all[site] = (all[site] ?? []).filter((s) => s !== sender);
  if (!all[site].length) delete all[site];
  await chrome.storage.local.set({ trustedSenders: all });
}

export function senderDomain(result) {
  return (result.sender_email ?? "").split("@").pop().toLowerCase();
}

// May this email's code be typed into a page on `site`? Yes when the sender is
// on the site's own domain, or the user said so for this site and sender.
export async function isTrusted(site, result) {
  if (result.site_match >= SAME_DOMAIN) return true;
  if (!site) return false;
  return ((await trustedSenders())[site] ?? []).includes(senderDomain(result));
}

export function siteOf(url) {
  try {
    const parsed = new URL(url);
    return parsed.protocol.startsWith("http") ? parsed.hostname : "";
  } catch {
    return "";
  }
}

// The host of a sign-in link, or "" when the link is not a plain https address.
export function linkHost(link) {
  try {
    const parsed = new URL(link);
    return parsed.protocol === "https:" ? parsed.host : "";
  } catch {
    return "";
  }
}

export function ageText(seconds) {
  if (seconds < 60) return `${seconds} s ago`;
  return `${Math.round(seconds / 60)} min ago`;
}

export function senderText(result) {
  return result.sender_name ? `${result.sender_name} <${result.sender_email}>` : result.sender_email;
}

export function problemsText(problems) {
  return Object.entries(problems ?? {})
    .map(([name, why]) => `\n${name}: ${why}`)
    .join("");
}

// Copy from the background worker, which has no page of its own: a hidden
// extension page does the copying. Returns whether it worked.
export async function copyInBackground(text) {
  try {
    if (!(await chrome.offscreen.hasDocument())) {
      await chrome.offscreen.createDocument({
        url: "offscreen.html",
        reasons: ["CLIPBOARD"],
        justification: "Copy the sign-in code to the clipboard.",
      });
    }
    const answer = await chrome.runtime.sendMessage({ type: "mailcode-copy", text });
    return answer === true;
  } catch {
    return false;
  } finally {
    await chrome.offscreen.closeDocument().catch(() => {});
  }
}
