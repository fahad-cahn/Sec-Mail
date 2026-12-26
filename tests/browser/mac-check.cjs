// Checks a real Sec-Mail install on a Mac, end to end, in Microsoft Edge:
// the extension finds the helper by itself, the helper starts and stops the
// service, and a code from an email is typed into a page.
//
// Run after Install.command, with the service reading the sample emails in
// MAILCODE_TEST_MAIL (the "Mac" job in .github/workflows/tests.yml does this).
const path = require("path");
const http = require("http");
const os = require("os");
const fs = require("fs");
const { chromium } = require("playwright-core");

const ROOT = path.resolve(__dirname, "../..");
const EXT = path.join(ROOT, "extension");
const MAIL = process.env.MAILCODE_TEST_MAIL;
const SHOTS = process.env.MAILCODE_TEST_SHOTS || os.tmpdir();
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

let failed = 0;
const check = (name, ok, detail = "") => {
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  -> ${detail}` : ""}`);
};

const PAGE = `<!doctype html><meta charset="utf-8"><title>Sec-Mail automated test</title>
<body style="font-family:system-ui;max-width:420px;margin:60px auto">
<h2>Check your email</h2><p>We sent you a code.</p>
<form><input id="one" autocomplete="one-time-code" inputmode="numeric" style="font-size:18px;padding:8px;width:220px"></form></body>`;

const mail = (fresh) => {
  for (const file of fs.readdirSync(MAIL)) {
    const when = fresh && file === "site.eml" ? new Date() : new Date(Date.now() - 7200e3);
    fs.utimesSync(path.join(MAIL, file), when, when);
  }
};

(async () => {
  const site = http.createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "text/html" });
    res.end(PAGE);
  });
  await new Promise((done) => site.listen(8765, "127.0.0.1", done));
  mail(false);

  const registered = JSON.parse(fs.readFileSync(path.join(ROOT, "receiver/data/native/com.mailcode.host.json"), "utf8"));
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "mailcode-mac-"));
  // A browser started with its own profile folder looks for helpers inside it.
  fs.mkdirSync(path.join(profile, "NativeMessagingHosts"), { recursive: true });
  fs.writeFileSync(path.join(profile, "NativeMessagingHosts", "com.mailcode.host.json"), JSON.stringify(registered));

  const context = await chromium.launchPersistentContext(profile, {
    channel: "msedge",
    headless: false,
    viewport: { width: 900, height: 520 },
    args: ["--headless=new", `--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
  });
  try {
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker", { timeout: 20000 }));
    const id = new URL(worker.url()).host;
    check("the installer worked out the extension's ID the way the browser does", registered.allowed_origins[0] === `chrome-extension://${id}/`, `${id} vs ${registered.allowed_origins[0]}`);
    for (let i = 0; i < 40; i++) {
      if (await worker.evaluate(() => typeof chrome !== "undefined" && !!chrome.storage).catch(() => false)) break;
      await sleep(250);
    }
    // The token never leaves the page: only what is safe to print comes back.
    const helper = (cmd) =>
      worker.evaluate(async (c) => {
        try {
          const a = await chrome.runtime.sendNativeMessage("com.mailcode.host", { cmd: c });
          return { ok: a.ok, running: a.running, autostart: a.autostart, system: a.system, hasToken: Boolean(a.token), error: a.error };
        } catch (error) {
          return { ok: false, error: String(error.message || error) };
        }
      }, cmd);

    let info = await helper("info");
    check("the extension reaches the helper", info.ok === true && info.hasToken, JSON.stringify(info));
    check("the helper says this is a Mac, running, and starting at login", info.system === "mac" && info.running === true && info.autostart === true, JSON.stringify(info));

    info = await helper("stop");
    check("the helper stops the service", info.ok === true && info.running === false, JSON.stringify(info));
    info = await helper("start");
    check("the helper starts the service again", info.ok === true && info.running === true, JSON.stringify(info));

    info = await helper("autostart");
    check("start at login can be switched off", info.autostart === false, JSON.stringify(info));
    await worker.evaluate(() => chrome.runtime.sendNativeMessage("com.mailcode.host", { cmd: "autostart", on: true }));
    info = await helper("info");
    check("and on again", info.autostart === true, JSON.stringify(info));

    // Nothing is typed into the settings: the extension has to connect by itself.
    await worker.evaluate(() => chrome.storage.local.set({ autoFill: true }));
    for (const extra of context.pages().slice(1)) await extra.close();
    const tab = context.pages()[0] ?? (await context.newPage());
    await tab.goto("http://localhost:8765/");
    await sleep(3000);
    mail(true);
    const filled = await tab
      .waitForFunction(() => document.querySelector("#one")?.value === "640915", null, { timeout: 30000 })
      .then(() => true, () => false);
    check("a code from an email is typed into the page", filled, await tab.inputValue("#one"));
    const paired = await worker.evaluate(async () => Boolean((await chrome.storage.local.get("token")).token));
    check("the extension connected to the service by itself", paired);
    await tab.screenshot({ path: path.join(SHOTS, "mac-filled.png") });

    const settings = await context.newPage();
    await settings.setViewportSize({ width: 1100, height: 860 });
    await settings.goto(`chrome-extension://${id}/options.html#settings`);
    await sleep(2500);
    const words = await settings.innerText("body");
    check("the settings use the Mac's wording", words.includes("Start when you log in") && !words.includes("Start with Windows"));
    await settings.screenshot({ path: path.join(SHOTS, "mac-settings.png"), fullPage: true });
  } finally {
    await Promise.race([context.close(), sleep(15000)]);
    site.close();
    fs.rmSync(profile, { recursive: true, force: true });
  }
  console.log(failed ? `${failed} FAILED` : "ALL PASSED");
  process.exit(failed ? 1 : 0);
})().catch((error) => {
  console.error("FAIL", error.stack || error.message);
  process.exit(1);
});
