// Runs in every page (top frame only). It spots code fields, waits for the
// emailed code, shows it in a small card at the top right, and fills it in
// when the background worker says the sender is trusted for this site. It
// never talks to the mail service itself.

(() => {
  // Some sites put their sign-in box in a frame loaded from another address.
  // Sec-Mail works inside such a frame too, but not in the tiny frames pages
  // use for adverts and tracking.
  const inFrame = window.top !== window;
  if (inFrame && (window.innerWidth < 200 || window.innerHeight < 60)) return;
  // When the extension is reloaded, the copy of this script already in the
  // page loses its connection, and a new copy is put in. Each copy carries its
  // own mark; a copy that no longer holds the mark, or has lost its
  // connection, removes itself.
  const mark = Symbol("mailcode");
  window.__mailcodeMark = mark;
  for (const old of document.querySelectorAll("mailcode-ui")) old.remove();
  const stoppers = [];
  let stopped = false;
  const alive = () => {
    if (stopped) return false;
    if (window.__mailcodeMark === mark && chrome.runtime?.id) return true;
    stopped = true;
    for (const stop of stoppers) stop();
    return false;
  };

  const WATCH_MS = 3 * 60 * 1000; // how long a page keeps waiting for the email
  const SHOW_SECONDS = 30; // how long a code stays on screen
  const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

  // ---- Finding the code field ------------------------------------------------

  // Names that clearly mean "one-time code".
  const STRONG =
    /otp|one.?time|verif|2fa|mfa|two.?factor|passcode|security.?code|auth\w{0,12}.?code|login.?code|sign.?in.?code|confirmation.?code|einmal|bestätigungs|c[oó]digo de (acces|seguri|seguran|confirma)|code de (s[ée]curit|connexion|confirmation)|codice (di (sicurezza|conferma|accesso)|monouso)|doğrulama|onay kodu|weryfikac|код (подтверждения|проверки|безопасности)|проверочный|(رمز|كود) (التحقق|التأكيد|الأمان)|認証|確認コード|確認番号|(验证|驗證|校验|动态|動態)(码|碼)|인증 ?(코드|번호)/i;
  // Names that might mean it.
  const WEAK = /code|\bpin\b|token|c[oó]digo|codice|\bkodu?\b|код|رمز|コード|(确认|確認)(码|碼)|코드/i;
  const UNWANTED =
    /zip|postal|post.?code|promo|coupon|discount|voucher|gift|country|invite|referral|search|captcha|area|plz|gutschein|rabatt|cvc|cvv|csc|card|cc.?(num|exp|sec)|password|passwort|kennwort|meeting|meet|join|room|link|url|invit|course|license|licence|product.?key|serial|activation.?key|redeem|tracking|order|booking.?(ref|code)|confirmation.?number|flight|seat|fiscal|descuento|desconto|sconto|r[ée]duction|indirim|rabat|скидк|промо|индекс|خصم|بريدي|المرور|دعوة|优惠|優惠|折扣|邀请|邀請|密码|密碼|クーポン|招待|パスワード|쿠폰|초대|할인|비밀번호|contraseña|senha|mot de passe|пароль|şifre|hasło|wachtwoord/i;

  const visible = (el) => {
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && getComputedStyle(el).visibility !== "hidden";
  };
  const usable = (el) =>
    el instanceof HTMLInputElement &&
    ["text", "tel", "number", "password", ""].includes(el.type) &&
    !el.disabled &&
    !el.readOnly &&
    // Card details and real passwords are never code fields, whatever they are called.
    !/^cc-|current-password|new-password/.test(el.autocomplete || "") &&
    visible(el);
  const labelOf = (el) =>
    [el.name, el.id, el.placeholder, el.getAttribute("aria-label"), el.labels?.[0]?.textContent]
      .filter(Boolean)
      .join(" ");

  // Every input on the page, including those inside components that keep
  // their insides in an open shadow root.
  let shadowHosts = [];
  let shadowHostsAt = 0;
  function findShadowHosts(scope, found = []) {
    for (const el of scope.querySelectorAll("*")) {
      if (el.shadowRoot && el.localName !== "mailcode-ui") {
        found.push(el);
        findShadowHosts(el.shadowRoot, found);
      }
    }
    return found;
  }
  function allInputs() {
    // Walking every element is the costly part, so the list of components is
    // only refreshed every two seconds.
    if (Date.now() - shadowHostsAt > 2000) {
      shadowHosts = findShadowHosts(document);
      shadowHostsAt = Date.now();
    }
    const found = [...document.querySelectorAll("input")];
    for (const host of shadowHosts) {
      if (host.isConnected) found.push(...host.shadowRoot.querySelectorAll("input"));
    }
    return found;
  }

  // What a page says when it has just emailed a code.
  // Further down in English and German; first the same in Spanish, French, Portuguese, Italian, Dutch, Turkish, Polish,
  // Russian, Arabic, Japanese, Chinese and Korean. (\b only knows plain Latin
  // letters, so it is not used next to others.)
  const either = (...patterns) => new RegExp(patterns.map((p) => p.source).join("|"), "i");
  const CODE_WORDS =
    /c[oó]digo de (verifica|seguran|seguridad|acces|confirma|un solo uso|uso único)|code de (v[ée]rification|s[ée]curit[ée]|confirmation|connexion)|code [àa] usage unique|codice (di (verifica|sicurezza|conferma|accesso)|monouso)|(verificatie|beveiligings|bevestigings|inlog)code|(doğrulama|onay|güvenlik|giriş) kodu|kod (weryfikacyjny|potwierdzający|bezpieczeństwa|logowania)|код (подтверждения|проверки|безопасности|для входа)|проверочный код|одноразовый код|(رمز|كود) (التحقق|التأكيد|الأمان|الدخول)|(認証|確認|検証|セキュリティ|ログイン|ワンタイム) ?(コード|番号)|(验证|驗證|校验|确认|確認|动态|動態|安全)(码|碼)|(인증|확인|보안) ?(코드|번호)/i;
  const SENT_WORDS =
    /(enviamos|enviado|enviada|mandamos) .{0,60}(c[oó]digo|correo|e-?mail|enlace|link)|c[oó]digo .{0,40}(enviado|enviamos)|(revisa|consulta|verifique|verifica|confira) (tu|su|seu|o seu|a sua) (correo|bandeja|e-?mail|caixa)|envoy[ée] .{0,60}(code|e-?mail|courriel|lien)|code .{0,40}envoy[ée]|(consultez|v[ée]rifiez) votre (bo[îi]te|messagerie|e-?mail|courriel)|(inviato|mandato) .{0,60}(codice|e-?mail|link)|codice .{0,40}inviato|controlla la tua (casella|e-?mail|posta)|(code|e-?mail|link) .{0,60}(gestuurd|verzonden|gemaild)|controleer je (e-?mail|inbox)|(kod|e-?posta|bağlantı).{0,60}(gönderdik|gönderildi)|e-?postanızı kontrol|(wysłaliśmy|wysłano) .{0,60}(kod|e-?mail|wiadomość|link)|kod .{0,40}wysłany|sprawdź (swoją )?(skrzynkę|pocztę)|(отправили|отправлен|выслали) .{0,60}(код|письмо|почт)|код .{0,40}(отправлен|выслан)|проверьте .{0,15}почт|(أرسلنا|تم إرسال) .{0,60}(رمز|كود|رسالة|رابط)|تحقق من بريدك|(コード|番号|メール|リンク).{0,40}(送信しました|送信いたしました|お送りしました|送りました)|(已|已经|已經|刚刚)(向|将|將)?.{0,40}(发送|發送|寄出|发至|發至).{0,40}(码|碼|邮|郵|信)|(码|碼|邮件|郵件).{0,20}(已发送|已發送|已寄)|(查看|检查|檢查|查收).{0,10}(邮|郵)|(코드|번호|이메일|메일|링크).{0,40}(보냈습니다|보내드렸|전송했|전송되었|발송했|발송되었)|(이메일|메일|메일함)을? 확인/i;
  const WORDING_LATIN =
    /(verification|security|confirmation|authentication|login|log-in|sign-?in|one-?time|\d-?digit|unique)\s+(code|pin)|enter (the|your|this)?\s*code|code (we|was|has been) (sent|emailed)|(sent|emailed) (you )?(a|an|the|your)\s+(\w+\s)?code|check your (e-?mail|inbox)|verify (your|it.s)|(verification|confirmation|activation|magic|sign-?in|login) link|click (on )?the link|confirm your e-?mail|sent (you )?an e-?mail|bestätigungslink|bestätigungscode|sicherheitscode|code eingeben|code gesendet|einmalcode/i;
  const WORDING = either(WORDING_LATIN, CODE_WORDS, SENT_WORDS);
  // Stricter: the page says a code or link was actually sent or emailed to you.
  // "Enter your code" alone is not this: gift-card, redeem and meeting pages say that too.
  const SENT_LATIN =
    /(we('ve| have)?|we just|just) (sent|e-?mailed|mailed)|(sent|e-?mailed) (it )?(to|you)\b|code (we|was|has been|is being) (sent|e-?mailed)|check your (e-?mail|inbox|mail|spam)|(in|to) your (e-?mail|inbox|mailbox)|(sent|e-?mailed) (you )?(a|an|the|your) (\w+ )?(code|link|e-?mail|message)|e-?mail (with|containing) (a|an|the|your) (\w+ )?(code|link)|didn.t (get|receive) (the|an|a|your) (code|e-?mail)|(resend|send again|send another) (the |a |new )?(code|e-?mail)|bestätigungs(link|code)|code gesendet|e-?mail gesendet|posteingang|wir haben (dir|ihnen) .{0,40}(gesendet|geschickt)/i;
  const SENT = either(SENT_LATIN, SENT_WORDS);
  let sentChecked = 0;
  let sentFound = false;
  function pageSaysSent() {
    if (Date.now() - sentChecked < 1500) return sentFound;
    sentChecked = Date.now();
    const text = document.body?.innerText ?? "";
    sentFound = text.length <= SHORT_PAGE && SENT.test(`${document.title} ${text}`);
    return sentFound;
  }
  // An email address typed on this site in this tab in the last 15 minutes:
  // the step before a code page ("enter your email" -> "enter the code").
  function typedAddressLately() {
    try {
      return Date.now() - Number(sessionStorage.getItem("mailcode-address-at") || 0) < 15 * 60 * 1000;
    } catch {
      return false;
    }
  }
  let wordingChecked = 0;
  let wordingFound = false;
  // Does the page read like "we emailed you a code"? Looked at no more than
  // every 1.5 seconds, since reading a whole page's text is not free.
  // A sign-in step is a short page. A long one that happens to use the same
  // words (an article, a help page, a README about sign-in codes) is not.
  const SHORT_PAGE = 4000;
  function pageAsksForCode() {
    if (Date.now() - wordingChecked < 1500) return wordingFound;
    wordingChecked = Date.now();
    const text = document.body?.innerText ?? "";
    wordingFound = text.length <= SHORT_PAGE && WORDING.test(`${document.title} ${text}`);
    return wordingFound;
  }

  // Boxes that are for looking things up or writing, never for a code.
  const NOT_A_CODE_BOX = /search|find|go to|filter|query|comment|message|chat|address|url|city|company|e-?mail|user|name|phone|tel/i;
  const searchLike = (el) =>
    ["combobox", "searchbox"].includes(el.getAttribute("role")) ||
    el.hasAttribute("aria-autocomplete") ||
    el.hasAttribute("list") ||
    Boolean(el.closest('[role="search"], search')) ||
    NOT_A_CODE_BOX.test(`${labelOf(el)} ${el.autocomplete}`);

  // One step further out from a part of the page. A component keeps its insides in a
  // shadow root: from there it goes on to the component itself and what is around it.
  const outward = (node) => node.parentElement ?? (node instanceof ShadowRoot ? node.host : node.parentNode instanceof ShadowRoot ? node.parentNode : null);
  const wordsIn = (block) => (block instanceof ShadowRoot ? [...block.children].map((el) => el.innerText ?? "").join("\n") : block.innerText ?? "");

  // The words right next to a box, for labels that are not linked to it
  // (<span>Security code (CVV)</span><input>): the smallest block around it
  // that has a little text.
  function nearbyWords(el) {
    for (let block = outward(el), level = 0; block && level < 4; block = outward(block), level++) {
      const here = wordsIn(block).trim();
      if (here) return here.length > 200 ? "" : here;
    }
    return "";
  }
  // A card form (a shop's checkout, or a password manager's card item): its
  // "Security code" is the card's CVV, never an emailed code.
  const CARD_WORDS = /card.?number|cardholder|name on card|expir|exp\.? date|valid thru|kartennummer|karteninhaber|ablaufdatum|g[üu]ltig bis/i;
  function inCardForm(el) {
    if (/^cc-/.test(el.autocomplete || "")) return true;
    let block = el.form ?? el.parentElement;
    for (let level = 0; block && level < 8 && !el.form; level++) {
      if ((block.innerText ?? "").length > 3000) break;
      block = block.parentElement;
    }
    const scope = el.form ?? block ?? document.body;
    return CARD_WORDS.test((scope.innerText ?? "").slice(0, 5000)) ||
      Boolean(scope.querySelector?.('input[autocomplete^="cc-"]'));
  }
  // Codes that never come by email: an authenticator app, a text message, a
  // security key. Such a box is left alone, unless the same part of the page
  // also talks about email (a page that offers both).
  const NOT_EMAILED =
    /authenticator|auth(entication)? app|(code|number)s? (you see |shown )?(in|from|on) (the|your) (\w+ )?app|in the app|app (on your phone|generates)|totp|google authenticator|microsoft authenticator|authy|text message|sms|sent to your (phone|mobile|number)|ending in \d{2,4}|security key|passkey|backup code|recovery code|authentifizierungs-?app|authenticator-?app|per sms|(shown|displayed|showing|appears?) on (your |the )?(tv|screen|device|console|other device)|on your (tv|smart tv|console|television)|device code|pair(ing)? code|mobile app|phone app|push notification|whatsapp|telegram|call you|phone call|voice call|mensaje de texto|mensagem de texto|messaggio di testo|sms-?bericht|aplicaci[óo]n de autenticaci|aplicativo (de )?autenticador|application d.authentification|app di autenticazione|authenticatie-?app|doğrulama uygulama|aplikacj\w+ uwierzytelniając|приложени\S+.{0,20}аутентификат|رسالة نصية|تطبيق المصادقة|短信|簡訊|身份验证器|驗證器|ショートメッセージ|認証アプリ|문자 ?메시지|인증 ?앱/i;
  const EMAILED = /e-?mail|inbox|posteingang|@[\w-]+\.|correo|courriel|messagerie|posta|poczt|почт|بريد|メール|邮件|邮箱|郵件|信箱|이메일|메일/i;
  // Walk out from the box; the first block that says how the code arrives
  // decides. A dialog that says "the code you see in the app" wins over a page
  // heading further out that says "check your email", and the other way round.
  const appCode = (el) => {
    if (NOT_EMAILED.test(labelOf(el))) return !EMAILED.test(labelOf(el));
    for (let block = outward(el), level = 0; block && level < 16; block = outward(block), level++) {
      const here = wordsIn(block);
      if (here.length > 1500) break;
      const app = NOT_EMAILED.test(here);
      const mail = EMAILED.test(here);
      if (app || mail) return app && !mail;
    }
    // Nothing around the box says it: then a short page that is about an authenticator
    // app, and does not say that anything was sent, decides.
    const page = document.body?.innerText ?? "";
    return page.length <= SHORT_PAGE && /authenticator|authentication app/i.test(page) && !pageSaysSent();
  };
  const notACodeField = (el) => appCode(el) || UNWANTED.test(labelOf(el)) || /\b(cvc|cvv|csc|cid)\b|card/i.test(nearbyWords(el)) || inCardForm(el);

  // Is the text right around this box about an emailed code? Looks at the
  // smallest surrounding block that has some text, not at the whole page.
  function askedNearby(el) {
    let block = outward(el);
    let text = "";
    for (let level = 0; block && level < 6; level++, block = outward(block)) {
      const here = wordsIn(block);
      if (here.length > 1500) break;
      text = here;
    }
    return WORDING.test(text);
  }

  // Returns { field, boxes } or null. `boxes` is set for a row of one-character inputs.
  function findField() {
    const inputs = allInputs().filter(usable);

    // Sec-Mail only helps when there is reason to think a code was sent to
    // you: the page says so, or you just typed your email address on this site.
    // How much proof is needed depends on how sure the box's own name is.
    const typed = typedAddressLately();
    const sent = typed || pageSaysSent();
    const talksOfCode = sent || pageAsksForCode();
    if (!talksOfCode) return null;

    const marked = inputs.find((el) => el.autocomplete === "one-time-code");
    if (marked && marked.maxLength !== 1) return notACodeField(marked) ? null : { field: marked };

    const single = inputs.filter((el) => el.maxLength === 1);
    if (single.length >= 4 && single.length <= 8) {
      const scope = single[0].form ?? single[0].parentElement?.parentElement ?? document;
      const row = single.filter((el) => scope.contains(el));
      if (row.length >= 4) return appCode(row[0]) || inCardForm(row[0]) ? null : { field: row[0], boxes: row };
    }

    const named = (pattern, list) =>
      list.find((el) => {
        const label = labelOf(el);
        return pattern.test(label) && !notACodeField(el);
      });
    // A box that only says "code" (a meeting code, a gift code, a product key)
    // counts only when the page itself says a code was sent to you.
    const field =
      named(STRONG, inputs) ??
      (sent
        ? named(WEAK, inputs.filter((el) => el.type !== "password" && !searchLike(el)))
        : undefined);
    if (field) return { field };

    // Nothing names the field. On a short page that talks about an emailed
    // code, a plain box with that talk right around it is the field: the one
    // the cursor is in, or the only one there is.
    if (sent) {
      const plain = inputs.filter(
        (el) => el.type !== "password" && !searchLike(el) && !notACodeField(el) && askedNearby(el),
      );
      const focused = plain.find((el) => el === deepActive());
      if (focused) return { field: focused };
      if (plain.length === 1) return { field: plain[0] };
    }
    return null;
  }

  // ---- Which address the code was sent to ------------------------------------------
  // With several mailboxes, and above all with two tabs signing in to the same
  // site, the service needs to know whose code this page is waiting for. A
  // page usually says ("We sent a code to ada@example.com"); if it does not,
  // the address typed on the step before is remembered for this tab.

  const ADDRESS = /(?<![\w.%+*•·…-])[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g;
  const REMEMBERED = "mailcode-address";

  document.addEventListener(
    "change",
    (event) => {
      const el = event.target;
      if (!(el instanceof HTMLInputElement) || el.type === "password") return;
      const typed = el.value.trim();
      if (typed.match(ADDRESS)?.[0] !== typed) return;
      try {
        sessionStorage.setItem(REMEMBERED, typed.toLowerCase());
        sessionStorage.setItem(`${REMEMBERED}-at`, String(Date.now()));
      } catch {
        // Some pages do not allow storage; then only what the page shows is used.
      }
      // An address typed into a sign-in page: a code is probably on its way.
      // Have the mailboxes watched from now, so it is found the moment it lands.
      if (settings.token && settings.autoFill && !settings.siteRules?.[location.hostname]) {
        if (alive()) chrome.runtime.sendMessage({ type: "mailcode-warm" }).catch(() => {});
      }
    },
    true,
  );

  // "Change password", "Forgot password?": the site will email a link. From that click
  // on, for a few minutes and also on the next page, the wait below is on for it.
  const PASSWORD_WORD = "(password|passwort|kennwort|contraseña|senha|mot de passe|wachtwoord|şifre|hasło|пароль|パスワード|密码|密碼|비밀번호)";
  const ASKS_PASSWORD = new RegExp(
    `(change|reset|set|create|update|forgot|forgotten|recover|lost|new|send|vergessen|ändern|zurücksetzen|olvidaste|cambiar|restablecer|oubli|esqueceu|vergeten|unuttum|забыли|忘|변경|재설정).{0,25}${PASSWORD_WORD}|${PASSWORD_WORD}.{0,15}(reset|change|vergessen|ändern|zurücksetzen|oublié|vergeten|を忘れ|重置|찾기)|(send|e-?mail)( me)? (a |the )?reset|reset link`,
    "i",
  );
  const PASSWORD_AT = "mailcode-password-at";
  let passwordAt = 0;
  try {
    passwordAt = Number(sessionStorage.getItem(PASSWORD_AT)) || 0;
  } catch {
    // No storage on this page: then it only counts on this one.
  }
  function setPasswordAt(time) {
    passwordAt = time;
    try {
      sessionStorage.setItem(PASSWORD_AT, String(time));
    } catch {
      // As above.
    }
  }
  const passwordAsked = () => Date.now() - passwordAt < WATCH_MS;

  function passwordClick(event) {
    if (!alive() || inFrame || !event.isTrusted || !settings.token || !settings.autoFill) return;
    if (settings.siteRules?.[location.hostname]) return;
    const pressed = event.composedPath().find((el) => el instanceof Element && el.matches("button, a, [role=button], [role=menuitem], input[type=submit], input[type=button]"));
    const words = (pressed?.innerText || pressed?.value || pressed?.getAttribute("aria-label") || "").trim();
    if (!words || words.length > 60 || !ASKS_PASSWORD.test(words)) return;
    setPasswordAt(Date.now());
    chrome.runtime.sendMessage({ type: "mailcode-warm" }).catch(() => {});
    if (busy) return;
    // A wait that is already on does not know about the click yet: start it anew.
    round++;
    watching = false;
    mount();
    watch();
  }
  document.addEventListener("click", passwordClick, true);
  stoppers.push(() => document.removeEventListener("click", passwordClick, true));

  function addressOnPage() {
    const text = document.body?.innerText ?? "";
    if (text.length <= SHORT_PAGE) {
      // A masked address (a***@example.com) is skipped by the pattern, so it is never misread.
      const shown = [...new Set((text.match(ADDRESS) ?? []).map((address) => address.toLowerCase()))];
      if (shown.length === 1) return shown[0];
    }
    try {
      return sessionStorage.getItem(REMEMBERED) ?? "";
    } catch {
      return "";
    }
  }

  function deepActive() {
    let el = document.activeElement;
    while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
    return el;
  }

  const isEmpty = (target) => (target.boxes ?? [target.field]).every((el) => el.value === "");

  function setValue(el, value) {
    // Going through the page's own setter keeps React and similar libraries in step.
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }

  // ---- "Press the button for me" ---------------------------------------------------
  // After a code is filled in, click the page's own Verify / Continue button,
  // if the user switched that on and there is exactly one button it could be.

  const PRESS = /verify|continue|confirm|sign.?in|log.?in|submit|next|done|weiter|bestätigen|anmelden|absenden|verificar|continuar|confirmar|iniciar sesión|entrar|enviar|siguiente|avançar|vérifier|continuer|confirmer|valider|se connecter|suivant|verifica|continua|conferma|accedi|avanti|verifiëren|doorgaan|bevestigen|inloggen|volgende|doğrula|devam|onayla|giriş|zweryfikuj|kontynuuj|potwierdź|zaloguj|dalej|подтвердить|продолжить|войти|далее|تحقق|متابعة|تأكيد|دخول|التالي|認証|確認|続行|続ける|次へ|ログイン|验证|驗證|确认|继续|繼續|登录|登入|下一步|인증|확인|계속|로그인|다음/i;
  const DONT_PRESS = /resend|send again|send a new|new code|another|different|back|cancel|change|help|skip|erneut|zurück|abbrechen|reenviar|(volver a|de nuevo).{0,10}enviar|enviar (otro|de nuevo|novamente)|nuevo código|novo código|atrás|volver|voltar|cambiar|alterar|ayuda|ajuda|renvoyer|nouveau code|retour|annuler|changer|modifier|aide|rinvia|di nuovo|nuovo codice|indietro|annulla|cambia|modifica|opnieuw|nieuwe code|terug|annuleren|wijzig|tekrar|yeni kod|geri|iptal|değiştir|ponownie|nowy kod|wstecz|anuluj|zmień|повтор|ещё раз|еще раз|новый код|назад|отмен|измен|إعادة|رمز جديد|رجوع|إلغاء|تغيير|再送|再発行|もう一度|戻る|キャンセル|変更|重新|重发|重發|再次|返回|取消|更改|재전송|재발송|다시|뒤로|취소|변경/i;
  let lastFilled = null; // the field the last code went into

  // Never on a page that moves money: a bank, a payment company, or a step
  // that says it pays or transfers something. The code is still filled in;
  // confirming is left to the person.
  const MONEY_SITE =
    /bank|banco|banque|(^|[.-])(paypal|stripe|adyen|klarna|wise|revolut|payoneer|skrill|neteller|venmo|cash|squareup|worldpay|checkout|payu|razorpay|paytm|alipay|mollie|coinbase|binance|kraken|bybit|okx|crypto|blockchain|chase|citi|wellsfargo|capitalone|americanexpress|amex|hsbc|barclays|lloyds|natwest|santander|monzo|n26|bbva|ing|acs|3ds|3dsecure|pay|payments?|wallet)([.-]|$)/i;
  const MONEY_WORDS =
    /\b(confirm|approve|authori[sz]e|complete|verify|make|finish) (your |the |this |a )?(\w+ )?(payment|purchase|transfer|transaction|withdrawal|payout|order)\b|\bpay (now|[$€£]|\d)|\b(iban|beneficiary|payee|3-?d secure)\b|\b(transfer|payment|withdrawal|transaction) (amount|to|of)\b|amount (to pay|due)|place (your )?order|überweisung|zahlung|bezahlen|transferencia|confirmar (el |o )?(pago|pagamento|compra)|virement|paiement|bonifico|pagamento|betaling|ödeme|havale|płatność|przelew|оплат|платеж|платёж|перевод средств|الدفع|تحويل|支払|振込|決済|支付|付款|转账|轉帳|결제|송금/i;
  function movesMoney(field, button) {
    const hosts = [location.hostname, ...(location.ancestorOrigins ?? [])].map((h) => h.replace(/^\w+:\/\//, "").replace(/:\d+$/, ""));
    if (hosts.some((host) => MONEY_SITE.test(host))) return true;
    if (MONEY_WORDS.test(`${document.title} ${button.innerText ?? ""} ${button.value ?? ""}`)) return true;
    let text = "";
    for (let block = field.parentElement; block; block = block.parentElement) {
      const here = block.innerText ?? "";
      if (here.length > 1500) break;
      text = here;
    }
    return MONEY_WORDS.test(text);
  }

  function pressButton(field) {
    let scope = field.form;
    for (let el = field.parentElement, level = 0; !scope && el && level < 6; el = el.parentElement, level++) {
      if (el.querySelector('button, input[type="submit"], [role="button"]')) scope = el;
    }
    if (!scope) return false;
    const label = (button) =>
      `${button.innerText ?? ""} ${button.value ?? ""} ${button.getAttribute("aria-label") ?? ""}`.trim();
    const buttons = [...scope.querySelectorAll('button, input[type="submit"], [role="button"]')].filter(
      (button) => visible(button) && !button.disabled && button.getAttribute("aria-disabled") !== "true",
    );
    const wanted = buttons.filter(
      (button) => !DONT_PRESS.test(label(button)) && ((button.getAttribute("type") === "submit" && scope === field.form) || PRESS.test(label(button))),
    );
    if (wanted.length !== 1) return false; // none, or not sure which: leave it to the user
    if (movesMoney(field, wanted[0])) return false;
    wanted[0].click();
    return true;
  }

  function fillCode(code) {
    let target = findField();
    if (!target) {
      // Asked for by hand: the field the cursor is in will do.
      const focused = deepActive();
      if (usable(focused) && focused.type !== "password") target = { field: focused };
    }
    if (!target) return false;
    lastFilled = target.field;
    if (target.boxes) {
      if (target.boxes.length !== code.length) return false;
      target.boxes.forEach((box, i) => setValue(box, code[i]));
      target.boxes.at(-1).focus();
      return true;
    }
    target.field.focus();
    setValue(target.field, code);
    // A row of boxes with no length limit: most pages spread a whole code
    // over the row themselves. Where the page left it all in the first box,
    // put one character in each.
    const row = rowOf(target.field);
    if (row.length === code.length) {
      setTimeout(() => {
        if (row[0].value.length > 1 && row.slice(1).every((box) => box.value === "")) {
          row.forEach((box, i) => setValue(box, code[i]));
          row.at(-1).focus();
        }
      }, 150);
    }
    return true;
  }

  // ---- Our own bit of interface, sealed off from the page ----------------------
  // The shadow root is closed, so the page's own scripts cannot read a code
  // that is shown here.

  const host = document.createElement("mailcode-ui");
  host.style.cssText = ["all:initial", "position:fixed", "top:0", "left:0", "width:0", "height:0", "z-index:2147483647",
    "display:block", "opacity:1", "visibility:visible", "filter:none", "transform:none", "clip-path:none", "mask:none",
    "pointer-events:auto", "mix-blend-mode:normal"].map((rule) => `${rule} !important`).join(";");
  const root = host.attachShadow({ mode: "closed" });
  // A fixed template with no page or email content in it; all changing text
  // goes in later through textContent.
  root.innerHTML = `
    <style>
      :host {
        all: initial;
        --spring: linear(0, 0.058, 0.189, 0.348, 0.505, 0.644, 0.759, 0.849, 0.915, 0.96, 0.99, 1.007, 1.016, 1.02, 1.017, 1.011, 1.006, 1.002, 1);
        --bounce: linear(0, 0.072, 0.246, 0.465, 0.685, 0.877, 1.024, 1.12, 1.168, 1.179, 1.162, 1.128, 1.088, 1.05, 1.016, 0.992, 0.976, 0.969, 0.972, 0.985, 0.998, 1.005, 1.006, 1.002, 1);
      }
      * { box-sizing: border-box; font-family: "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif; }
      button { font: inherit; cursor: pointer; }

      /* The button: the logo on white, so it stands out on light and dark pages. */
      #button {
        position: fixed; top: 0; left: 0; width: 26px; height: 26px; padding: 0;
        display: none; align-items: center; justify-content: center;
        border: 0; border-radius: 8px; background: #fff; color: #fff;
        box-shadow: 0 0 0 1px rgba(17,17,19,.14), 0 3px 10px rgba(17,17,19,.22);
        transition: background .25s, scale .5s var(--bounce);
        animation: pop .6s var(--bounce);
      }
      #button:hover { scale: 1.12; }
      #button:active { scale: .92; transition-duration: .08s; }
      #button:focus-visible { outline: 2px solid #8f5cf0; outline-offset: 2px; }
      #button svg { width: 17px; height: 17px; }
      /* Waiting: an outline that breathes. Faster and stronger when you asked for the code. */
      #button[data-state="watching"]::before { content: ""; position: absolute; inset: -3px; border-radius: 11px; border: 1.5px solid #8f5cf0; animation: blink 1.6s ease-in-out infinite alternate; }
      #button[data-state="busy"]::before {
        content: ""; position: absolute; inset: -4px; border-radius: 12px; border: 2px solid #8f5cf0;
        animation: blink .8s ease-in-out infinite alternate;
      }
      #button[data-state="done"] svg, #button[data-state="failed"] svg { display: none; }
      #button[data-state="done"] { background: #0b7a4b; }
      #button[data-state="failed"] { background: #8f5400; }
      #button[data-state="done"]::after, #button[data-state="failed"]::after { font-size: 15px; font-weight: 700; animation: pop .6s var(--bounce); }
      #button[data-state="done"]::after { content: "✓"; }
      #button[data-state="failed"]::after { content: "!"; }
      @keyframes pop { from { scale: .3; opacity: 0; } }
      @keyframes blink { from { opacity: .15; } }


      /* The card follows the computer's light or dark setting, or the one chosen in Sec-Mail. */
      #card {
        color-scheme: light dark;
        --paper: light-dark(#ffffff, #17171a); --sunken: light-dark(#f4f4f5, #26262b);
        --ink: light-dark(#111113, #f5f5f6); --on-ink: light-dark(#ffffff, #111113);
        --muted: light-dark(#64646d, #a9a9b3); --line: light-dark(#dcdce0, #3d3d45);
        --tone: var(--ink);
        position: fixed; top: 14px; right: 14px; width: 292px; max-width: calc(100vw - 28px);
        display: none; padding: 15px 17px 0; border-radius: 22px; overflow: hidden;
        background: var(--paper); color: var(--ink);
        box-shadow: 0 0 0 1px light-dark(rgba(17,17,19,.08), rgba(255,255,255,.1)), 0 24px 60px -12px rgba(17,17,19,.38);
        font-size: 13.5px; line-height: 1.45;
        animation: card-in .75s var(--spring);
      }
      #card[data-tone="good"] { --tone: light-dark(#0b7a4b, #56d6a0); }
      #card[data-tone="warn"] { --tone: light-dark(#a86400, #f0b75e); }
      @keyframes card-in { from { opacity: 0; transform: translate(26px, -10px) scale(.92); } }
      #head { display: flex; align-items: center; gap: 9px; font-size: 14px; font-weight: 600; }
      #card[data-tone="warn"] #title { color: var(--tone); }
      #close {
        flex: none; margin: -4px -6px -4px auto; width: 26px; height: 26px; padding: 0; border: 0; border-radius: 50%; background: none;
        color: var(--muted); font-size: 18px; line-height: 1;
      }
      #close:hover { background: var(--sunken); color: var(--ink); }
      #code {
        display: none; margin-top: 12px; padding: 10px 6px; border-radius: 14px; background: var(--sunken);
        font: 600 26px/1.2 "Cascadia Code", "Cascadia Mono", Consolas, monospace;
        letter-spacing: .12em; text-align: center; user-select: all; overflow-wrap: anywhere;
      }
      #code span { font: inherit; display: inline-block; animation: land .7s var(--bounce) backwards; animation-delay: calc(var(--i) * 45ms + .12s); }
      @keyframes land { from { opacity: 0; filter: blur(6px); transform: translateY(-16px) scale(1.2); } 45% { opacity: 1; filter: none; } }
      #detail { color: var(--muted); white-space: pre-line; overflow-wrap: anywhere; margin-top: 7px; font-size: 13px; }
      #icon { flex: none; place-items: center; width: 34px; height: 34px; border-radius: 50%; background: var(--sunken); font-size: 13px; }
      #icon canvas, #icon img { width: 20px; height: 20px; object-fit: contain; }
      #who { min-width: 0; line-height: 1.35; }
      #title { display: block; }
      #card.wide { width: 332px; }
      #card.wide #title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      /* The mailbox the email came to. */
      #box { flex: none; display: none; align-items: center; gap: 6px; max-width: 104px; margin-left: auto; padding: 4px 10px 4px 8px; border-radius: 99px; background: var(--sunken); font-size: 12px; }
      #box svg { flex: none; width: 14px; height: 14px; display: none; }
      #box[data-provider="gmail"] .gmail, #box[data-provider="outlook"] .outlook { display: block; }
      #boxname { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      #card.wide #close { margin-left: 0; }
      #small { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--muted); font-size: 11.5px; font-weight: 400; }
      #actions { display: none; gap: 7px; margin-top: 13px; flex-wrap: wrap; }
      #actions button {
        padding: 7px 14px; border-radius: 99px; border: 1px solid var(--line); background: none;
        color: var(--ink); font-weight: 600; font-size: 13px; transition: border-color .2s, scale .45s var(--bounce);
      }
      #actions button:hover { border-color: var(--ink); }
      #actions button:active { scale: .94; }
      #actions #primary { background: var(--ink); border-color: transparent; color: var(--on-ink); }
      #actions button:focus-visible, #close:focus-visible { outline: 2px solid #8f5cf0; outline-offset: 2px; }
      #foot { height: 17px; margin: 0 -17px; display: flex; align-items: end; }
      #timer { width: 100%; height: 3px; background: var(--tone); transform-origin: left; }
      @keyframes drain { to { transform: scaleX(0); } }
      @media (prefers-reduced-motion: reduce) {
        #button, #button::before, #button::after, #card, #code span { animation: none !important; transition: none !important; }
      }
    </style>
    <button id="button" type="button" title="Sec-Mail: get the emailed code" aria-label="Sec-Mail: get the emailed code">
      <svg viewBox="0 0 36 36" aria-hidden="true"><path fill="#7537d6" d="M13 1h22v5a11 11 0 0 1-11 11H13A8 8 0 0 1 13 1Z"/><path fill="#5c27b3" d="M23 35H1v-5a11 11 0 0 1 11-11h11a8 8 0 0 1 0 16Z"/></svg>
    </button>
    <div id="card" role="status">
      <div id="head"><span id="icon" aria-hidden="true"></span><div id="who"><span id="title"></span><div id="small"></div></div><div id="box">
        <svg class="gmail" xmlns="http://www.w3.org/2000/svg" viewBox="99 136 314 240"><path fill="#1e88e5" d="M99 197v157a22 22 0 0 0 22 22h52V253z"/><path fill="#4caf50" d="M413 197v157a22 22 0 0 1-22 22h-53V253z"/><path fill="#e53935" d="M173 159l83 62 82-62v94l-82 62-83-62z"/><path fill="#c62828" d="M173 253V159l-22-16.5a32 32 0 0 0-52 25.5v29z"/><path fill="#fbc02d" d="M338 253V159l22-16.5a32 32 0 0 1 53 25.5v29z"/></svg>
        <svg class="outlook" xmlns="http://www.w3.org/2000/svg" viewBox="24 24 464 464" fill="none" stroke="#1177d1" stroke-width="16" stroke-linecap="round" stroke-linejoin="round"><path fill="#fff" d="M32 176c0-10 8-21 18-27L256 32l206 117c10 6 18 17 18 27L256 368z"/><path fill="#fff" stroke="none" d="M152 270V160a32 32 0 0 1 32-32h144a32 32 0 0 1 32 32v110l-104 98z"/><path d="M152 270V160a32 32 0 0 1 32-32h144a32 32 0 0 1 32 32v110M208 176h96M208 224h96M208 272h96"/><path fill="#64b5e6" d="M32 176l224 192 224-192v240a64 64 0 0 1-64 64H96a64 64 0 0 1-64-64z"/></svg>
        <span id="boxname"></span></div><button id="close" type="button" aria-label="Close">×</button></div>
      <div id="code"></div>
      <div id="detail"></div>
      <div id="actions"><button id="primary" type="button"></button><button id="secondary" type="button"></button></div>
      <div id="foot"><div id="timer"></div></div>
    </div>`;
  const ui = (id) => root.getElementById(id);
  const mount = () => {
    if (!host.isConnected) document.documentElement.append(host);
  };

  let cardTimer;
  let leaving = null; // the card's way out, while it plays
  // actions: up to two of { label, run }. seconds: 0 keeps the card until replaced.
  function card({ title, code = "", detail = "", small = "", icon = null, mailbox = null, tone = "info", actions = [], seconds = 8 }) {
    mount();
    leaving?.cancel();
    leaving = null;
    ui("card").style.colorScheme = ["light", "dark"].includes(settings.theme) ? settings.theme : "";
    ui("title").textContent = title;
    // One character after the other lands in the card.
    ui("code").replaceChildren(
      ...[...code].map((char, i) => {
        const letter = document.createElement("span");
        letter.textContent = char;
        letter.style.setProperty("--i", i);
        return letter;
      }),
    );
    ui("code").style.display = code ? "block" : "none";
    ui("detail").textContent = detail;
    ui("detail").style.display = detail ? "block" : "none";
    ui("small").textContent = small;
    ui("small").style.display = small ? "block" : "none";
    ui("icon").style.display = icon ? "grid" : "none";
    if (icon) showIcon(icon, title);
    ui("card").classList.toggle("wide", Boolean(mailbox));
    ui("box").style.display = mailbox ? "flex" : "none";
    ui("box").dataset.provider = mailbox?.provider ?? "";
    ui("boxname").textContent = mailbox?.name ?? "";
    ui("card").dataset.tone = tone;
    ui("card").style.display = "block";
    ui("actions").style.display = actions.length ? "flex" : "none";
    for (const [i, id] of ["primary", "secondary"].entries()) {
      const action = actions[i];
      ui(id).style.display = action ? "inline-block" : "none";
      ui(id).textContent = action?.label ?? "";
      ui(id).onclick = action ? () => action.run(ui(id)) : null;
    }
    // The bar along the bottom shows how long the card stays.
    const timer = ui("timer");
    timer.style.animation = "none";
    timer.style.display = seconds ? "block" : "none";
    void timer.offsetWidth; // restart the animation
    if (seconds) timer.style.animation = `drain ${seconds}s linear forwards`;
    clearTimeout(cardTimer);
    if (seconds) cardTimer = setTimeout(hideCard, seconds * 1000);
  }
  // The site's icon, or the sender's first letter while there is none.
  async function showIcon({ bytes, url }, name) {
    const place = ui("icon");
    place.textContent = (name.match(/[\p{L}\p{N}]/u)?.[0] ?? "@").toUpperCase();
    if (bytes) {
      try {
        const picture = await createImageBitmap(new Blob([Uint8Array.from(atob(bytes), (char) => char.charCodeAt(0))]));
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 40;
        canvas.getContext("2d").drawImage(picture, 0, 0, 40, 40);
        place.replaceChildren(canvas);
        return;
      } catch {
        // Then as a picture, below.
      }
    }
    if (!url) return;
    // An SVG icon, which only a page can draw.
    const image = document.createElement("img");
    image.alt = "";
    image.addEventListener("load", () => place.replaceChildren(image));
    image.src = url;
  }

  function hideCard() {
    clearTimeout(cardTimer);
    if (leaving || ui("card").style.display !== "block") return;
    const gone = () => {
      leaving = null;
      ui("card").style.display = "none";
      ui("code").textContent = "";
    };
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return gone();
    leaving = ui("card").animate([{}, { opacity: 0, transform: "translate(26px, -6px) scale(.95)" }], { duration: 200, easing: "ease-in" });
    leaving.onfinish = gone;
  }
  ui("close").addEventListener("click", hideCard);

  async function copy(code, button) {
    let copied = false;
    try {
      await navigator.clipboard.writeText(code);
      copied = true;
    } catch {
      copied = (await chrome.runtime.sendMessage({ type: "mailcode-copy-text", text: code }).catch(() => false)) === true;
    }
    button.textContent = copied ? "Copied ✓" : "Could not copy";
  }

  // ---- The button next to the field -------------------------------------------

  let settings = { token: "", pageButton: true, autoFill: true, autoSubmit: false, siteRules: {}, theme: "system" };
  let anchor = null; // the element the button sits beside
  let busy = false; // a request the user asked for is running
  let watching = false; // a background wait for the email is running
  let round = 0; // goes up with every search, so an older one knows that it was replaced
  const watched = new WeakSet(); // code fields a wait was already started for
  const wordingWatched = new Set(); // page addresses a wait was started for by their wording
  const given = []; // emails whose code was typed in on this page
  let lastCode = ""; // and the code typed in last
  const skipped = []; // emails the background wait already looked at and passed over

  // The boxes that sit in one line with `field` and look like it: a code
  // split over several inputs, whatever the page calls them. Left to right;
  // just [field] when it stands alone.
  function rowOf(field) {
    const own = field.getBoundingClientRect();
    const row = allInputs().filter((el) => {
      if (el !== field && !usable(el)) return false;
      const rect = el.getBoundingClientRect();
      return (
        Math.abs(rect.top - own.top) <= 4 &&
        Math.abs(rect.height - own.height) <= 4 &&
        Math.abs(rect.width - own.width) <= 6
      );
    });
    if (row.length < 4 || row.length > 8 || own.width > 90) return [field];
    return row.sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left);
  }

  let anchorIsRow = false;
  function placeButton() {
    const button = ui("button");
    if (!anchor || !anchor.isConnected || !visible(anchor) || !settings.pageButton || !settings.token) {
      button.style.display = "none";
      return;
    }
    const rect = anchor.getBoundingClientRect();
    // Just outside the field's right edge. With no room there: under the end
    // of a row of boxes, or inside the right end of a single field.
    let x = rect.right + 6;
    let y = rect.top + (rect.height - 26) / 2;
    if (x + 26 > window.innerWidth - 4) {
      if (anchorIsRow) {
        x = rect.right - 26;
        y = rect.bottom + 6;
      } else {
        x = rect.right - 32;
      }
    }
    // Placed with left/top, not a transform: a transform would be scaled along
    // with the button when it shrinks on a click, and make it jump.
    button.style.left = `${Math.round(x)}px`;
    button.style.top = `${Math.round(y)}px`;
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
    if (!alive() || !settings.token) return;
    const found = findField();
    const row = found ? (found.boxes ?? rowOf(found.field)) : [];
    anchorIsRow = row.length > 1;
    // The site's own rule, set from the popup: "never" means no button and no
    // waiting here; "ask" means the button, but nothing happens until it is clicked.
    const rule = settings.siteRules?.[location.hostname];
    anchor = found && rule !== "never" ? row.at(-1) : null;
    if (found) mount();
    placeButton();
    if (!settings.autoFill || watching || rule) return;
    // Start waiting for the email when a new empty code field shows up, or
    // when the page starts talking about an emailed code (once per address).
    if (found && !watched.has(found.field) && isEmpty(found)) {
      watched.add(found.field);
      watch();
    } else if (!inFrame && !found && !wordingWatched.has(location.href) && pageAsksForCode()) {
      wordingWatched.add(location.href);
      watch();
    } else if (!inFrame && passwordAsked()) {
      // The page after the click.
      mount();
      watch();
    }
  }

  let lookTimer;
  const lookSoon = () => {
    clearTimeout(lookTimer);
    lookTimer = setTimeout(look, 150);
  };

  // ---- Getting and applying a code --------------------------------------------

  function apply(delivery) {
    const copyAction = (code) => ({ label: "Copy", run: (button) => copy(code, button) });
    // Tell the background worker this email's code has now been shown.
    if (delivery.key && (delivery.kind === "code" || delivery.kind === "show")) {
      chrome.runtime.sendMessage({ type: "mailcode-used", key: delivery.key }).catch(() => {});
    }

    if (delivery.kind === "code") {
      const filled = fillCode(delivery.code);
      if (filled) {
        lastCode = delivery.code;
        if (delivery.key) given.push(delivery.key);
      }
      if (filled && settings.autoSubmit) {
        // A moment later, so the page has taken the code in (and spread it over its boxes).
        setTimeout(() => lastFilled?.isConnected && pressButton(lastFilled), 600);
      }
      if (filled) {
        // The code is in the field for all to see; the tick on the button is notice enough.
        hideCard();
        setState("done");
        return { filled };
      }
      const show = (copied) => {
        const did = [filled && "filled in", copied && "copied"].filter(Boolean).join(" and ");
        card({
          title: did ? `Code ${did}` : "Your code",
          code: delivery.code,
          detail: delivery.text,
          tone: "good",
          seconds: SHOW_SECONDS,
          actions: copied ? [] : [copyAction(delivery.code)],
        });
      };
      show(delivery.copied);
      // Nowhere to type it and not copied yet: copy it, so one paste finishes the job.
      if (!filled && !delivery.copied) {
        chrome.runtime
          .sendMessage({ type: "mailcode-copy-text", text: delivery.code })
          .then((copied) => copied === true && show(true), () => {});
      }
      setState("done");
      return { filled };
    }

    if (delivery.kind === "show") {
      const trust = {
        label: `Always fill from ${delivery.sender} here`,
        run: async () => {
          // Only the choice is saved here. The code is not typed into the page
          // on this click: a page that hid this card under its own button
          // could otherwise collect a code from another site with one click.
          await chrome.runtime.sendMessage({ type: "mailcode-trust", sender: delivery.sender }).catch(() => {});
          card({
            title: "Saved",
            code: delivery.code,
            detail: `Codes from ${delivery.sender} will be filled in on this site from the next one. Copy this one if you need it now.`,
            tone: "good",
            seconds: SHOW_SECONDS,
          });
        },
      };
      card({
        title: delivery.copied ? "Code copied, not filled in" : "Code not filled in",
        code: delivery.code,
        detail: `${delivery.text}\nThe sender is not this site. Check before you use it.`,
        tone: "warn",
        seconds: SHOW_SECONDS,
        actions: [copyAction(delivery.code), ...(delivery.sender ? [trust] : [])],
      });
      setState("done");
    } else if (delivery.kind === "link") {
      // Shown once: a later wait on this page passes this email over.
      if (delivery.key) skipped.push(delivery.key);
      setPasswordAt(0);
      const caution = delivery.trusted ? "" : `Opens ${delivery.host}\nThe sender is not this site. Check the address first.`;
      card({
        title: delivery.from,
        small: delivery.email,
        detail: caution,
        icon: { bytes: delivery.icon, url: delivery.iconUrl },
        mailbox: delivery.mailbox,
        tone: delivery.trusted ? "info" : "warn",
        seconds: SHOW_SECONDS,
        actions: [
          {
            label: delivery.words.open,
            run: () => {
              chrome.runtime.sendMessage({ type: "mailcode-open-link" }).catch(() => {});
              hideCard();
            },
          },
          {
            // For opening it somewhere else, such as another browser.
            label: "Copy link",
            run: async (button) => {
              const copied = await chrome.runtime.sendMessage({ type: "mailcode-copy-link" }).catch(() => false);
              button.textContent = copied === true ? "Copied ✓" : "Could not copy";
            },
          },
        ],
      });
      setState("");
    } else if (delivery.kind === "none") {
      // That no email came needs no card; what the user can do something about does.
      if (delivery.quiet) hideCard();
      else card({ title: "No code", detail: delivery.text, tone: "warn", seconds: 10 });
      setState("failed");
    } else {
      setState("");
    }
    return { filled: false };
  }

  // The outline around the button says that the search is on. Only where there is
  // no button (no code field on the page) does a card have to say it.
  function showLooking() {
    if (ui("button").style.display === "flex") hideCard();
    else card({ title: "Looking for the code…", seconds: 0 });
  }

  // The user asked: by the button, the shortcut or the popup.
  async function grab() {
    if (busy) return;
    // A background wait may be in the middle of a request: from here on its answer is ignored.
    round++;
    watching = false;
    busy = true;
    setState("busy");
    showLooking();
    try {
      // A code that was deleted again is typed in once more. With the code still
      // there, a click means it did not work: then a new one is waited for.
      const target = findField();
      const typed = target ? (target.boxes ?? rowOf(target.field)).map((el) => el.value).join("") : "";
      const delivery = await chrome.runtime.sendMessage({
        type: "mailcode-grab",
        auto: false,
        to: addressOnPage(),
        again: Boolean(target) && (typed === "" || typed !== lastCode),
        given,
      });
      if (delivery?.kind === "link") firstCard(delivery.key); // asked for: shown either way
      apply(delivery ?? { kind: "none", text: "Sec-Mail did not answer." });
    } catch {
      // The extension was reloaded or removed while this page stayed open.
      setState("");
      card({ title: "Sec-Mail was updated", detail: "Reload this page and try again.", tone: "warn" });
    } finally {
      busy = false;
    }
  }

  // A link is only shown once by itself, whichever way it was found.
  const firstCard = (key) => chrome.runtime.sendMessage({ type: "mailcode-first-card", key }).catch(() => false);

  // Unasked: while a code field is showing and still empty, wait for the email.
  async function watch() {
    if (watching || busy) return;
    watching = true;
    const mine = ++round;
    const started = Date.now();
    try {
      while (alive() && Date.now() - started < WATCH_MS && settings.autoFill && settings.token) {
        if (mine !== round) return; // the user asked, which took over
        if (document.visibilityState !== "visible") {
          await sleep(1500);
          continue;
        }
        const target = findField();
        if (target && !isEmpty(target)) break; // the user is typing the code already
        if (!target && !passwordAsked() && !pageAsksForCode()) break; // the page moved on
        if (target) watched.add(target.field);
        if (ui("button").dataset.state !== "busy") setState("watching");
        const delivery = await chrome.runtime.sendMessage({
          type: "mailcode-grab",
          auto: true,
          to: addressOnPage(),
          watching: Math.round((Date.now() - (passwordAsked() ? Math.min(started, passwordAt) : started)) / 1000),
          skip: skipped,
        });
        if (mine !== round) return;
        if (delivery?.stop) break; // paused, or switched off for this site
        if (!delivery || delivery.kind === "silent") {
          if (delivery?.skip) skipped.push(delivery.skip);
          await sleep(delivery?.retryIn ?? 300);
          continue;
        }
        if (delivery.kind === "link" && !(await firstCard(delivery.key))) {
          skipped.push(delivery.key);
          continue;
        }
        apply(delivery);
        return;
      }
    } catch {
      // The extension was reloaded; stay quiet.
    } finally {
      if (mine === round) {
        watching = false;
        if (ui("button").dataset.state === "watching") setState("");
      }
    }
  }

  ui("button").addEventListener("click", grab);

  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (!alive() || sender.id !== chrome.runtime.id) return;
    if (message?.type === "mailcode-start") {
      mount();
      grab();
      reply(true);
    } else if (message?.type === "mailcode-apply") {
      mount();
      const { delivery } = message;
      if (delivery.kind !== "link") reply(apply(delivery));
      else {
        reply(true);
        firstCard(delivery.key).then((first) => first && apply(delivery));
      }
    } else if (message?.type === "mailcode-status") {
      // For the popup: what Sec-Mail sees on this page.
      reply({ field: Boolean(findField()), asks: pageAsksForCode(), watching, address: addressOnPage() });
    }
  });

  // ---- Start ------------------------------------------------------------------

  const wanted = { token: "", pageButton: true, autoFill: true, autoSubmit: false, siteRules: {}, theme: "system" };
  // For the background worker, which asks each frame of a page whether the code field is in it.
  globalThis.__mailcodeHasField = () => Boolean(findField());
  chrome.storage.local.get(wanted).then((saved) => {
    settings = saved;
    look();
    const observer = new MutationObserver(lookSoon);
    observer.observe(document.documentElement, { childList: true, subtree: true });
    document.addEventListener("focusin", lookSoon, true);
    window.addEventListener("scroll", placeButton, { capture: true, passive: true });
    window.addEventListener("resize", placeButton, { passive: true });
    // Catches layout shifts that fire no event while a button is showing, and
    // notices when this copy of the script has been replaced.
    const ticker = setInterval(() => alive() && anchor && placeButton(), 1000);
    stoppers.push(
      () => observer.disconnect(),
      () => clearInterval(ticker),
      () => document.removeEventListener("focusin", lookSoon, true),
      () => window.removeEventListener("scroll", placeButton, { capture: true }),
      () => window.removeEventListener("resize", placeButton),
      () => host.remove(),
    );
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    for (const name of Object.keys(wanted)) {
      if (changes[name]) settings[name] = changes[name].newValue ?? wanted[name];
    }
    look();
  });
})();
