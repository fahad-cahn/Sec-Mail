// Runs in every page (top frame only). It spots code fields, shows the
// Mailcode button next to them, and fills in what the background worker hands
// over. It never talks to the mail service itself, and it is only ever given a
// code when the email's sender matches this site.

(() => {
  if (window.__mailcodeLoaded || window.top !== window) return;
  window.__mailcodeLoaded = true;

  // ---- Finding the code field ------------------------------------------------

  // Names that clearly mean "one-time code"; these may be filled without asking.
  const STRONG =
    /otp|one.?time|verif|2fa|mfa|two.?factor|passcode|security.?code|auth\w{0,12}.?code|login.?code|sign.?in.?code|confirmation.?code|einmal|bestätigungs/i;
  // Names that might mean it; these only get the button.
  const WEAK = /code|\bpin\b|token/i;
  const UNWANTED =
    /zip|postal|post.?code|promo|coupon|discount|voucher|gift|country|invite|referral|search|captcha|area|plz|gutschein|rabatt/i;

  const visible = (el) => {
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && getComputedStyle(el).visibility !== "hidden";
  };
  const usable = (el) =>
    el instanceof HTMLInputElement &&
    ["text", "tel", "number", "password", ""].includes(el.type) &&
    !el.disabled &&
    !el.readOnly &&
    visible(el);
  const labelOf = (el) =>
    [el.name, el.id, el.placeholder, el.getAttribute("aria-label"), el.labels?.[0]?.textContent]
      .filter(Boolean)
      .join(" ");

  // Returns { field, boxes, strong } or null. `boxes` is set for a row of
  // one-character inputs; `strong` says the field is certainly a code field.
  function findField() {
    const inputs = [...document.querySelectorAll("input")].filter(usable);

    const marked = inputs.find((el) => el.autocomplete === "one-time-code");
    if (marked && marked.maxLength !== 1) return { field: marked, strong: true };

    const single = inputs.filter((el) => el.maxLength === 1);
    if (single.length >= 4 && single.length <= 8) {
      const scope = single[0].form ?? single[0].parentElement?.parentElement ?? document;
      const row = single.filter((el) => scope.contains(el));
      if (row.length >= 4) return { field: row[0], boxes: row, strong: true };
    }

    const named = (pattern) =>
      inputs.find((el) => {
        const label = labelOf(el);
        return pattern.test(label) && !UNWANTED.test(label);
      });
    const strong = named(STRONG);
    if (strong) return { field: strong, strong: true };
    const weak = inputs.filter((el) => el.type !== "password").find((el) => {
      const label = labelOf(el);
      return WEAK.test(label) && !UNWANTED.test(label);
    });
    if (weak) return { field: weak, strong: false };
    return null;
  }

  function setValue(el, value) {
    // Going through the page's own setter keeps React and similar libraries in step.
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function fillCode(code) {
    let target = findField();
    if (!target) {
      // Asked for by hand: the field the cursor is in will do.
      const focused = document.activeElement;
      if (usable(focused) && focused.type !== "password") target = { field: focused };
    }
    if (!target) return false;
    if (target.boxes) {
      if (target.boxes.length !== code.length) return false;
      target.boxes.forEach((box, i) => setValue(box, code[i]));
      target.boxes.at(-1).focus();
      return true;
    }
    target.field.focus();
    setValue(target.field, code);
    return true;
  }

  // ---- Our own bit of interface, kept apart from the page's styles ------------

  const host = document.createElement("mailcode-ui");
  host.style.cssText = "all:initial;position:fixed;top:0;left:0;width:0;height:0;z-index:2147483647;";
  const root = host.attachShadow({ mode: "closed" });
  // A fixed template with no page or email content in it; all changing text
  // goes in later through textContent.
  root.innerHTML = `
    <style>
      :host { all: initial; }
      * { box-sizing: border-box; font-family: system-ui, "Segoe UI", sans-serif; }
      button { font: inherit; cursor: pointer; }
      #button {
        position: fixed; top: 0; left: 0; width: 26px; height: 26px; padding: 0;
        display: none; align-items: center; justify-content: center;
        border: 0; border-radius: 7px; background: #1f3a8a; color: #fff;
        box-shadow: 0 1px 4px rgba(0,0,0,.3); transition: background .15s, transform .1s;
      }
      #button:hover { background: #2a4db3; }
      #button:active { scale: .94; }
      #button:focus-visible { outline: 2px solid #8fa8ff; outline-offset: 2px; }
      #button[data-state="busy"] svg, #button[data-state="done"] svg, #button[data-state="failed"] svg { display: none; }
      #button[data-state="busy"]::after {
        content: ""; width: 12px; height: 12px; border-radius: 50%;
        border: 2px solid rgba(255,255,255,.35); border-top-color: #fff; animation: spin .8s linear infinite;
      }
      #button[data-state="done"] { background: #166534; }
      #button[data-state="done"]::after { content: "✓"; font-size: 15px; font-weight: 700; }
      #button[data-state="failed"] { background: #9a3412; }
      #button[data-state="failed"]::after { content: "!"; font-size: 15px; font-weight: 700; }
      @keyframes spin { to { transform: rotate(360deg); } }
      #notice {
        position: fixed; top: 16px; right: 16px; width: max-content; max-width: min(360px, calc(100vw - 32px));
        display: none; gap: 10px; align-items: flex-start;
        padding: 12px 14px; border-radius: 12px; background: #16181d; color: #f2f4f8;
        border-left: 4px solid #5b7cf0; box-shadow: 0 8px 30px rgba(0,0,0,.32);
        font-size: 13px; line-height: 1.45;
      }
      #notice[data-tone="warn"] { border-left-color: #f59e0b; }
      #notice[data-tone="good"] { border-left-color: #22c55e; }
      #title { font-weight: 650; }
      #detail { color: #b6bcc8; white-space: pre-line; overflow-wrap: anywhere; margin-top: 2px; }
      #action {
        display: none; margin-top: 8px; padding: 6px 10px; border-radius: 7px; border: 0;
        background: #5b7cf0; color: #fff; font-weight: 600; font-size: 12.5px;
      }
      #close {
        margin-left: auto; padding: 0 2px; border: 0; background: none; color: #8d94a1;
        font-size: 16px; line-height: 1;
      }
      #close:hover { color: #fff; }
      @media (prefers-reduced-motion: reduce) { #button[data-state="busy"]::after { animation-duration: 2.4s; } }
    </style>
    <button id="button" type="button" title="Mailcode: get the emailed code" aria-label="Mailcode: get the emailed code">
      <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
        <circle cx="3.2" cy="8" r="1.7" fill="currentColor"/><circle cx="8" cy="8" r="1.7" fill="currentColor"/><circle cx="12.8" cy="8" r="1.7" fill="currentColor"/>
      </svg>
    </button>
    <div id="notice" role="status">
      <div>
        <div id="title"></div>
        <div id="detail"></div>
        <button id="action" type="button"></button>
      </div>
      <button id="close" type="button" aria-label="Close">×</button>
    </div>`;
  const ui = (id) => root.getElementById(id);
  const mount = () => {
    if (!host.isConnected) document.documentElement.append(host);
  };

  let noticeTimer;
  function notice(title, detail = "", { tone = "info", action = null, seconds = 7 } = {}) {
    mount();
    ui("title").textContent = title;
    ui("detail").textContent = detail;
    ui("notice").dataset.tone = tone;
    ui("notice").style.display = "flex";
    ui("action").style.display = action ? "inline-block" : "none";
    if (action) {
      ui("action").textContent = action.label;
      ui("action").onclick = action.run;
    }
    clearTimeout(noticeTimer);
    if (seconds) noticeTimer = setTimeout(hideNotice, seconds * 1000);
  }
  function hideNotice() {
    ui("notice").style.display = "none";
  }
  ui("close").addEventListener("click", hideNotice);

  // ---- The button next to the field -------------------------------------------

  let settings = { token: "", pageButton: true, autoFill: true };
  let anchor = null; // the element the button sits beside
  let busy = false;
  const autoTried = new WeakSet();

  function placeButton() {
    const button = ui("button");
    if (!anchor || !anchor.isConnected || !visible(anchor) || !settings.pageButton || !settings.token) {
      button.style.display = "none";
      return;
    }
    const rect = anchor.getBoundingClientRect();
    // Just outside the field's right edge; inside it when there is no room.
    let x = rect.right + 6;
    if (x + 26 > window.innerWidth - 4) x = rect.right - 32;
    const y = rect.top + (rect.height - 26) / 2;
    button.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
    button.style.display = "flex";
  }

  function setState(state) {
    ui("button").dataset.state = state;
    if (state === "done" || state === "failed") {
      setTimeout(() => {
        if (ui("button").dataset.state === state) ui("button").dataset.state = "";
      }, 4000);
    }
  }

  function look() {
    if (!settings.token) return;
    const found = findField();
    anchor = found ? (found.boxes ? found.boxes.at(-1) : found.field) : null;
    if (found) mount();
    placeButton();
    // Unasked, only a certain code field that is still empty is acted on, once.
    if (found?.strong && settings.autoFill && !autoTried.has(found.field)) {
      autoTried.add(found.field);
      const empty = (found.boxes ?? [found.field]).every((el) => el.value === "");
      if (empty) grab({ auto: true });
    }
  }

  let lookTimer;
  const lookSoon = () => {
    clearTimeout(lookTimer);
    lookTimer = setTimeout(look, 400);
  };

  // ---- Getting and applying a code --------------------------------------------

  function apply(delivery) {
    if (delivery.kind === "code") {
      const filled = fillCode(delivery.code);
      const did = [filled && "filled in", delivery.copied && "copied"].filter(Boolean).join(" and ");
      notice(did ? `Code ${delivery.code} ${did}` : `Your code is ${delivery.code}`, delivery.text, {
        tone: "good",
      });
      setState("done");
      return { filled };
    }
    if (delivery.kind === "copied") {
      notice("Code copied", delivery.text, { tone: "warn", seconds: 12 });
      setState("done");
    } else if (delivery.kind === "link") {
      notice("Sign-in link found", delivery.text, {
        seconds: 30,
        action: {
          label: `Open link (${delivery.host})`,
          run: () => {
            chrome.runtime.sendMessage({ type: "mailcode-open-link" });
            hideNotice();
          },
        },
      });
      setState("");
    } else if (delivery.kind === "none") {
      notice("No code", delivery.text, { tone: "warn", seconds: 10 });
      setState("failed");
    } else {
      setState("");
    }
    return { filled: false };
  }

  async function grab({ auto }) {
    if (busy) return;
    busy = true;
    setState("busy");
    if (!auto) notice("Looking for the emailed code…", "This can take up to 30 seconds.", { seconds: 0 });
    try {
      const delivery = await chrome.runtime.sendMessage({ type: "mailcode-grab", auto });
      if (auto && delivery?.kind === "silent") setState("");
      else apply(delivery ?? { kind: "none", text: "Mailcode did not answer." });
    } catch {
      // The extension was reloaded or removed while this page stayed open.
      hideNotice();
      setState("");
      if (!auto) notice("Mailcode was updated", "Reload this page and try again.", { tone: "warn" });
    } finally {
      busy = false;
    }
  }

  ui("button").addEventListener("click", () => grab({ auto: false }));

  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (sender.id !== chrome.runtime.id) return;
    if (message?.type === "mailcode-start") {
      mount();
      grab({ auto: false });
      reply(true);
    } else if (message?.type === "mailcode-apply") {
      mount();
      reply(apply(message.delivery));
    }
  });

  // ---- Start ------------------------------------------------------------------

  const wanted = { token: "", pageButton: true, autoFill: true };
  chrome.storage.local.get(wanted).then((saved) => {
    settings = saved;
    look();
    new MutationObserver(lookSoon).observe(document.documentElement, { childList: true, subtree: true });
    document.addEventListener("focusin", lookSoon, true);
    window.addEventListener("scroll", placeButton, { capture: true, passive: true });
    window.addEventListener("resize", placeButton, { passive: true });
    // Catches layout shifts that fire no event, while a button is showing.
    setInterval(() => anchor && placeButton(), 1000);
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    for (const name of Object.keys(wanted)) {
      if (changes[name]) settings[name] = changes[name].newValue ?? wanted[name];
    }
    look();
  });
})();
