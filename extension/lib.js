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
  paused: false, // the user stopped the service; do not start it again unasked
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

// ---- Windows or Mac ---------------------------------------------------------
// The wording differs a little: the installer's name, and what "starts with
// the computer" is called.
export const MAC = /mac/i.test(globalThis.navigator?.userAgentData?.platform ?? globalThis.navigator?.platform ?? "");
export const INSTALLER = MAC ? "Install.command" : "Install.cmd";
export const onMac = (windowsWording, macWording) => (MAC ? macWording : windowsWording);
// Firefox and the browsers built on it (Zen, LibreWolf, …).
export const FIREFOX = chrome.runtime.getURL("").startsWith("moz-extension://");

// ---- The helper on this computer -------------------------------------------
// Install.cmd registers a small helper program that only this extension may
// start. It tells the extension where the service is and what its token is,
// and can start and stop the service. That is what makes setup-by-hand
// unnecessary. Every call answers null when the helper is not installed.

const HELPER = "com.mailcode.host";

export async function helper(message) {
  try {
    // In Firefox the extension's address differs on every computer; telling
    // the helper lets the service know these calls are Sec-Mail's own.
    if (FIREFOX) message = { ...message, origin: new URL(chrome.runtime.getURL("")).origin };
    const answer = await chrome.runtime.sendNativeMessage(HELPER, message);
    return answer?.ok ? answer : null;
  } catch {
    return null;
  }
}

// Take the service's address and token from the helper's answer.
async function adopt(info) {
  if (info) await chrome.storage.local.set({ address: info.address, token: info.token });
  return info;
}

export const pair = async () => adopt(await helper({ cmd: "info" }));

// `byUser`: a Start button was pressed. Starting on its own (a page with a
// code box) never overrides a Stop the user chose in the tray or menu bar.
export async function startService(byUser = true) {
  if (byUser) await chrome.storage.local.set({ paused: false });
  return adopt(await helper({ cmd: "start", byUser }));
}

export async function stopService() {
  // Remembered, so the extension does not start it again behind the user's back.
  await chrome.storage.local.set({ paused: true });
  const stopped = await helper({ cmd: "stop" });
  // Without the helper, ask the service itself to stop.
  if (!stopped) await send("/v1/shutdown", "POST", await getSettings());
  return stopped;
}

export const setAutostart = (on) => helper({ cmd: "autostart", on });

// ---- Talking to the service --------------------------------------------------

async function send(path, method, settings, body) {
  try {
    return await fetch(settings.address + path, {
      method,
      headers: { Authorization: `Bearer ${settings.token}` },
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: "no-store",
    });
  } catch {
    return null; // nothing is listening there
  }
}

// One request to the service. It repairs what it can on the way: no token yet
// (asks the helper), service not running (starts it, unless the user stopped
// it), token changed (asks the helper again).
async function ask(path, method = "GET", body = undefined) {
  let settings = await getSettings();
  if (!settings.token && (await pair())) settings = await getSettings();
  if (!settings.token) throw new Error(`Not set up yet. Run ${INSTALLER} in the Sec-Mail folder first.`);

  let response = await send(path, method, settings, body);
  if (!response && !settings.paused && (await startService(false))) {
    settings = await getSettings();
    response = await send(path, method, settings, body);
  }
  if (response?.status === 401 && (await pair())) {
    settings = await getSettings();
    response = await send(path, method, settings, body);
  }

  if (!response) {
    throw new Error(
      settings.paused
        ? "Sec-Mail is stopped. Start it again in the settings."
        : "The Sec-Mail service is not running on this computer.",
    );
  }
  if (response.status === 401) throw new Error("The token is wrong. Check it in the settings.");
  if (!response.ok) {
    const problem = (await response.json().catch(() => ({}))).error;
    // The service explains what the user can do in a full sentence; short codes are not for showing.
    throw new Error(/\s/.test(problem ?? "") ? problem : `The Sec-Mail service answered with error ${response.status}.`);
  }
  return response.json();
}

export const getStatus = () => ask("/v1/status");

// "gmail" or "outlook" (also for a mailbox added with an app password), or "" for the rest.
export function providerOf(kind, host = "") {
  if (kind === "gmail" || /(^|\.)(gmail|googlemail)\.com$/.test(host)) return "gmail";
  if (kind === "outlook" || /(^|\.)(outlook|office365)\.com$/.test(host)) return "outlook";
  return "";
}

// Each mailbox's address and provider, by its name. Remembered while the browser is open.
export async function readBoxes() {
  const { accounts, addresses, kinds, hosts } = await getStatus();
  const boxes = Object.fromEntries(
    Object.keys(accounts).map((name) => [
      name,
      { address: addresses?.[name] ?? "", provider: providerOf(kinds?.[name], hosts?.[name]) },
    ]),
  );
  await chrome.storage.session.set({ boxes });
  return boxes;
}

export const knownBoxes = async () => (await chrome.storage.session.get({ boxes: {} })).boxes;

// What a mailbox is called: the name the user gave it, or the start of its address.
export const boxName = (item, box) => item.mailbox || box?.address?.split("@")[0] || item.account;

// Opens the browser for the sign-in. Watch getStatus().signin for how it went.
export const addMailbox = (kind) => ask(`/v1/mailboxes?${new URLSearchParams({ kind })}`, "POST");
// Gives up on a sign-in that is still open in the browser.
export const cancelSignIn = () => ask("/v1/signin", "DELETE");
// A mailbox signed in with its address and an app password (Gmail without a
// registered app, or any other provider). `host` is only needed for "other".
export const addMailboxWithPassword = (address, password, host = "", label = "") =>
  ask("/v1/mailboxes?kind=password", "POST", { address, password, host, label });
// The name you give a mailbox, such as "Work". Empty takes it away.
export const nameMailbox = (name, label) => ask("/v1/mailboxes/name", "POST", { name, label });
export const removeMailbox = (name) => ask(`/v1/mailboxes?${new URLSearchParams({ name })}`, "DELETE");

// The codes and sign-in links of the last few minutes, newest first.
export async function getRecent(site) {
  const { items } = await ask(`/v1/recent?${new URLSearchParams({ site })}`);
  return items;
}

// The links that arrived in the last few minutes, newest first. `waiting`: one is
// probably on its way, so the mailboxes are watched closely for a while.
export async function getLinks(site, waiting) {
  const query = new URLSearchParams({ site });
  if (waiting) query.set("waiting", "1");
  return (await ask(`/v1/links?${query}`)).items;
}

// The emails of the last few minutes in which no code was found, newest first.
export const getEmails = async () => (await ask("/v1/emails")).items;

// Emails already handed out in this browser session, so asking again brings the next one.
export async function usedKeys() {
  return (await chrome.storage.session.get({ used: [] })).used;
}

export async function markUsed(key) {
  const used = (await usedKeys()).filter((k) => k !== key);
  used.push(key);
  await chrome.storage.session.set({ used: used.slice(-30) });
}

// The newest code (or sign-in link) for `site`. Waits up to `wait` seconds for
// the email to arrive. With `skipUsed`, emails already handed out are passed over.
export async function fetchCode(site, { wait = 30, skipUsed = false, skip = [], to = "", older = false } = {}) {
  const query = new URLSearchParams({ site, wait: String(wait) });
  // The address the page says it emailed, so another address's code is not taken by mistake.
  if (to) query.set("to", to);
  if (older) query.set("older", "1"); // an older one from the site itself will do, without the wait
  const exclude = new Set(skip);
  if (skipUsed) for (const key of await usedKeys()) exclude.add(key);
  for (const key of exclude) query.append("exclude", key);
  return ask(`/v1/code?${query}`);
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
  if (!chrome.offscreen) {
    // Firefox: the background script is a page itself and may copy directly.
    return navigator.clipboard.writeText(text).then(() => true, () => false);
  }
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

// ---- Noticing problems ----------------------------------------------------------
// A mailbox whose sign-in ran out stops delivering codes without a word. This
// looks now and then, remembers which mailboxes need attention, and puts a
// mark on the toolbar icon until they are fixed.

// The internet dropping for a moment, or a mail server having a bad one, passes
// by itself: that is no reason to ask for a new sign-in.
export const passing = (state) =>
  /could not reach|connection to the mail server broke|trying again|with error (429|5\d\d)/i.test(state);

// A new link for a site that is not in front gets a small dot on the icon, until
// the popup is opened or the link is a few minutes old.
const DOT_MS = 5 * 60_000;

export async function addDot(key, sender) {
  const { dots } = await chrome.storage.session.get({ dots: [] });
  await chrome.storage.session.set({ dots: [...dots, { key, sender, at: Date.now() }].slice(-10) });
  await showBadge();
}

export async function clearDots() {
  await chrome.storage.session.remove("dots");
  await showBadge();
}

// The icon with a dot in its top right corner, with a clear ring around the dot.
async function dottedIcon(size) {
  const file = await fetch(chrome.runtime.getURL("icons/128.png"));
  const canvas = new OffscreenCanvas(size, size);
  const draw = canvas.getContext("2d");
  draw.drawImage(await createImageBitmap(await file.blob()), 0, 0, size, size);
  const circle = (radius) => {
    draw.beginPath();
    draw.arc(size * 0.81, size * 0.19, size * radius, 0, 2 * Math.PI);
    draw.fill();
  };
  draw.globalCompositeOperation = "destination-out";
  circle(0.26);
  draw.globalCompositeOperation = "source-over";
  draw.fillStyle = "#e5484d";
  circle(0.18);
  return draw.getImageData(0, 0, size, size);
}

const PLAIN_ICON = { 16: "icons/16.png", 48: "icons/48.png", 128: "icons/128.png" };

// Returns who the newest waiting link is from, or "".
async function showDot() {
  const { dots, dotted } = await chrome.storage.session.get({ dots: [], dotted: false });
  const waiting = dots.filter((dot) => Date.now() - dot.at < DOT_MS);
  if (waiting.length !== dots.length) await chrome.storage.session.set({ dots: waiting });
  if (Boolean(waiting.length) !== dotted) {
    if (waiting.length) await chrome.action.setIcon({ imageData: { 16: await dottedIcon(16), 32: await dottedIcon(32) } });
    else await chrome.action.setIcon({ path: PLAIN_ICON });
    await chrome.storage.session.set({ dotted: Boolean(waiting.length) });
  }
  return waiting.at(-1)?.sender ?? "";
}

export async function showBadge() {
  const linkFrom = await showDot().catch(() => "");
  const { problems } = await chrome.storage.local.get({ problems: [] });
  await chrome.action.setBadgeBackgroundColor({ color: "#b45309" });
  await chrome.action.setBadgeText({ text: problems.length ? "!" : "" });
  await chrome.action.setTitle({
    title: problems.length
      ? `Sec-Mail: ${problems.join(", ")} ${problems.length === 1 ? "needs" : "need"} you to sign in again`
      : linkFrom
        ? `Sec-Mail: new link from ${linkFrom}`
        : "Sec-Mail: get the emailed code",
  });
}

export async function checkProblems() {
  const settings = await getSettings();
  if (!settings.token || settings.paused) return;
  try {
    const status = await getStatus();
    const problems = Object.entries(status.accounts)
      .filter(([, state]) => state !== "ok" && !passing(state))
      .map(([name]) => status.addresses?.[name] || name);
    await chrome.storage.local.set({ problems });
  } catch {
    // Not running is shown elsewhere; it is not a mailbox problem.
  }
  await showBadge();
}

// ---- Updating -----------------------------------------------------------------------
// The service looks for a new version once a day by itself; this makes it look now.
export const update = () => ask("/v1/update", "POST");

// ---- Pausing ----------------------------------------------------------------------
// "Pause for an hour": the service hands out nothing until then, and starts
// again by itself. 0 minutes ends a pause.

export const pause = (minutes) => ask(`/v1/pause?${new URLSearchParams({ minutes: String(minutes) })}`, "POST");

// A time of day for a moment given in seconds since 1970, as "14:30".
export function clock(seconds) {
  return new Date(seconds * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

// ---- A site's own rule --------------------------------------------------------------
// { "site.example": "never" | "ask" }. A site that is not listed is automatic.

export const siteRules = async () => (await chrome.storage.local.get({ siteRules: {} })).siteRules;

export async function setSiteRule(site, rule) {
  const rules = await siteRules();
  if (rule === "never" || rule === "ask") rules[site] = rule;
  else delete rules[site];
  await chrome.storage.local.set({ siteRules: rules });
}

// Ask the service to start watching the mailboxes now, ahead of a code being asked for.
export const warm = () => ask("/v1/ping?warm=1").catch(() => {});

// "Watch all the time": the service keeps an eye on the mailboxes even when no
// page is waiting, so the icon near the clock can show codes for other programs.
export const setAlwaysWatch = (on) => ask(`/v1/settings?always_watch=${on ? 1 : 0}`, "POST");

// ---- Links -------------------------------------------------------------------------
// What a link from an email is called, by its kind: as a heading, on the button, and
// on the small button under "Earlier".
const LINKS = {
  verify: { title: "Verification link", open: "Verify email", short: "Verify" },
  password: { title: "Password link", open: "Set password", short: "Password" },
  signin: { title: "Sign-in link", open: "Open sign-in link", short: "Open" },
};
export const linkWords = (kind) => LINKS[kind] ?? LINKS.signin;
