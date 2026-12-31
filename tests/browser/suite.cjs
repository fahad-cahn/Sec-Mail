// Drives the extension in a throwaway Edge profile against a demo service (port 8399)
// that reads the emails in a folder. Start it with run.ps1, which sets everything up.
const path = require("path");
const http = require("http");
const os = require("os");
const fs = require("fs");
const net = require("net");
const { chromium } = require("playwright-core");

const EXT = path.resolve(__dirname, "../../extension");
const MAIL = process.env.MAILCODE_TEST_MAIL;
const SHOTS = process.env.MAILCODE_TEST_SHOTS;
fs.mkdirSync(SHOTS, { recursive: true });

const shell = (body) => `<!doctype html><meta charset="utf-8"><title>Sec-Mail automated test</title>
<body style="font-family:system-ui;max-width:420px;margin:60px auto">
<h2>Check your email</h2><p>We sent you a code.</p>${body}</body>`;
const raw = (body) => `<!doctype html><meta charset="utf-8"><title>Sec-Mail automated test</title><body style="font-family:system-ui;max-width:420px;margin:60px auto">${body}</body>`;
// A page made of components, like Reddit's: the box is two shadow roots deep, and what
// it is for stands around the inner component, or inside the outer one.
const components = (outside, inside) => `<!doctype html><meta charset="utf-8"><title>Sec-Mail automated test</title><body>
  ${outside}<sign-in></sign-in><script>
    sessionStorage.setItem("mailcode-address-at", String(Date.now())); // the address was typed on the step before
    const part = (name, html) => customElements.define(name, class extends HTMLElement {
      connectedCallback() { this.attachShadow({ mode: "open" }).innerHTML = html; }
    });
    part("text-box", '<label><span>Verification code *</span><input id="one" name="otp" autocomplete="one-time-code"></label>');
    part("sign-in", '<div>${inside}<div><text-box></text-box></div></div>');
  </script></body>`;
const APP_WORDS = "<h1>Enter the 6-digit code from your authenticator app</h1><p>Two-factor authentication is on for this account.</p>";
const PAGES = {
  "/x-app-around": components(APP_WORDS, ""),
  "/x-app-inside": components("", APP_WORDS),
  "/y-components": components("", "<h1>Verify your email</h1><p>Enter the 6-digit code we emailed you.</p>"),
  "/": shell(`<form><input id="one" autocomplete="one-time-code" inputmode="numeric" style="font-size:18px;padding:8px;width:220px"></form>`),
  "/boxes": shell(`<form>${'<input maxlength="1" class="box" style="width:38px;height:44px;font-size:20px;text-align:center;margin-right:6px">'.repeat(6)}</form>`),
  "/plain": shell(`<form><label>Code <input id="one" name="code" style="font-size:18px;padding:8px"></label></form>`),
  "/unnamed": shell(`<p>Enter the verification code from your inbox.</p><input id="one" style="font-size:18px;padding:8px">`),
  "/words": shell(`<p>Enter the 6-digit code to continue.</p><div contenteditable id="fake" style="border:1px solid #999;height:36px;width:200px"></div>`),
  "/shadow": shell(`<code-box></code-box><script>
    class CodeBox extends HTMLElement { connectedCallback() {
      this.attachShadow({ mode: "open" }).innerHTML = '<input id="inner" autocomplete="one-time-code" style="font-size:18px;padding:8px">';
    } }
    customElements.define("code-box", CodeBox);</script>`),
  "/nothing": `<!doctype html><meta charset="utf-8"><title>Notes</title><body style="font-family:system-ui;margin:60px"><h2>My notes</h2><input id="one" style="font-size:18px;padding:8px"></body>`,
  "/row": shell(`<p>Enter this code to continue.</p><div><input class="r" autocomplete="one-time-code" style="width:50px;height:50px">${'<input class="r" style="width:50px;height:50px">'.repeat(5)}</div>`),
  "/verify": `<!doctype html><meta charset="utf-8"><title>Sec-Mail automated test</title><body style="font-family:system-ui;max-width:420px;margin:60px auto"><h2>Confirm your email</h2><p>We sent you an email with a verification link. Click the link to finish.</p></body>`,
  "/account": `<!doctype html><meta charset="utf-8"><title>Sec-Mail automated test</title><body style="font-family:system-ui;margin:60px"><h2>Account</h2><button id="change">Change Password</button> <a id="forgot" href="/account-sent">Forgot password?</a> <button id="other">Save</button></body>`,
  "/account-sent": `<!doctype html><meta charset="utf-8"><title>Sec-Mail automated test</title><body><h2>Almost done</h2></body>`,
  "/readme": `<!doctype html><meta charset="utf-8"><title>Sec-Mail automated test</title><body style="font-family:system-ui;margin:40px">
    <input id="one" aria-label="Go to file" placeholder="Go to file" style="font-size:16px;padding:6px">
    <h1>A project page</h1><p>The site says "we sent a code to your email", and the verification code is typed in for you.</p>
    ${"<p>This is a long page about a project. It explains many things at length and is not a sign-in step at all.</p>".repeat(60)}</body>`,
  // A password manager's card item, like Vaultwarden's: its label is not linked to the box.
  "/card": shell(`<div><div><span>Cardholder name</span><input></div><div><span>Number</span><input></div><div><span>Expiration year</span><input></div><div><span>Security code (CVV)</span><input id="one" style="font-size:18px;padding:8px"></div></div>`),
  // A shop checkout whose card box says "security code" and is linked to its label.
  "/checkout": shell(`<p>Enter the verification code if your bank asks for one.</p><form><label>Card number <input autocomplete="cc-number"></label><label>Security code <input id="one" name="securityCode"></label></form>`),
  // Codes that never come by email.
  "/authenticator": shell(`<div role="dialog"><h2>Set up authenticator app</h2><p>Enter the 6-digit code you see in the app</p><input id="one" placeholder="Enter Code" style="font-size:18px;padding:8px"></div>`),
  "/sms": `<!doctype html><title>Sec-Mail automated test</title><body><h2>Check your phone</h2><p>We sent a verification code by text message to the number ending in 42.</p><input id="one" autocomplete="one-time-code" style="font-size:18px;padding:8px"></body>`,
  // Boxes for codes you type yourself, on pages that send nothing by email.
  "/meet": `<!doctype html><title>Sec-Mail automated test</title><body><h1>Video calls and meetings</h1><button>New meeting</button><input id="one" placeholder="Enter a code or link" aria-label="Enter a code or nickname"><button>Join</button></body>`,
  "/redeem": `<!doctype html><title>Sec-Mail automated test</title><body><h1>Redeem</h1><label>Code <input id="one" name="code"></label><button>Redeem</button></body>`,
  "/x-zoom": raw(`<h1>Join meeting</h1><label>Meeting ID or personal link name <input id="one"></label><label>Passcode <input name="passcode"></label><button>Join</button>`),
  "/x-coupon": raw(`<h1>Your basket</h1><p>Total 42.00</p><label>Have a code? <input id="one" name="code" placeholder="Enter code"></label><button>Apply</button>`),
  "/x-giftcard": raw(`<h1>Redeem a gift card</h1><p>Enter your code to add it to your balance.</p><label>Claim code <input id="one" name="claimCode"></label><button>Apply to balance</button>`),
  "/x-productkey": raw(`<h1>Activate</h1><p>Enter the 25-character code that came with your product.</p><input id="one" placeholder="XXXXX-XXXXX-XXXXX-XXXXX-XXXXX"><button>Next</button>`),
  "/x-tv": raw(`<h1>Sign in on your TV</h1><p>Enter the code shown on your TV.</p><input id="one" autocomplete="one-time-code"><button>Continue</button>`),
  "/x-device": raw(`<h1>Enter code</h1><p>Enter the code displayed on your app or device.</p><input id="one" name="otc"><button>Next</button>`),
  "/x-classroom": raw(`<h1>Join class</h1><p>Ask your teacher for the class code, then enter it here.</p><label>Class code <input id="one" name="code"></label>`),
  "/x-pin": raw(`<h1>Online banking</h1><label>PIN <input id="one" name="pin" type="password"></label><label>Customer number <input name="customer"></label>`),
  "/x-token": raw(`<h1>Settings</h1><label>API token <input id="one" name="token"></label><label>Webhook URL <input name="url"></label><button>Save</button>`),
  "/x-steam": raw(`<h1>Steam Guard</h1><p>Enter the current code displayed in the Steam Mobile App.</p><input id="one" maxlength="5"><button>Submit</button>`),
  "/x-whatsapp": raw(`<h1>Verify your number</h1><p>We sent a 6-digit code to your WhatsApp.</p><input id="one" autocomplete="one-time-code">`),
  "/x-push": raw(`<h1>Check your phone</h1><p>Tap Yes on the push notification, or enter the code from the mobile app.</p><input id="one" name="otp">`),
  "/x-invite": raw(`<h1>Create account</h1><label>Email <input type="email"></label><label>Invite code (optional) <input id="one" name="inviteCode"></label><button>Sign up</button>`),
  "/x-tracking": raw(`<h1>Track your parcel</h1><label>Tracking code <input id="one" name="code"></label><button>Track</button>`),
  "/x-wifi": raw(`<h1>Welcome</h1><label>Code <input id="one" name="code"></label><button>Go</button>`),
  "/x-backup": raw(`<h1>Two-step verification</h1><p>Enter one of your 8-digit backup codes.</p><input id="one" name="backupCode">`),
  "/y-booking": raw(`<h1>Verify your email address to sign in</h1><p>We sent a verification code to someone@example.test. Enter this code to continue.</p><input maxlength="1" style="width:30px"><input maxlength="1" style="width:30px"><input maxlength="1" style="width:30px"><input maxlength="1" style="width:30px"><input maxlength="1" style="width:30px"><input maxlength="1" style="width:30px"><p>Didn't get an email? Check your spam folder.</p>`),
  "/y-microsoft": raw(`<h1>Enter code</h1><p>We emailed a code to so*****@example.test. Please enter the code to sign in.</p><input id="one" name="otc" autocomplete="one-time-code"><button>Sign in</button>`),
  "/y-plaincode": raw(`<h1>Check your inbox</h1><p>We just sent you an email with a sign-in code.</p><label>Code <input id="one" name="code"></label><button>Continue</button>`),
  "/y-unnamed": raw(`<h1>One more step</h1><div><p>We sent you a code by email. Enter it below.</p><input id="one"></div>`),
  "/y-german": raw(`<h1>Anmeldung bestätigen</h1><p>Wir haben Ihnen einen Bestätigungscode an Ihre E-Mail-Adresse gesendet.</p><label>Code <input id="one" name="code"></label>`),
  "/y-both": raw(`<h1>Verify it's you</h1><p>We sent a code to your email someone@example.test. You can also use your authenticator app.</p><input id="one" autocomplete="one-time-code">`),
  "/lookup": shell(`<p>Enter the verification code we emailed you.</p><div role="search"><input id="one" role="combobox" aria-label="Go to file"></div>`),
  "/to": `<!doctype html><meta charset="utf-8"><title>Sec-Mail automated test</title><body style="font-family:system-ui;max-width:420px;margin:60px auto">
    <h2>Check your email</h2><p>We sent a verification code to <b>second@example.test</b>. Enter it to continue.</p>
    <input id="one" autocomplete="one-time-code" style="font-size:18px;padding:8px"></body>`,
  "/outer": `<!doctype html><meta charset="utf-8"><title>Sec-Mail automated test</title><body style="font-family:system-ui;margin:40px">
    <h2>A shop that signs you in through another company</h2>
    <iframe src="http://localhost:8765/" style="width:520px;height:300px;border:1px solid #999"></iframe></body>`,
  "/submit": shell(`<form onsubmit="window.sent = (window.sent || 0) + 1; return false">
    <input id="one" autocomplete="one-time-code" style="font-size:18px;padding:8px;width:220px">
    <button type="submit">Verify email</button>
    <button type="button" onclick="window.resent = true">Resend code</button></form>`),
  "/y-es": raw(`<h1>Revisa tu correo</h1><p>Te hemos enviado un código a ana@example.test.</p><label>Código <input id="one" name="c"></label>`),
  "/y-fr": raw(`<h1>Connexion</h1><p>Nous avons envoyé un code à ana@example.test par e-mail.</p><label>Code de vérification <input id="one" name="c"></label>`),
  "/y-tr": raw(`<h1>Giriş</h1><p>E-posta adresinize bir kod gönderdik.</p><label>Doğrulama kodu <input id="one" name="c"></label>`),
  "/y-ru": raw(`<h1>Вход</h1><p>Мы отправили код на вашу почту.</p><label>Код <input id="one" name="c"></label>`),
  "/y-ar": raw(`<h1>تسجيل الدخول</h1><p>أرسلنا رمز التحقق إلى بريدك الإلكتروني.</p><label>رمز التحقق <input id="one" name="c"></label>`),
  "/y-ja": raw(`<h1>ログイン</h1><p>確認コードをメールで送信しました。</p><label>確認コード <input id="one" name="c"></label>`),
  "/y-zh": raw(`<h1>登录</h1><p>验证码已发送至您的邮箱。</p><label>验证码 <input id="one" name="c"></label>`),
  "/y-ko": raw(`<h1>로그인</h1><p>이메일로 인증번호를 보냈습니다.</p><label>인증번호 <input id="one" name="c"></label>`),
  "/x-es-postal": raw(`<h1>Dirección</h1><p>Te enviamos un correo con el pedido.</p><label>Código postal <input id="one" name="c"></label>`),
  "/x-zh-sms": raw(`<h1>登录</h1><p>验证码已通过短信发送。</p><label>验证码 <input id="one" name="c"></label>`),
  "/x-ja-coupon": raw(`<h1>お支払い</h1><p>確認メールを送信しました。</p><label>クーポンコード <input id="one" name="c"></label>`),
  "/submit-pay": shell(`<form onsubmit="window.sent = (window.sent || 0) + 1; return false"><p>Confirm your payment of 42.00 to Example Shop.</p>
    <input id="one" autocomplete="one-time-code"><button type="submit">Confirm</button></form>`),
  "/submit-es": shell(`<form onsubmit="window.sent = (window.sent || 0) + 1; return false">
    <input id="one" autocomplete="one-time-code"><button type="button" onclick="window.resent = true">Reenviar código</button><button type="button" onclick="window.sent = (window.sent || 0) + 1">Continuar</button></form>`),
  "/promo": shell(`<form><label>Promo code <input id="one" name="promo_code"></label></form>`),
};

const results = [];
const check = (name, ok, detail = "") => {
  results.push(ok);
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  -> " + detail : ""}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Make only the named emails recent; everything else becomes two hours old.
const only = (...names) => {
  for (const file of fs.readdirSync(MAIL)) {
    const when = names.includes(file) ? new Date() : new Date(Date.now() - 7200e3);
    fs.utimesSync(path.join(MAIL, file), when, when);
  }
};

(async () => {
  const site = http.createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "text/html" });
    res.end(PAGES[req.url] ?? PAGES["/"]);
  });
  await new Promise((done) => site.listen(8765, "127.0.0.1", done));

  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "mailcode-test-"));
  const context = await chromium.launchPersistentContext(profile, {
    channel: "msedge",
    headless: false,
    viewport: { width: 900, height: 520 },
    // The helper on this computer must not be used by tests: it would reach the real service.
    env: { ...process.env, MAILCODE_NO_HOST: "1" },
    args: ["--headless=new", `--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
  });
  try {
    const worker =
      context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker", { timeout: 15000 }));
    const id = new URL(worker.url()).host;
    for (let i = 0; i < 40; i++) {
      if (await worker.evaluate(() => typeof chrome !== "undefined" && !!chrome.storage).catch(() => false)) break;
      await sleep(250);
    }
    const set = (values) => worker.evaluate((v) => chrome.storage.local.set(v), values);
    const fresh = () => worker.evaluate(() => chrome.storage.session.clear());
    const shortcut = (url) =>
      worker.evaluate(async (u) => {
        const [tab] = await chrome.tabs.query({ url: u + "*" });
        chrome.commands.onCommand.dispatch("grab-code", tab);
      }, url);
    await set({ address: "http://127.0.0.1:8399", token: "demo-token", autoFill: false });
    // Web test pages all reuse one tab, so a run does not litter Alt+Tab with windows.
    let webPage = null;
    const open = async (url) => {
      if (url.startsWith("chrome-extension://")) {
        const own = await context.newPage();
        await own.goto(url);
        await own.bringToFront();
        return own;
      }
      if (!webPage) {
        webPage = await context.newPage();
        webPage.close = async () => {
          await webPage.goto("about:blank");
        };
      }
      await webPage.goto(url);
      await webPage.bringToFront();
      return webPage;
    };
    // A page that says "we sent you a link": the link card should appear by itself.
    const popup0Shot = async () => {
      only();
      await sleep(3000);
      const waiting = await open("http://localhost:8765/verify");
      await sleep(4000);
      only("verify.eml");
      await sleep(9000);
      await waiting.screenshot({ path: path.join(SHOTS, "verify-card.png") });
      const tabs = context.pages().length;
      check("a verify link is offered but not opened by itself", context.pages().length === tabs && waiting.url().endsWith("/verify"));
      await waiting.close();
      await fresh();
      only("link.eml");
      await sleep(3000);
    };
    const filledWith = (page, expected, ms = 12000) =>
      page.waitForFunction((v) => document.querySelector("#one")?.value === v, expected, { timeout: ms }).then(() => true, () => false);

    // --- Settings page
    const options = await open(`chrome-extension://${id}/options.html`);
    await options.setViewportSize({ width: 1100, height: 860 });
    const tab = async (name) => {
      await options.evaluate((n) => (location.hash = n), name);
      await sleep(350);
    };
    for (let i = 0; i < 40 && (await options.textContent("#connectionState")) === "Checking…"; i++) await sleep(250);
    check("settings: the page opens on the mailboxes", (await options.isVisible("#addMailbox")) && !(await options.isVisible("#statusCard")));
    await tab("settings");
    check("settings: it says running", (await options.innerText("#connectionState")) === "Sec-Mail is running", (await options.innerText("#statusCard")).split("\n").join(" | "));
    check("settings: no start/stop button without the helper", !(await options.isVisible("#power")));
    await sleep(500);
    await options.screenshot({ path: path.join(SHOTS, "options-settings.png") });

    await tab("mailboxes");
    await options.waitForSelector("#mailboxes .avatar");
    const listed = (await options.innerText("#mailboxes")).split("\n").join(" | ");
    check("settings: a working mailbox is listed without a status label", listed.includes("demo") && !listed.includes("Connected") && !(await options.isVisible("#sideState")), listed);
    check("settings: only the chosen section shows", !(await options.isVisible("#statusCard")) && (await options.isVisible("#addMailbox")));
    await options.screenshot({ path: path.join(SHOTS, "options.png") });

    // --- Adding a mailbox: the chooser, then an app password against a tiny mail server inside this test
    const imapSockets = new Set();
    let refuseAll = false; // as if the app password had been taken back
    const imap = net.createServer((socket) => {
      imapSockets.add(socket);
      socket.write("* OK ready\r\n");
      socket.on("data", (data) => {
        for (const line of data.toString().split("\r\n").filter(Boolean)) {
          const [tag, ...rest] = line.split(" ");
          const command = rest.join(" ").toUpperCase();
          if (command.startsWith("LOGIN") && (refuseAll || !line.includes("right-password"))) socket.write(`${tag} NO wrong\r\n`);
          else if (command.startsWith("CAPABILITY")) socket.write(`* CAPABILITY IMAP4rev1\r\n${tag} OK done\r\n`);
          else if (command.startsWith("LIST")) socket.write(`* LIST (\\HasNoChildren) "/" "INBOX"\r\n${tag} OK done\r\n`);
          else if (command.startsWith("EXAMINE")) socket.write(`* 0 EXISTS\r\n${tag} OK done\r\n`);
          else if (command.startsWith("UID SEARCH")) socket.write(`* SEARCH\r\n${tag} OK done\r\n`);
          else if (command.startsWith("LOGOUT")) socket.end(`* BYE\r\n${tag} OK done\r\n`);
          else socket.write(`${tag} OK done\r\n`);
        }
      });
      socket.on("error", () => {});
    });
    await new Promise((done) => imap.listen(0, "127.0.0.1", done));
    await options.click("#addMailbox");
    await sleep(400);
    const choices = (await options.innerText("#chooser")).split("\n").filter(Boolean).join(" | ");
    check("settings: Add mailbox offers Gmail, Outlook and other providers", (await options.isVisible("#chooseGmail")) && (await options.isVisible("#chooseOutlook")) && (await options.isVisible("#chooseOther")), choices);
    check("settings: Gmail uses an app password, and without a Google app offers no Google sign-in", (await options.innerText("#gmailHow")).includes("app password") && !(await options.isVisible("#gmailSignInLink")));
    await options.screenshot({ path: path.join(SHOTS, "options-add.png") });
    const [google] = await Promise.all([context.waitForEvent("page", { timeout: 10000 }), options.click("#chooseGmail")]);
    for (let i = 0; i < 40 && !google.url().includes("google.com"); i++) await sleep(250);
    check("settings: Gmail opens Google's app password page in a new tab", google.url().includes("google.com"), google.url().slice(0, 60));
    await google.close();
    await options.bringToFront();
    await sleep(300);
    check("settings: the Gmail form explains app passwords and shows Google's steps", (await options.isVisible("#gmailSteps")) && (await options.innerText(".about")).includes("What is an app password?") && !(await options.isVisible("#hostRow")));
    await options.screenshot({ path: path.join(SHOTS, "options-password.png") });
    await options.click("#passwordBack");
    check("settings: Back returns to the choices", await options.isVisible("#chooseOther"));
    await options.click("#chooseOther");
    check("settings: another provider asks for its mail server", (await options.isVisible("#hostRow")) && !(await options.isVisible("#gmailSteps")));
    await options.fill("#passwordAddress", "someone@example.test");
    await options.fill("#passwordName", "Work");
    await options.fill("#passwordHost", `127.0.0.1:${imap.address().port}`);
    await options.fill("#passwordValue", "not it");
    await options.click("#passwordSave");
    for (let i = 0; i < 30 && !/accept/.test(await options.innerText("#passwordMessage")); i++) await sleep(300);
    check("settings: a wrong app password is explained", (await options.innerText("#passwordMessage")).includes("did not accept"), await options.innerText("#passwordMessage"));
    await options.fill("#passwordValue", "right -password");
    await options.click("#passwordSave");
    for (let i = 0; i < 40 && !(await options.innerText("#mailboxes")).includes("someone@"); i++) await sleep(300);
    const added = (await options.innerText("#mailboxes")).split("\n").join(" | ");
    check("settings: the right app password adds the mailbox and closes the dialog", added.includes("someone@example.test") && added.includes("Work") && (await options.locator("#mailboxes .key").count()) === 1 && !(await options.isVisible("#addDialog")), added);
    await options.click('#mailboxes button[aria-label="Change the name of someone@example.test"]');
    await options.fill('#mailboxes input[aria-label="Name of someone@example.test"]', "Office");
    await options.keyboard.press("Enter");
    for (let i = 0; i < 20 && !(await options.innerText("#mailboxes")).includes("Office"); i++) await sleep(300);
    await options.reload();
    await tab("mailboxes");
    await options.waitForSelector("#mailboxes .avatar");
    const renamed = (await options.innerText("#mailboxes")).split("\n").join(" | ");
    check("settings: a mailbox can be given another name", renamed.includes("Office") && !renamed.includes("Work") && renamed.includes("someone@example.test"), renamed);
    // A sign-in that was opened but never finished can be cancelled. The service's answers
    // are made up here, so no real sign-in page opens.
    await tab("mailboxes");
    await options.evaluate(() => {
      const real = window.fetch.bind(window);
      let signin = { running: false, kind: null, error: null, added: null };
      window.asked = [];
      window.fetch = async (url, how = {}) => {
        const answer = (body) => new Response(JSON.stringify(body), { status: 200 });
        if (/v1\/mailboxes\?kind=outlook/.test(url)) {
          signin = { ...signin, running: true, kind: "outlook" };
          return answer({ started: true });
        }
        if (/v1\/signin/.test(url)) {
          window.asked.push(how.method);
          signin = { ...signin, running: false, cancelled: true };
          return answer({ cancelled: true });
        }
        const response = await real(url, how);
        return /v1\/status/.test(url) ? answer({ ...(await response.json()), signin }) : response;
      };
    });
    await options.click("#addMailbox");
    await options.click("#chooseOutlook");
    await options.waitForSelector("#cancelSignIn", { timeout: 5000 });
    await options.screenshot({ path: path.join(SHOTS, "options-signing-in.png") });
    await options.click("#cancelSignIn");
    await options.waitForFunction(() => !document.querySelector("#addMailbox").disabled, null, { timeout: 8000 }).catch(() => {});
    check("settings: an unfinished sign-in can be cancelled and another one started", (await options.isEnabled("#addMailbox")) && !(await options.isVisible("#signingIn")) && (await options.innerText("#addNote")) === "" && (await options.evaluate(() => window.asked.join())) === "DELETE");

    // The mail server is gone for a moment: that passes, so nobody is asked to sign in again.
    const imapPort = imap.address().port;
    imap.close();
    for (const socket of imapSockets) socket.destroy();
    await sleep(3000);
    await options.reload();
    await tab("mailboxes");
    for (let i = 0; i < 40 && !(await options.innerText("#mailboxes")).includes("Trying again"); i++) await sleep(300);
    const away = (await options.innerText("#mailboxes")).split("\n").join(" | ");
    check("settings: a mail server that cannot be reached is tried again, without asking for a sign-in", away.includes("Trying again") && !away.includes("Sign in again") && !away.includes("Needs attention"), away);
    check("and the toolbar icon gets no mark for it", (await worker.evaluate(() => chrome.action.getBadgeText({}))) === "");
    // It is back, but no longer takes the password: now the mailbox needs attention.
    refuseAll = true;
    await new Promise((done) => imap.listen(imapPort, "127.0.0.1", done));
    for (let i = 0; i < 60 && !(await options.innerText("#mailboxes")).includes("Needs attention"); i++) {
      if (i % 10 === 9) {
        await options.reload();
        await tab("mailboxes");
      }
      await sleep(300);
    }
    const broken = (await options.innerText("#mailboxes")).split("\n").join(" | ");
    check("settings: a mailbox that stopped working says so and offers Sign in again", broken.includes("Needs attention") && broken.includes("Sign in again"), broken);
    for (let i = 0; i < 20 && (await worker.evaluate(() => chrome.action.getBadgeText({}))) !== "!"; i++) await sleep(300);
    check("the toolbar icon gets a mark when a mailbox needs attention", (await worker.evaluate(() => chrome.action.getBadgeText({}))) === "!", await worker.evaluate(() => chrome.action.getTitle({})));
    await options.click('#mailboxes li:has-text("someone@example.test") button:has-text("Sign in again")');
    await sleep(300);
    check("settings: Sign in again opens the form with the address filled in", (await options.isVisible("#passwordForm")) && (await options.inputValue("#passwordAddress")) === "someone@example.test" && (await options.inputValue("#passwordHost")).startsWith("127.0.0.1:"));
    await options.click("#addClose");
    await options.click('#mailboxes button[aria-label="Remove someone@example.test"]');
    await options.click('#mailboxes button[aria-label="Remove someone@example.test"]');
    for (let i = 0; i < 30 && (await options.innerText("#mailboxes")).includes("someone@"); i++) await sleep(300);
    check("settings: and it can be removed again", !(await options.innerText("#mailboxes")).includes("someone@example.test"));
    for (let i = 0; i < 20 && (await worker.evaluate(() => chrome.action.getBadgeText({}))) !== ""; i++) await sleep(300);
    imap.close();
    for (const socket of imapSockets) socket.destroy();
    check("the mark goes away once nothing needs attention", (await worker.evaluate(() => chrome.action.getBadgeText({}))) === "");

    await tab("settings");
    await options.click("#autoFill");
    check("settings: a switch saves at once", (await worker.evaluate(async () => (await chrome.storage.local.get("autoFill")).autoFill)) === true);
    await options.click("#autoFill");
    await options.screenshot({ path: path.join(SHOTS, "options-switches.png") });

    await tab("settings");
    check("settings: without the helper, it says how to finish the setup", await options.isVisible("#helperMissing"));
    const ping = () => fetch("http://127.0.0.1:8399/v1/ping", { headers: { Authorization: "Bearer demo-token" } }).then((r) => r.json());
    await options.click("#alwaysWatch");
    for (let i = 0; i < 20 && !(await ping()).always_watch; i++) await sleep(200);
    check("settings: 'Show codes for other programs' switches always-on watching on in the service", (await ping()).always_watch === true);
    await options.click("#alwaysWatch");
    for (let i = 0; i < 20 && (await ping()).always_watch; i++) await sleep(200);
    check("and off again", (await ping()).always_watch === false);
    await options.click('#theme button[data-theme-choice="dark"]');
    await sleep(300);
    check("settings: choosing Dark turns the page dark", (await options.evaluate(() => document.documentElement.dataset.theme)) === "dark" && (await options.getAttribute('#theme button[data-theme-choice="dark"]', "aria-checked")) === "true");
    await options.screenshot({ path: path.join(SHOTS, "options-advanced-dark.png") });
    await options.click('#theme button[data-theme-choice="system"]');
    await sleep(300);
    check("settings: System goes back to following the computer", (await options.evaluate(() => document.documentElement.dataset.theme)) === undefined);

    check("settings: updates have a row of their own", (await options.isVisible("#updateRow")) && (await options.innerText("#updateText")).includes("Git"), await options.innerText("#updateRow"));
    check("settings: Connect by hand is hidden while connected", !(await options.isVisible("#connectionForm")));
    await set({ token: "broken", paused: true });
    await options.reload();
    for (let i = 0; i < 20 && (await options.textContent("#connectionState")) !== "Sec-Mail is stopped"; i++) await sleep(300);
    await tab("settings");
    check("settings: and while Sec-Mail is stopped on purpose", (await options.textContent("#connectionState")) === "Sec-Mail is stopped" && !(await options.isVisible("#connectionForm")));
    await set({ paused: false });
    await options.reload();
    await tab("settings");
    for (let i = 0; i < 20 && !(await options.isVisible("#connectionForm")); i++) await sleep(300);
    check("settings: it shows, folded, when connecting fails", (await options.isVisible("#connectionForm")) && !(await options.isVisible("#token")));
    await options.click("#connectionForm > summary");
    await sleep(700); // it slides open
    await options.fill("#token", "wrong");
    await options.click("#save");
    for (let i = 0; i < 20 && !(await options.innerText("#formMessage")); i++) await sleep(300);
    check("settings: a wrong token is explained", (await options.innerText("#formMessage")).includes("token is wrong"), await options.innerText("#formMessage"));
    await options.fill("#token", "demo-token");
    await options.click("#save");
    for (let i = 0; i < 20 && (await options.textContent("#connectionState")) !== "Sec-Mail is running"; i++) await sleep(300);
    check("settings: the right token connects again", (await options.textContent("#connectionState")) === "Sec-Mail is running");
    check("settings: Connect by hand goes away again once connected", !(await options.isVisible("#connectionForm")));

    // --- Auto-fill off: nothing happens until asked
    only("site.eml");
    let page = await open("http://localhost:8765/");
    await sleep(2500);
    check("auto-fill off: field stays empty", (await page.inputValue("#one")) === "");
    await page.screenshot({ path: path.join(SHOTS, "button.png") });
    await shortcut("http://localhost:8765/");
    check("shortcut fills a matching site", await filledWith(page, "640915"), await page.inputValue("#one"));
    await sleep(300);
    await page.screenshot({ path: path.join(SHOTS, "filled.png") });
    await page.close();

    // --- Auto-fill on
    await set({ autoFill: true });
    await fresh();
    only("site.eml");
    page = await open("http://localhost:8765/");
    check("auto-fill fills a fresh code from a matching sender", await filledWith(page, "640915"));
    await page.fill("#one", "");
    await sleep(2500);
    check("a deleted code is not typed in again by itself", (await page.inputValue("#one")) === "");
    await shortcut("http://localhost:8765/");
    check("but it is when asked", await filledWith(page, "640915", 4000));
    await page.reload();
    await sleep(3000);
    check("auto-fill does not reuse a code after reload", (await page.inputValue("#one")) === "");
    await page.close();

    await fresh();
    only("site.eml");
    page = await open("http://localhost:8765/boxes");
    const boxes = await page
      .waitForFunction(() => [...document.querySelectorAll(".box")].map((b) => b.value).join("") === "640915", null, { timeout: 12000 })
      .then(() => true, () => false);
    check("auto-fill fills six one-character boxes", boxes);
    await page.screenshot({ path: path.join(SHOTS, "boxes.png") });
    await page.close();

    await fresh();
    only("site.eml");
    page = await open("http://localhost:8765/plain");
    check("auto-fill also fills a field simply named 'code'", await filledWith(page, "640915"));
    await page.close();

    await fresh();
    only("site.eml");
    page = await open("http://localhost:8765/unnamed");
    check("fills an unnamed field when the page asks for a code", await filledWith(page, "640915"));
    await page.close();

    await fresh();
    only("site.eml");
    page = await open("http://localhost:8765/shadow");
    const inShadow = await page
      .waitForFunction(() => document.querySelector("code-box").shadowRoot.querySelector("#inner").value === "640915", null, { timeout: 12000 })
      .then(() => true, () => false);
    check("fills a field inside a page component", inShadow);
    await page.close();

    await fresh();
    only("site.eml");
    page = await open("http://localhost:8765/nothing");
    await sleep(4000);
    check("an ordinary page with a text box is left alone", (await page.inputValue("#one")) === "");
    await page.close();

    await fresh();
    only("site.eml");
    page = await open("http://localhost:8765/words");
    await sleep(4000);
    await page.screenshot({ path: path.join(SHOTS, "words-only.png") });
    const status = await options.evaluate(async () => {
      const [tab] = await chrome.tabs.query({ url: "http://localhost:8765/words" });
      return chrome.tabs.sendMessage(tab.id, { type: "mailcode-status" });
    });
    check("a page with no field but the right wording is recognised", status.asks === true && status.field === false, JSON.stringify(status));
    await page.close();

    await fresh();
    only("site.eml");
    await sleep(3000);
    page = await open("http://localhost:8765/row");
    const spread = await page
      .waitForFunction(() => [...document.querySelectorAll(".r")].map((b) => b.value).join("|") === "6|4|0|9|1|5", null, { timeout: 12000 })
      .then(() => true, () => false);
    check("a row of boxes with no length limit gets one character each", spread, await page.evaluate(() => [...document.querySelectorAll(".r")].map((b) => b.value).join("|")));
    await page.close();

    for (const [route, what] of [["/x-es-postal", "a Spanish postcode box"], ["/x-zh-sms", "a Chinese text-message code box"], ["/x-ja-coupon", "a Japanese coupon box"], ["/readme", "a long page that only talks about codes"], ["/lookup", "a search box on a page that asks for a code"], ["/card", "a card's security code (CVV) in a password manager"], ["/checkout", "a card's security code at a checkout"], ["/authenticator", "an authenticator app's code box"], ["/x-app-around", "an authenticator app's box inside a component"], ["/x-app-inside", "an authenticator app's box in a component inside another"], ["/sms", "a code box for a text message"], ["/meet", "a meeting-code box (like Google Meet)"], ["/redeem", "a plain code box on a page that sent nothing"], ["/x-zoom", "a Zoom join box (meeting ID and passcode)"], ["/x-coupon", "a coupon box at checkout"], ["/x-giftcard", "a gift card redeem page"], ["/x-productkey", "a product key box"], ["/x-tv", "a TV sign-in code box"], ["/x-device", "a device-login code box"], ["/x-classroom", "a class code box"], ["/x-pin", "a bank PIN box"], ["/x-token", "an API token box in settings"], ["/x-steam", "a code from a phone app"], ["/x-whatsapp", "a code sent by WhatsApp"], ["/x-push", "a box on a page that only shows a push prompt"], ["/x-invite", "an invite code at sign-up"], ["/x-tracking", "a parcel tracking box"], ["/x-wifi", "a plain code box with no word about sending"], ["/x-backup", "a backup-code box"]]) {
      await fresh();
      only("site.eml");
      page = await open("http://localhost:8765" + route);
      await sleep(3500);
      const seen = await options.evaluate(async (address) => {
        const [found] = await chrome.tabs.query({ url: address });
        return chrome.tabs.sendMessage(found.id, { type: "mailcode-status" });
      }, "http://localhost:8765" + route);
      check(`${what} is left alone`, seen.field === false && (await page.inputValue("#one")) === "", JSON.stringify(seen));
      await page.evaluate(() => sessionStorage.clear()); // the pages share a tab
      await page.close();
    }

    for (const [route, what] of [["/y-booking", "Booking-style: code sent to an address"], ["/y-microsoft", "Microsoft-style: code emailed to a masked address"], ["/y-plaincode", "a box just called Code after an email was sent"], ["/y-unnamed", "an unnamed box right under 'we sent you a code'"], ["/y-german", "a German page: Code an Ihre E-Mail gesendet"], ["/y-both", "a page offering email or an app, email first"], ["/y-components", "an emailed code's box in a component"], ["/y-es", "a page in Spanish"], ["/y-fr", "a page in French"], ["/y-tr", "a page in Turkish"], ["/y-ru", "a page in Russian"], ["/y-ar", "a page in Arabic"], ["/y-ja", "a page in Japanese"], ["/y-zh", "a page in Chinese"], ["/y-ko", "a page in Korean"]]) {
      page = await open("http://localhost:8765" + route);
      await sleep(2500);
      const seen = await options.evaluate(async (address) => {
        const [found] = await chrome.tabs.query({ url: address });
        return chrome.tabs.sendMessage(found.id, { type: "mailcode-status" });
      }, "http://localhost:8765" + route);
      check(`${what} is recognised`, seen.field === true, JSON.stringify(seen));
      await page.evaluate(() => sessionStorage.clear()); // the pages share a tab
      await page.close();
    }

    // The email arrives a while after the page is opened
    await fresh();
    only();
    await sleep(3000);
    page = await open("http://localhost:8765/");
    await sleep(7000);
    check("still empty while no email has arrived", (await page.inputValue("#one")) === "");
    only("site.eml");
    check("fills once the email arrives later", await filledWith(page, "640915", 20000));
    await page.screenshot({ path: path.join(SHOTS, "auto-filled.png") });
    await page.close();

    await fresh();
    only("site.eml");
    page = await open("http://localhost:8765/promo");
    await shortcut("http://localhost:8765/promo");
    await sleep(3000);
    check("a promo-code field is never filled", (await page.inputValue("#one")) === "");
    await page.close();

    // --- Two addresses on one site: the page says which one it emailed
    await fresh();
    only("to-second.eml");
    await sleep(1500);
    only("to-second.eml", "site.eml"); // site.eml (to me@example.test) is now the newer of the two
    fs.utimesSync(path.join(MAIL, "to-second.eml"), new Date(Date.now() - 20000), new Date(Date.now() - 20000));
    await sleep(3000);
    page = await open("http://localhost:8765/to");
    check("a page that names an address gets that address's code, not the newest one", await filledWith(page, "757575"), await page.inputValue("#one"));
    await page.close();
    await fresh();
    page = await open("http://localhost:8765/");
    check("a page that names no address still gets the newest code", await filledWith(page, "640915"), await page.inputValue("#one"));
    await page.close();

    // --- A code box inside a frame from another address
    await fresh();
    only("site.eml");
    await sleep(3000);
    page = await open("http://127.0.0.1:8765/outer");
    let inFrame = "";
    for (let i = 0; i < 50 && inFrame !== "640915"; i++) {
      await sleep(300);
      const frame = page.frames().find((f) => f.url().startsWith("http://localhost:8765"));
      inFrame = frame ? await frame.inputValue("#one").catch(() => "") : "";
    }
    check("a code box inside a frame is filled, judged by the frame's own site", inFrame === "640915", inFrame);
    await page.screenshot({ path: path.join(SHOTS, "frame.png") });
    await page.close();

    // --- Press the button for me
    await fresh();
    only("site.eml");
    await sleep(3000);
    page = await open("http://localhost:8765/submit");
    check("the code is filled in", await filledWith(page, "640915"));
    await sleep(1500);
    check("without the setting, the page's button is left alone", (await page.evaluate(() => window.sent || 0)) === 0);
    await page.close();
    await set({ autoSubmit: true });
    await fresh();
    only("site.eml");
    await sleep(3000);
    page = await open("http://localhost:8765/submit");
    await filledWith(page, "640915");
    for (let i = 0; i < 20 && !(await page.evaluate(() => window.sent)); i++) await sleep(200);
    check("with the setting, Verify is pressed once and Resend is not", (await page.evaluate(() => window.sent)) === 1 && !(await page.evaluate(() => window.resent)));
    await page.close();
    for (const [route, presses, what] of [["/submit-es", 1, "a Spanish Continue button is pressed, Resend is not"], ["/submit-pay", 0, "a payment is filled in but never confirmed"]]) {
      await fresh();
      only("site.eml");
      await sleep(3000);
      page = await open("http://localhost:8765" + route);
      const filled = await filledWith(page, "640915");
      await sleep(2000);
      const [sent, resent] = await page.evaluate(() => [window.sent || 0, Boolean(window.resent)]);
      check(`with the setting, ${what}`, filled && sent === presses && !resent, `pressed ${sent}`);
      await page.close();
    }
    await set({ autoSubmit: false });

    // --- A site with its own rule
    const pageStatus = (address) =>
      options.evaluate(async (a) => {
        const [found] = await chrome.tabs.query({ url: a });
        return chrome.tabs.sendMessage(found.id, { type: "mailcode-status" });
      }, address);
    await set({ siteRules: { localhost: "never" } });
    await fresh();
    only("site.eml");
    await sleep(3000);
    page = await open("http://localhost:8765/");
    await sleep(4000);
    check("a site set to Never is not filled in and nothing waits there", (await page.inputValue("#one")) === "" && (await pageStatus("http://localhost:8765/")).watching === false);
    await page.screenshot({ path: path.join(SHOTS, "rule-never.png") });
    await page.close();

    await set({ siteRules: { localhost: "ask" } });
    page = await open("http://localhost:8765/");
    await sleep(4000);
    check("a site set to Always ask is not filled in by itself", (await page.inputValue("#one")) === "");
    await shortcut("http://localhost:8765/");
    check("but it is filled in when asked", await filledWith(page, "640915"));
    await page.close();
    await options.bringToFront();
    await tab("settings");
    await sleep(400);
    const ruleList = (await options.innerText("#siteRules")).split("\n").join(" | ");
    check("settings lists the site's rule", ruleList.includes("localhost") && ruleList.includes("Always asks"), ruleList);
    await options.click("#siteRules button");
    await sleep(400);
    check("and can put it back to automatic", !(await options.isVisible("#siteRulesGroup")) && Object.keys((await worker.evaluate(() => chrome.storage.local.get("siteRules"))).siteRules).length === 0);

    // --- Pause for an hour
    const service = (route, method = "GET") =>
      fetch("http://127.0.0.1:8399" + route, { method, headers: { Authorization: "Bearer demo-token" } }).then((r) => r.json());
    const paused = await service("/v1/pause?minutes=60", "POST");
    check("pausing answers with the time it ends", paused.paused_until > Date.now() / 1000 + 3500);
    await fresh();
    only("site.eml");
    await sleep(3000);
    page = await open("http://localhost:8765/");
    await sleep(4000);
    check("nothing is filled in while Sec-Mail is paused", (await page.inputValue("#one")) === "");
    await page.close();
    await options.bringToFront();
    await options.reload();
    await tab("settings");
    for (let i = 0; i < 30 && (await options.textContent("#connectionState")) !== "Sec-Mail is paused"; i++) await sleep(300);
    check("settings say it is paused and offer Resume", (await options.innerText("#connectionState")) === "Sec-Mail is paused" && (await options.innerText("#power")) === "Resume", (await options.innerText("#statusCard")).split("\n").join(" | "));
    await options.screenshot({ path: path.join(SHOTS, "options-paused.png") });
    await options.click("#power");
    for (let i = 0; i < 30 && (await options.textContent("#connectionState")) !== "Sec-Mail is running"; i++) await sleep(300);
    check("Resume starts it again", (await options.textContent("#connectionState")) === "Sec-Mail is running" && (await service("/v1/ping")).paused_until === 0);

    // --- A site that does not match the sender
    await fresh();
    only("site.eml");
    page = await open("http://127.0.0.1:8765/");
    await sleep(3000);
    check("auto-fill ignores a sender that is not the site", (await page.inputValue("#one")) === "");
    check("the page's own content never holds the code", !(await page.content()).includes("640915"));
    await page.screenshot({ path: path.join(SHOTS, "unmatched-auto.png") });
    await fresh();
    only("site.eml");
    await page.reload();
    await shortcut("http://127.0.0.1:8765/");
    await sleep(3000);
    check("shortcut does not fill it either", (await page.inputValue("#one")) === "");
    await page.screenshot({ path: path.join(SHOTS, "unmatched.png") });

    // Trusting that sender for this site
    await set({ trustedSenders: { "127.0.0.1": ["localhost"] } });
    await fresh();
    only("site.eml");
    await page.reload();
    check("a trusted sender is filled in", await filledWith(page, "640915"));
    await options.bringToFront();
    await tab("settings");
    await options.waitForSelector("#trusted button");
    const trustedText = (await options.innerText("#trusted")).split("\n").join(" | ");
    check("settings lists the trusted sender", trustedText.includes("localhost") && trustedText.includes("127.0.0.1"), trustedText);
    await options.screenshot({ path: path.join(SHOTS, "options-trusted.png"), fullPage: true });
    await options.click("#trusted button");
    await sleep(800);
    check("and can remove it", !(await options.isVisible("#trustedGroup")));

    // --- Popup "Fill in" goes through the background worker
    const viaPopup = await options.evaluate(async () => {
      const [tab] = await chrome.tabs.query({ url: "http://127.0.0.1:8765/*" });
      return chrome.runtime.sendMessage({ type: "mailcode-fill-tab", tabId: tab.id, code: "135790", text: "From test" });
    });
    check("popup 'Fill in' fills the tab", viaPopup?.filled === true && (await page.inputValue("#one")) === "135790");
    await page.close();

    // --- Sign-in link
    await fresh();
    only("link.eml");
    await sleep(3000);
    page = await open("http://localhost:8765/");
    const tabsBefore = context.pages().length;
    await sleep(2500);
    check("a sign-in link is never acted on automatically", context.pages().length === tabsBefore && (await page.inputValue("#one")) === "");
    await shortcut("http://localhost:8765/");
    await sleep(2500);
    await page.screenshot({ path: path.join(SHOTS, "link-notice.png") });
    await page.close();

    await fresh();
    await popup0Shot();
    const popup = await open(`chrome-extension://${id}/popup.html`);
    await popup.waitForSelector("#result:not([hidden])", { timeout: 15000 });
    check("popup shows the sign-in link", (await popup.isVisible("#open")) && (await popup.innerText("#linkhost")) === "localhost.test", await popup.innerText("#linkhost"));
    check("popup offers to copy the link", await popup.isVisible("#copyLink"));
    await popup.screenshot({ path: path.join(SHOTS, "popup-link.png") });

    // --- A link for setting a password
    await fresh();
    only("password.eml");
    await sleep(3000);
    await popup.reload();
    await popup.waitForSelector("#result:not([hidden])", { timeout: 15000 }).catch(() => {});
    check("popup shows a password link", (await popup.innerText("#linkTitle")) === "Password link" && (await popup.innerText("#open")) === "Set password" && (await popup.isVisible("#copyLink")), await popup.innerText("#linkbox"));
    await popup.screenshot({ path: path.join(SHOTS, "popup-password.png") });

    // --- The same link on the page, by itself
    const offered = () => worker.evaluate(async () => (await chrome.storage.session.get({ carded: [] })).carded.length > 0);
    const offeredSoon = async () => {
      for (let i = 0; i < 24; i++) {
        if (await offered()) return true;
        await sleep(500);
      }
      return false;
    };
    const { autoFill: autoBefore } = await worker.evaluate(() => chrome.storage.local.get("autoFill"));
    await set({ autoFill: true });
    // The look at the mailboxes that comes around every half minute, now.
    const lookNow = () => worker.evaluate(() => chrome.alarms.onAlarm.dispatch({ name: "mailcode-links" }));
    const dotted = () => worker.evaluate(async () => (await chrome.storage.session.get({ dotted: false })).dotted);
    for (const [what, press] of [
      ["after 'Change password' the link is offered on the page", "#change"],
      ["after 'Forgot password?' it is offered on the next page", "#forgot"],
      ["without a click on it the link is offered too", "#other"],
    ]) {
      only();
      await sleep(3000);
      await fresh();
      page = await open("http://localhost:8765/account");
      const count = context.pages().length;
      await sleep(1000);
      await page.click(press);
      await sleep(1500);
      only("password.eml");
      if (press === "#other") await sleep(500).then(lookNow);
      check(what, (await offeredSoon()) && context.pages().length === count && !(await dotted()));
      await sleep(700);
      await page.screenshot({ path: path.join(SHOTS, `password-${press.slice(1)}.png`) });
      await page.evaluate(() => sessionStorage.clear());
      await page.close();
    }
    // With another site in front there is no card, only a dot on the icon.
    await popup.goto("about:blank"); // a popup that stays open would take the link first
    only();
    await sleep(3000);
    await fresh();
    page = await open("http://127.0.0.1:8765/account");
    await sleep(1000);
    only("verify.eml");
    await sleep(500);
    await lookNow();
    for (let i = 0; i < 24 && !(await dotted()); i++) await sleep(500);
    check("on another site a new link only puts a dot on the icon", (await dotted()) && !(await offered()));
    await page.screenshot({ path: path.join(SHOTS, "link-elsewhere.png") });
    await page.goto("http://localhost:8765/account");
    await lookNow();
    await sleep(3000);
    check("and gets no card afterwards", !(await offered()));
    await page.close();
    await popup.goto(`chrome-extension://${id}/popup.html`);
    for (let i = 0; i < 10 && (await dotted()); i++) await sleep(300);
    check("opening the popup takes the dot away", !(await dotted()));
    await set({ autoFill: autoBefore });
    // Behind another tab the browser holds back what slides open; a real popup is always in front.
    await popup.bringToFront();

    // --- Popup with codes
    await fresh();
    only("site.eml", "old-other.eml", "verify.eml");
    await sleep(3000);
    await popup.reload();
    await popup.waitForSelector("#result:not([hidden])", { timeout: 15000 });
    await popup.waitForSelector("#recent:not([hidden])", { timeout: 8000 }).catch(() => {});
    check("popup lists the earlier email, a code or a link", /\d{6}|Verify/.test(await popup.innerText("#recentList").catch(() => "")), (await popup.innerText("#recentList").catch(() => "")).split("\n").join(" "));
    if (/Verify/.test(await popup.innerText("#recentList"))) check("popup: an earlier verify link can be opened or copied", /Copy link/.test(await popup.innerText("#recentList")) && /Verify/.test(await popup.innerText("#recentList")));
    check("popup: no status line while everything works", !(await popup.isVisible("#service")));
    check("popup shows a code", /^\d{6}$/.test(await popup.textContent("#code")), `${await popup.textContent("#code")} | ${await popup.innerText("#fromName")} | ${await popup.innerText("#note")}`);
    await popup.screenshot({ path: path.join(SHOTS, "popup-code.png") });
    const first = await popup.textContent("#code");
    check("popup: only one earlier email is listed", (await popup.locator("#recentList li").count()) === 1);
    await sleep(1500);
    check("popup: the code stays while a newer one is looked for", (await popup.isVisible("#code")) && (await popup.textContent("#code")) === first);
    const newer = path.join(MAIL, "newer.eml");
    fs.writeFileSync(newer, fs.readFileSync(path.join(MAIL, "site.eml"), "utf8").replace("640 915", "750 826").replace(/^Message-ID:.*$/im, "Message-ID: <newer@test>"));
    for (let i = 0; i < 60 && (await popup.textContent("#code")) === first; i++) await sleep(500);
    check("popup: a new code takes its place", (await popup.textContent("#code")) === "750826", await popup.textContent("#code"));
    for (let i = 0; i < 20 && !(await popup.innerText("#recentList")).includes(first); i++) await sleep(300);
    check("popup: and the old one moves to Earlier", (await popup.innerText("#recentList")).includes(first));
    fs.unlinkSync(newer);
    await sleep(1500);

    // --- Paused from the icon near the clock
    await fetch("http://127.0.0.1:8399/v1/pause?minutes=60", { method: "POST", headers: { Authorization: "Bearer demo-token" } });
    await popup.reload();
    await popup.waitForSelector("#resume:not([hidden])", { timeout: 10000 });
    check("popup: while paused it says until when and offers Resume", (await popup.innerText("#problem")).includes("Sec-Mail is paused") && /\d\d:\d\d/.test(await popup.innerText("#problemText")), (await popup.innerText("#problem")).split("\n").join(" | "));
    await popup.screenshot({ path: path.join(SHOTS, "popup-paused.png") });
    await popup.click("#resume");
    await popup.waitForSelector("#result:not([hidden])", { timeout: 15000 }).catch(() => {});
    check("popup: Resume brings the code back", await popup.isVisible("#result"));

    // --- No code found: the emails themselves are shown
    await fresh();
    only("nocode.eml");
    await sleep(3000);
    await popup.reload();
    await popup.waitForSelector("#emails:not([hidden])", { timeout: 45000 }).catch(() => {});
    const unread = await popup.innerText("#emailList");
    check("popup: with no code, the recent emails are listed", unread.includes("Quiet Sender") && unread.includes("Welcome back"), unread.split("\n").join(" | "));
    await popup.screenshot({ path: path.join(SHOTS, "popup-emails.png") });
    await popup.click("#emailList summary");
    await sleep(700); // it slides open
    check("popup: a click shows the email's text, as plain text", (await popup.innerText("#emailList details p")).includes("purple-window. <img src=x>") && (await popup.locator("#emailList img").count()) === 0);
    await popup.screenshot({ path: path.join(SHOTS, "popup-email-open.png") });
    only("site.eml", "nocode.eml");
    await sleep(3000);
    await popup.click("#again");
    await popup.waitForSelector("#result:not([hidden])", { timeout: 15000 }).catch(() => {});
    check("popup: the emails are hidden again when a code is found", (await popup.isVisible("#code")) && !(await popup.isVisible("#emails")));

    // --- Service not reachable
    await set({ address: "http://127.0.0.1:8398" });
    await popup.reload();
    await popup.waitForSelector("#problem:not([hidden])", { timeout: 15000 });
    check("popup explains when the service is not running", (await popup.innerText("#problem")).includes("not running"));
    await popup.screenshot({ path: path.join(SHOTS, "popup-problem.png") });

    // --- The welcome page
    await set({ address: "http://127.0.0.1:8399", autoFill: true });
    const welcome = await open(`chrome-extension://${id}/welcome.html`);
    await welcome.setViewportSize({ width: 900, height: 760 });
    for (let i = 0; i < 30 && !(await welcome.isVisible("#openSettings")); i++) await sleep(300);
    check("welcome: with a mailbox connected it says Sec-Mail is ready", (await welcome.innerText("#title")).replace(/\s+/g, " ") === "Sec-Mail is ready" && !(await welcome.isVisible("#guide")), await welcome.innerText(".welcome-words"));
    await welcome.screenshot({ path: path.join(SHOTS, "welcome.png") });
    await welcome.evaluate(() => {
      const real = window.fetch;
      window.fetch = async (url, options) => {
        const answer = await real(url, options);
        if (!String(url).includes("/status")) return answer;
        return new Response(JSON.stringify({ ...(await answer.json()), accounts: {} }), { status: 200 });
      };
    });
    for (let i = 0; i < 30 && !(await welcome.isVisible("#guide")); i++) await sleep(300);
    check("welcome: without one it asks for a mailbox", (await welcome.getAttribute("#stepService", "data-state")) === "done" && (await welcome.getAttribute("#stepMailbox", "data-state")) === "waiting" && (await welcome.isEnabled("#mailboxAction")), (await welcome.innerText(".guide")).split("\n").join(" | "));
    await welcome.close();


    // --- Removing a mailbox takes two clicks (this is last: it empties the demo setup)
    await set({ address: "http://127.0.0.1:8399" });
    await options.bringToFront();
    await options.reload();
    await tab("mailboxes");
    await options.waitForSelector("#mailboxes .avatar");
    const removeButton = '#mailboxes button[aria-label^="Remove"]';
    await options.click(removeButton);
    check("settings: the first click on Remove only asks", (await options.innerText(removeButton)) === "Remove?" && (await options.locator("#mailboxes .avatar").count()) === 1);
    await options.click(removeButton);
    await options.waitForSelector("#mailboxes .empty", { timeout: 10000 }).catch(() => {});
    check("settings: the second click removes the mailbox", (await options.innerText("#mailboxes")).includes("No mailbox yet"), (await options.innerText("#mailboxes")).split("\n").join(" | "));
    await sleep(500);
    await options.screenshot({ path: path.join(SHOTS, "options-empty.png") });
  } catch (error) {
    check("run finished", false, error.message.split("\n")[0]);
  } finally {
    await context.close();
    site.close();
    fs.rmSync(profile, { recursive: true, force: true });
  }
  console.log(results.every(Boolean) ? "\nALL PASSED" : "\nSOME FAILED");
  process.exit(results.every(Boolean) ? 0 : 1);
})();
