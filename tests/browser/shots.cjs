// Takes screenshots of every screen, for judging the design. Dark, or light with
// MAILCODE_SHOTS_SCHEME=light.
// Run with:  run.ps1 shots   (the pictures land in the folder it prints at the end)
const path = require("path");
const os = require("os");
const fs = require("fs");
const { chromium } = require("playwright-core");

const EXT = path.resolve(__dirname, "../../extension");
const MAIL = process.env.MAILCODE_TEST_MAIL;
const SHOTS = process.env.MAILCODE_TEST_SHOTS;
const SCHEME = process.env.MAILCODE_SHOTS_SCHEME || "dark";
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
    colorScheme: SCHEME,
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

    const problems = [];
    const open = async (address, width, height) => {
      const tab = await context.newPage();
      tab.on("pageerror", (error) => problems.push(`${address}: ${error.message}`));
      tab.on("console", (line) => line.type() === "error" && problems.push(`${address}: ${line.text()}`));
      await tab.setViewportSize({ width, height });
      await tab.goto(address.startsWith("http") ? address : `chrome-extension://${id}/${address}`);
      return tab;
    };
    const shot = (tab, name, more = {}) => tab.screenshot({ path: path.join(SHOTS, `${SCHEME}-${name}.png`), ...more });

    const popup = await open("popup.html", 360, 560);
    await shot(popup, "popup-waiting");
    await popup.waitForSelector("#result:not([hidden])", { timeout: 20000 });
    await sleep(250);
    await shot(popup, "popup-landing");
    await sleep(2500);
    await shot(popup, "popup");

    const settings = await open("options.html", 1280, 860);
    await sleep(900);
    await shot(settings, "overview-moving");
    await sleep(2500);
    await shot(settings, "overview", { fullPage: true });
    for (const tab of ["mailboxes", "pages", "trusted", "history", "advanced"]) {
      await settings.evaluate((name) => (location.hash = name), tab);
      await sleep(1300);
      if (tab === "advanced") {
        await settings.click("#checkAll");
        await sleep(2500);
      }
      await shot(settings, tab, { fullPage: true });
    }
    await settings.setViewportSize({ width: 420, height: 800 });
    await settings.evaluate(() => (location.hash = "overview"));
    await sleep(1800);
    await shot(settings, "narrow", { fullPage: true });
    await settings.setViewportSize({ width: 1280, height: 860 });
    await settings.evaluate(() => (location.hash = "mailboxes"));
    await sleep(600);
    await settings.click("#addMailbox");
    await sleep(1100);
    await shot(settings, "add");
    await settings.click("#chooseGmail");
    await sleep(900);
    await shot(settings, "password");

    const welcome = await open("welcome.html", 1280, 800);
    await sleep(2200);
    await shot(welcome, "welcome");

    const practice = await open("http://127.0.0.1:8399/practice", 1100, 760);
    await sleep(700);
    await shot(practice, "practice-waiting");
    await practice.waitForSelector("main.done", { timeout: 20000 }).catch(() => problems.push("practice: no code was filled in"));
    await sleep(500);
    await shot(practice, "practice-done");
    await sleep(1800);
    await shot(practice, "practice");
    console.log(problems.length ? `Problems:\n${problems.join("\n")}` : "No errors on any page");
    console.log("screenshots taken");
  } finally {
    await context.close();
    fs.rmSync(profile, { recursive: true, force: true });
  }
})();
