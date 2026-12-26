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
    await popup.evaluate(() => (document.getElementById("siteRow").hidden = false));
    await popup.click("#siteRule");
    await sleep(120);
    await shot(popup, "popup-menu-moving");
    await sleep(900);
    await shot(popup, "popup-menu");

    const settings = await open("options.html", 1280, 860);
    await sleep(900);
    await shot(settings, "overview-moving");
    await sleep(2500);
    await shot(settings, "overview", { fullPage: true });
    const levels = await settings.evaluate(() => {
      const button = document.getElementById("power");
      button.hidden = false;
      button.textContent = "Stop";
      const middle = (element) => element.getBoundingClientRect().top + element.getBoundingClientRect().height / 2;
      return [middle(button), middle(document.querySelector(".slots span:nth-child(3)"))].map(Math.round);
    });
    await shot(settings, "overview-stop");
    console.log(`Stop button and code boxes, middle: ${levels.join(" and ")}`);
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
    // The kinds of mailbox a demo setup cannot have, as the service would report them.
    await settings.evaluate(() => {
      const real = window.fetch;
      window.fetch = async (url, options) => {
        const answer = await real(url, options);
        if (!String(url).includes("/status")) return answer;
        const status = await answer.json();
        status.accounts = { a: "ok", b: "ok", c: "ok", d: "ok" };
        status.addresses = { a: "sam@gmail.com", b: "sam@outlook.com", c: "sam.work@gmail.com", d: "sam@example.com" };
        status.kinds = { a: "gmail", b: "outlook", c: "imap", d: "imap" };
        status.hosts = { c: "imap.gmail.com", d: "imap.example.com" };
        status.labels = { a: "Personal", c: "Work" };
        return new Response(JSON.stringify(status), { status: 200 });
      };
    });
    await settings.waitForSelector("#mailboxes li:nth-child(4)", { timeout: 15000 });
    await settings.hover("#mailboxes li:nth-child(3)");
    await sleep(1200);
    await shot(settings, "mailbox-icons");
    await settings.click("#addMailbox");
    await sleep(1100);
    await shot(settings, "add");
    await settings.hover("#chooseGmail");
    await sleep(400);
    await shot(settings, "add-hover");
    const [google] = await Promise.all([context.waitForEvent("page"), settings.click("#chooseGmail")]);
    await google.close();
    await settings.bringToFront();
    await sleep(900);
    await shot(settings, "password");

    const welcome = await open("welcome.html", 1280, 800);
    await sleep(2200);
    await shot(welcome, "welcome");

    // The same page for someone who has no mailbox yet.
    await welcome.evaluate(() => {
      const real = window.fetch;
      window.fetch = async (url, options) => {
        const answer = await real(url, options);
        if (!String(url).includes("/status")) return answer;
        return new Response(JSON.stringify({ ...(await answer.json()), accounts: {} }), { status: 200 });
      };
    });
    await welcome.waitForSelector("#guide:not([hidden])", { timeout: 15000 });
    await sleep(1500);
    await shot(welcome, "welcome-new");
    console.log(problems.length ? `Problems:\n${problems.join("\n")}` : "No errors on any page");
    console.log("screenshots taken");
  } finally {
    await context.close();
    fs.rmSync(profile, { recursive: true, force: true });
  }
})();
