// Shared by the popup, the settings page and the background worker.

export const DEFAULT_ADDRESS = "http://127.0.0.1:8377";
// Only a sender on the site's own domain is trusted enough to fill the page.
export const SAME_DOMAIN = 2;

export async function getSettings() {
  const saved = await chrome.storage.local.get({ address: DEFAULT_ADDRESS, token: "" });
  return { address: saved.address.replace(/\/+$/, ""), token: saved.token };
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

// Codes already handed out in this browser session, so asking again brings the next one.
async function usedKeys() {
  return (await chrome.storage.session.get({ used: [] })).used;
}

export async function markUsed(key) {
  const used = (await usedKeys()).filter((k) => k !== key);
  used.push(key);
  await chrome.storage.session.set({ used: used.slice(-30) });
}

// The newest code for `site`. Waits up to `wait` seconds for the email to arrive.
// With `skipUsed`, codes already handed out are passed over.
export async function fetchCode(site, { wait = 30, skipUsed = false } = {}) {
  const settings = await getSettings();
  if (!settings.token) throw new Error("Not set up yet. Open the settings and paste the token.");
  const query = new URLSearchParams({ site, wait: String(wait) });
  if (skipUsed) for (const key of await usedKeys()) query.append("exclude", key);
  return ask(`/v1/code?${query}`, settings);
}

export function siteOf(url) {
  try {
    const parsed = new URL(url);
    return parsed.protocol.startsWith("http") ? parsed.hostname : "";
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

// Runs inside the web page. It must not use anything from outside itself.
// Shows a small notice and, when given a code, copies it and fills it in.
export function deliverInPage({ notice, code, fill, copied = false, good = true }) {
  const show = (text) => {
    document.getElementById("mailcode-notice")?.remove();
    const box = document.createElement("div");
    box.id = "mailcode-notice";
    box.textContent = text;
    box.setAttribute("role", "status");
    box.style.cssText =
      "position:fixed;z-index:2147483647;top:16px;right:16px;max-width:340px;padding:10px 14px;" +
      "border-radius:10px;font:500 13px/1.4 system-ui,sans-serif;color:#fff;white-space:pre-line;" +
      `background:${good ? "#1f3a8a" : "#9a3412"};box-shadow:0 6px 24px rgba(0,0,0,.28);`;
    document.documentElement.append(box);
    setTimeout(() => box.remove(), code ? 6000 : 35000);
  };

  if (!code) {
    show(notice);
    return { copied: false, filled: false };
  }

  const visible = (el) => {
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && getComputedStyle(el).visibility !== "hidden";
  };
  const usable = (el) =>
    el instanceof HTMLInputElement &&
    ["text", "tel", "number", "password", ""].includes(el.type) &&
    !el.disabled && !el.readOnly && visible(el);
  const setValue = (el, value) => {
    // Going through the page's own setter keeps React and similar libraries in step.
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  };
  const findField = () => {
    const inputs = [...document.querySelectorAll("input")].filter(usable);
    const marked = inputs.find((el) => el.autocomplete === "one-time-code");
    if (marked) return marked;
    const wanted = /otp|one.?time|verif|code|2fa|mfa|token|pin|passcode/i;
    const unwanted = /zip|postal|promo|coupon|discount|country|invite|referral|search/i;
    const label = (el) =>
      [el.name, el.id, el.placeholder, el.getAttribute("aria-label"), el.labels?.[0]?.textContent]
        .filter(Boolean)
        .join(" ");
    const named = inputs.find((el) => wanted.test(label(el)) && !unwanted.test(label(el)));
    if (named) return named;
    // A row of one-character boxes is a code field even when nothing names it.
    const boxes = inputs.filter((el) => el.maxLength === 1);
    if (boxes.length >= 4 && boxes.length <= 8) return boxes[0];
    const focused = document.activeElement;
    return usable(focused) && focused.type !== "password" ? focused : null;
  };

  let filled = false;
  if (fill) {
    const field = findField();
    if (field && field.maxLength === 1) {
      // One box per character: fill the row of boxes this one belongs to.
      const scope = field.form ?? field.parentElement?.parentElement ?? document;
      const boxes = [...scope.querySelectorAll("input")].filter((el) => usable(el) && el.maxLength === 1);
      if (boxes.length === code.length) {
        boxes.forEach((box, i) => setValue(box, code[i]));
        boxes.at(-1).focus();
        filled = true;
      }
    } else if (field) {
      field.focus();
      setValue(field, code);
      filled = true;
    }
  }

  const copyOldWay = () => {
    const area = document.createElement("textarea");
    area.value = code;
    area.style.cssText = "position:fixed;opacity:0;top:0;left:0;";
    document.documentElement.append(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  };
  const finish = (copied) => {
    const did = [copied && "copied", filled && "filled in"].filter(Boolean).join(" and ");
    show(did ? `Code ${code} ${did}\n${notice}` : `Your code is ${code}\n${notice}`);
    return { copied, filled };
  };
  if (copied) return finish(true); // the extension already copied it
  if (!navigator.clipboard) return finish(copyOldWay());
  return navigator.clipboard.writeText(code).then(
    () => finish(true),
    () => finish(copyOldWay()),
  );
}
