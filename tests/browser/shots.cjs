// Takes dark-mode screenshots of the popup and the settings page, for judging the design.
// Run with:  run.ps1 shots   (the pictures land in the folder it prints at the end)
const path = require("path");
const os = require("os");
const fs = require("fs");
const { chromium } = require("playwright-core");

const EXT = path.resolve(__dirname, "../../extension");
const MAIL = process.env.MAILCODE_TEST_MAIL;
const SHOTS = process.env.MAILCODE_TEST_SHOTS;
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

(async () => {
  for (const file of fs.readdirSync(MAIL)) {
    const when = ["site.eml", "old-other.eml", "verify.eml"].includes(file) ? new Date() : new Date(Date.now() - 7200e3);
    fs.utimesSync(path.join(MAIL, file), when, when);
  }
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "mailcode-shots-"));
  const context = await chromium.launchPersistentContext(profile, {
    channel: "msedge",
    headless: false,
    colorScheme: process.env.MAILCODE_SHOTS_SCHEME || "dark",
    env: { ...process.env, MAILCODE_NO_HOST: "1" },
    args: ["--headless=new", `--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
  });
  try {
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
    const id = new URL(worker.url()).host;
    await sleep(1500);
    await worker.evaluate(() =>
      chrome.storage.local.set({ address: "http://127.0.0.1:8399", token: "demo-token", autoFill: true }),
    );

    const popup = await context.newPage();
    await popup.setViewportSize({ width: 372, height: 480 });
    await popup.goto(`chrome-extension://${id}/popup.html`);
    await popup.waitForSelector("#result:not([hidden])", { timeout: 20000 });
    await sleep(1500);
    await popup.screenshot({ path: path.join(SHOTS, "dark-popup.png") });

    const settings = await context.newPage();
    await settings.setViewportSize({ width: 1100, height: 760 });
    await settings.goto(`chrome-extension://${id}/options.html`);
    await sleep(2500);
    await settings.screenshot({ path: path.join(SHOTS, "dark-overview.png") });
    await settings.evaluate(() => (location.hash = "mailboxes"));
    await sleep(600);
    await settings.screenshot({ path: path.join(SHOTS, "dark-mailboxes.png") });
    await settings.click("#addMailbox");
    await sleep(600);
    await settings.screenshot({ path: path.join(SHOTS, "dark-add.png") });
    await settings.click("#chooseGmail");
    await sleep(500);
    await settings.screenshot({ path: path.join(SHOTS, "dark-password.png") });
    console.log("screenshots taken");
  } finally {
    await context.close();
    fs.rmSync(profile, { recursive: true, force: true });
  }
})();
