// Checks the Firefox version of the extension in a real, hidden Firefox (or a
// browser built on it: set MAILCODE_FIREFOX to its program, for example zen.exe).
//
//   run.ps1 firefox      against the demo service; the real helper is not used
//
// With MAILCODE_REAL=1 (the Mac job on GitHub does this after a real install)
// nothing is set by hand: the extension has to find the service through the
// helper, as it does for a person.
//
// Firefox is driven over WebDriver BiDi, which it speaks by itself; no extra
// driver program is needed.
const path = require("path");
const http = require("http");
const os = require("os");
const fs = require("fs");
const { spawn } = require("child_process");

const ROOT = path.resolve(__dirname, "../..");
const EXT = path.join(ROOT, "extension-firefox");
const MAIL = process.env.MAILCODE_TEST_MAIL;
const SHOTS = process.env.MAILCODE_TEST_SHOTS || os.tmpdir();
const REAL = process.env.MAILCODE_REAL === "1";
const UUID = "5c0de5c0-de5c-4de5-8de5-c0de5c0de5c0";
const HOME = `moz-extension://${UUID}`;
const PORT = 9333;
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

const usual = process.platform === "darwin"
  ? ["/Applications/Firefox.app/Contents/MacOS/firefox"]
  : [`${process.env.ProgramFiles}\\Mozilla Firefox\\firefox.exe`, `${process.env["ProgramFiles(x86)"]}\\Mozilla Firefox\\firefox.exe`];
const PROGRAM = process.env.MAILCODE_FIREFOX || usual.find((place) => fs.existsSync(place));
const NAME = path.basename(PROGRAM || "firefox").replace(/\.exe$/i, "");

let failed = 0;
const check = (name, ok, detail = "") => {
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${NAME}: ${name}${detail ? `  -> ${detail}` : ""}`);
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

// ---- A very small WebDriver BiDi client --------------------------------------
async function connect() {
  for (let attempt = 0; attempt < 80; attempt++) {
    try {
      const socket = new WebSocket(`ws://127.0.0.1:${PORT}/session`);
      await new Promise((ready, fail) => {
        socket.onopen = ready;
        socket.onerror = () => fail(new Error("not yet"));
      });
      return socket;
    } catch {
      await sleep(250);
    }
  }
  throw new Error(`${NAME} did not open its remote-control port`);
}

function client(socket) {
  let next = 0;
  const waiting = new Map();
  socket.onmessage = (event) => {
    const message = JSON.parse(event.data);
    const entry = waiting.get(message.id);
    if (!entry) return;
    waiting.delete(message.id);
    if (message.type === "success") entry.done(message.result);
    else entry.fail(new Error(`${message.error}: ${message.message}`));
  };
  return (method, params = {}) =>
    new Promise((done, fail) => {
      const id = ++next;
      waiting.set(id, { done, fail });
      socket.send(JSON.stringify({ id, method, params }));
      setTimeout(() => waiting.delete(id) && fail(new Error(`${method} took too long`)), 60000);
    });
}

(async () => {
  if (!PROGRAM) throw new Error("Firefox was not found. Set MAILCODE_FIREFOX to its program.");
  if (!fs.existsSync(path.join(EXT, "manifest.json"))) throw new Error("Run  python -m mailcode.firefox  first: extension-firefox is missing.");

  const site = http.createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "text/html" });
    res.end(PAGE);
  });
  await new Promise((done) => site.listen(8765, "127.0.0.1", done));
  mail(false);

  // A throwaway profile. The extension's address is fixed beforehand so its pages can be opened.
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "mailcode-firefox-"));
  const prefs = {
    "extensions.webextensions.uuids": JSON.stringify({ "mailcode@fahad-cahn.github.io": UUID }),
    "browser.shell.checkDefaultBrowser": false,
    "browser.aboutwelcome.enabled": false,
    "browser.startup.homepage_override.mstone": "ignore",
    "datareporting.policy.dataSubmissionEnabled": false,
    "toolkit.telemetry.reportingpolicy.firstRun": false,
    "app.update.auto": false,
    "app.update.enabled": false,
    "remote.active-protocols": 1,
  };
  fs.writeFileSync(
    path.join(profile, "user.js"),
    Object.entries(prefs).map(([name, value]) => `user_pref(${JSON.stringify(name)}, ${JSON.stringify(value)});`).join("\n"),
  );

  // The second switch lets the test look inside the extension's own pages (this throwaway browser only).
  const env = { ...process.env, MOZ_HEADLESS: "1", MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: "1" };
  if (!REAL) env.MAILCODE_NO_HOST = "1"; // the helper on this computer must not hand over the real service
  const browser = spawn(PROGRAM, ["--headless", "--no-remote", "--new-instance", "--remote-debugging-port", String(PORT), "--profile", profile], {
    env,
    stdio: "ignore",
  });

  let socket;
  try {
    socket = await connect();
    const send = client(socket);
    await send("session.new", { capabilities: {} });

    const installed = await send("webExtension.install", { extensionData: { type: "path", path: EXT } });
    check("the extension loads", installed.extension === "mailcode@fahad-cahn.github.io", installed.extension);
    await sleep(2500);

    // Firefox does not let a remote-controlled tab be sent to an extension's
    // page. The extension opens its own welcome page when it is installed, so
    // that tab is used for the extension's pages, and a second one for the web.
    let own = "";
    for (let i = 0; i < 40 && !own; i++) {
      const tree = await send("browsingContext.getTree", {});
      own = tree.contexts.find((entry) => entry.url.startsWith(HOME))?.context ?? "";
      if (!own) await sleep(250);
    }
    check("the welcome page opens by itself after installing", Boolean(own));
    const web = (await send("browsingContext.create", { type: "tab" })).context;

    // Runs in a page and hands back whatever it returns, as JSON.
    const run = async (context, body) => {
      const answer = await send("script.evaluate", {
        expression: `(async () => { ${body} })().then((value) => JSON.stringify(value ?? null))`,
        target: { context },
        awaitPromise: true,
        resultOwnership: "none",
      });
      if (answer.type !== "success") throw new Error(JSON.stringify(answer.exceptionDetails?.text ?? answer));
      return JSON.parse(answer.result.value);
    };
    const shot = async (context, name) => {
      // Firefox refuses a picture of some of an extension's own pages; the checks do not depend on it.
      const picture = await send("browsingContext.captureScreenshot", { context }).catch(() => null);
      if (picture) fs.writeFileSync(path.join(SHOTS, name), Buffer.from(picture.data, "base64"));
    };
    const ownPage = async (page) => {
      await run(own, `location.href = ${JSON.stringify(`${HOME}/${page}`)}`).catch(() => {});
      await sleep(2500);
    };

    await ownPage("options.html#settings");
    check("the settings page opens", (await run(own, "return document.title")).includes("Sec-Mail"));
    // The helper: reached at all, and only what is safe to print comes back.
    const info = await run(own, `try {
        const a = await chrome.runtime.sendNativeMessage("com.mailcode.host", { cmd: "info", origin: location.origin });
        return { ok: a.ok, running: a.running, system: a.system, hasToken: Boolean(a.token), error: a.error };
      } catch (error) { return { ok: false, error: "unreachable: " + (error.message || error) }; }`);
    if (REAL) {
      check("the extension reaches the helper", info.ok === true && info.hasToken && info.running === true, JSON.stringify(info));
    } else {
      // Under test the helper answers "disabled" on purpose. Getting that answer shows Firefox can start it.
      check("the extension reaches the helper (when Sec-Mail is installed here)", info.error === "disabled" || /unreachable/.test(info.error ?? ""), JSON.stringify(info));
      if (info.error !== "disabled") console.log(`NOTE  ${NAME}: the helper is not registered for this browser on this computer, so that part was not checked`);
      await run(own, `await chrome.storage.local.set({ address: "http://127.0.0.1:8399", token: "demo-token" })`);
    }
    await run(own, `await chrome.storage.local.set({ autoFill: true })`);

    await send("browsingContext.activate", { context: web });
    await send("browsingContext.navigate", { context: web, url: "http://localhost:8765/", wait: "complete" });
    await sleep(3000);
    mail(true);
    let value = "";
    for (let i = 0; i < 100 && value !== "640915"; i++) {
      await sleep(300);
      value = await run(web, `return document.querySelector("#one")?.value ?? ""`);
    }
    check("a code from an email is typed into the page", value === "640915", value);
    await shot(web, `${NAME}-filled.png`);

    if (REAL) {
      check("the extension connected to the service by itself", (await run(own, `return Boolean((await chrome.storage.local.get("token")).token)`)) === true);
    }

    // Closing the web tab brings the extension's tab to the front, where its animations run.
    await send("browsingContext.close", { context: web });
    await ownPage("popup.html");
    let popup = "";
    for (let i = 0; i < 60 && !popup.includes("640915"); i++) {
      await sleep(300);
      popup = (await run(own, `return document.body.innerText`)).replace(/\s/g, "");
    }
    check("the popup shows the code", popup.includes("640915"), popup.slice(0, 120));
    await shot(own, `${NAME}-popup.png`);

    await ownPage("options.html#settings");
    const words = await run(own, `return document.body.innerText`);
    check("the settings page shows its switches", words.includes("Fill in codes automatically"));
    await shot(own, `${NAME}-settings.png`);
  } finally {
    try { socket?.close(); } catch {}
    // Firefox runs several processes; on Windows kill() only ends the first,
    // and the rest keep the profile open (and block the next test run).
    if (process.platform === "win32") {
      try { require("child_process").execFileSync("taskkill", ["/PID", String(browser.pid), "/T", "/F"], { stdio: "ignore" }); } catch {}
    } else {
      browser.kill();
    }
    site.close();
    await sleep(1500);
    try {
      fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
    } catch (error) {
      console.log(`note: the test profile ${profile} could not be removed (${error.code}); it is only a temporary folder.`);
    }
  }
  console.log(failed ? `${failed} FAILED` : "ALL PASSED");
  process.exit(failed ? 1 : 0);
})().catch((error) => {
  console.error("FAIL", error.stack || error.message);
  process.exit(1);
});
