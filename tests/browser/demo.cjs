// Records the short clip at the top of the README: a pretend shop emails a code
// and Mailcode types it in. Run with:  run.ps1 demo   then  python scripts\make_demo.py
// The frames land in the screenshots folder run.ps1 prints, under "demo".
const path = require("path");
const http = require("http");
const os = require("os");
const fs = require("fs");
const { chromium } = require("playwright-core");

const EXT = path.resolve(__dirname, "../../extension");
const MAIL = process.env.MAILCODE_TEST_MAIL;
const FRAMES = path.join(process.env.MAILCODE_TEST_SHOTS, "demo");
fs.mkdirSync(FRAMES, { recursive: true });
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

const page = (body) => `<!doctype html><meta charset="utf-8"><title>Mailcode automated test</title>
<style>
  body { margin: 0; font-family: "Segoe UI", system-ui, sans-serif; background: #f3f1ec; color: #1d1b18; }
  header { padding: 14px 28px; font-weight: 700; font-size: 17px; background: #fff; border-bottom: 1px solid #e2ded5; }
  header span { color: #2f6f4f; }
  main { width: 360px; margin: 34px auto 0; background: #fff; border: 1px solid #e2ded5; border-radius: 12px; padding: 26px 30px 30px; }
  h1 { font-size: 21px; margin: 0 0 6px; }
  p { margin: 0 0 18px; color: #5c574e; font-size: 14.5px; line-height: 1.45; }
  input { box-sizing: border-box; width: 100%; font: inherit; font-size: 17px; padding: 10px 12px; border: 1px solid #b9b3a6; border-radius: 8px; }
  #one { letter-spacing: 6px; font-size: 22px; text-align: center; }
  button { margin-top: 14px; width: 100%; font: inherit; font-weight: 600; font-size: 15px; padding: 11px; border: 0; border-radius: 8px; background: #2f6f4f; color: #fff; }
  .done { text-align: center; padding: 18px 0 6px; }
  .done b { display: block; font-size: 44px; color: #2f6f4f; }
</style>
<header><span>Maple</span> Books</header><main>${body}</main>`;

const PAGES = {
  "/": page(`<h1>Sign in</h1><p>We will email you a code. No password needed.</p>
    <form action="/code"><input id="email" type="email" name="email" autocomplete="email" placeholder="Email address">
    <button type="submit">Continue</button></form>`),
  "/code": page(`<h1>Check your email</h1><p>We sent a 6-digit code to <b>me@example.test</b>. Enter it to finish signing in.</p>
    <form onsubmit="document.querySelector('main').innerHTML = '<div class=done><b>&#10003;</b><h1>You are signed in</h1><p>Welcome back.</p></div>'; return false">
    <input id="one" autocomplete="one-time-code" inputmode="numeric" maxlength="6">
    <button type="submit">Verify</button></form>`),
};

const mail = (fresh) => {
  for (const file of fs.readdirSync(MAIL)) {
    const when = fresh && file === "site.eml" ? new Date() : new Date(Date.now() - 7200e3);
    fs.utimesSync(path.join(MAIL, file), when, when);
  }
};

(async () => {
  const site = http.createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "text/html" });
    res.end(PAGES[req.url.split("?")[0]] ?? PAGES["/"]);
  });
  await new Promise((done) => site.listen(8765, "127.0.0.1", done));
  mail(false);

  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "mailcode-demo-"));
  const context = await chromium.launchPersistentContext(profile, {
    channel: "msedge",
    headless: false,
    viewport: { width: 640, height: 400 },
    env: { ...process.env, MAILCODE_NO_HOST: "1" },
    args: ["--headless=new", `--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
  });
  try {
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker", { timeout: 15000 }));
    for (let i = 0; i < 40; i++) {
      if (await worker.evaluate(() => typeof chrome !== "undefined" && !!chrome.storage).catch(() => false)) break;
      await sleep(250);
    }
    await worker.evaluate(() =>
      chrome.storage.local.set({ address: "http://127.0.0.1:8399", token: "demo-token", autoFill: true, autoSubmit: true }),
    );
    for (const extra of context.pages().slice(1)) await extra.close();
    const tab = context.pages()[0] ?? (await context.newPage());
    await tab.goto("http://localhost:8765/");
    await tab.bringToFront();
    await sleep(3500);

    // Take a picture about ten times a second while the sign-in plays out.
    let recording = true;
    let count = 0;
    const started = Date.now();
    const times = [];
    const camera = (async () => {
      while (recording) {
        const name = String(count++).padStart(4, "0") + ".png";
        times.push(Date.now() - started);
        await tab.screenshot({ path: path.join(FRAMES, name) }).catch(() => {});
        await sleep(60);
      }
    })();

    await sleep(900);
    await tab.click("#email");
    await tab.type("#email", "me@example.test", { delay: 70 });
    await sleep(600);
    await tab.click("button");
    await tab.waitForSelector("#one");
    await sleep(1400);
    mail(true); // the email "arrives"
    await tab.waitForSelector(".done", { timeout: 20000 });
    await sleep(2500);
    recording = false;
    await camera;
    fs.writeFileSync(path.join(FRAMES, "times.json"), JSON.stringify(times));
    console.log(`PASS demo recorded, ${count} frames in ${FRAMES}`);
  } finally {
    await context.close();
    site.close();
    fs.rmSync(profile, { recursive: true, force: true });
  }
})().catch((error) => {
  console.error("FAIL", error.message);
  process.exit(1);
});
