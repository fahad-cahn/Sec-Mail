// Does the extension pick up a newer version from its folder by itself,
// and do already-open pages keep working afterwards?
const path = require("path"), http = require("http"), os = require("os"), fs = require("fs");
const { chromium } = require("playwright-core");
const SOURCE = path.resolve(__dirname, "../../extension");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, detail = "") => {
  results.push(ok);
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  -> " + detail : ""}`);
};

(async () => {
  const ext = fs.mkdtempSync(path.join(os.tmpdir(), "mailcode-ext-"));
  fs.cpSync(SOURCE, ext, { recursive: true });
  const manifestFile = path.join(ext, "manifest.json");
  const manifest = JSON.parse(fs.readFileSync(manifestFile, "utf8"));
  const how = process.argv[2] || "popup"; // "popup": open the popup; "alarm": wait for the one-minute check

  const site = http.createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "text/html" });
    res.end('<!doctype html><title>t</title><p>We sent you a verification code.</p><input id="one" autocomplete="one-time-code">');
  });
  await new Promise((d) => site.listen(8767, "127.0.0.1", d));
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "mailcode-update-"));
  const context = await chromium.launchPersistentContext(profile, {
    channel: "msedge", headless: false, env: { ...process.env, MAILCODE_NO_HOST: "1" },
    args: ["--headless=new", `--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
  });
  try {
    let worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
    const id = new URL(worker.url()).host;
    await sleep(1500);
    await worker.evaluate(() => chrome.storage.local.set({ address: "http://127.0.0.1:8399", token: "demo-token", autoFill: false }));
    const page = await context.newPage();
    await page.goto("http://localhost:8767/");
    await sleep(1500);
    check("in-page part is there before the update", (await page.locator("mailcode-ui").count()) === 1);

    // A "new version" lands in the folder.
    manifest.version = "9.9.9";
    fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 2));

    if (how === "popup") {
      const popup = await context.newPage();
      await popup.goto(`chrome-extension://${id}/popup.html`).catch(() => {});
    } else {
      console.log("waiting for the one-minute check…");
    }
    let version = "";
    for (let i = 0; i < 160 && version !== "9.9.9"; i++) {
      await sleep(500);
      worker = context.serviceWorkers().find((w) => w.url().includes(id)) ?? worker;
      version = await worker.evaluate(() => chrome.runtime.getManifest().version).catch(() => "");
    }
    check(`the extension reloaded itself (${how})`, version === "9.9.9", version);

    await sleep(2500);
    await page.bringToFront();
    check("the page that was already open has exactly one in-page part again", (await page.locator("mailcode-ui").count()) === 1, String(await page.locator("mailcode-ui").count()));
    const status = await worker.evaluate(async () => {
      const [tab] = await chrome.tabs.query({ url: "http://localhost:8767/*" });
      return chrome.tabs.sendMessage(tab.id, { type: "mailcode-status" });
    }).catch((e) => String(e));
    check("and it answers the new version", status?.field === true, JSON.stringify(status));
  } catch (error) {
    check("run finished", false, error.message.split("\n")[0]);
  } finally {
    await context.close();
    site.close();
    fs.rmSync(profile, { recursive: true, force: true });
    fs.rmSync(ext, { recursive: true, force: true });
  }
  process.exit(results.every(Boolean) ? 0 : 1);
})();
