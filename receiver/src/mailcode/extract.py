"""Pick the sign-in code out of an email.

This is pattern matching, not understanding. An email only counts when it
talks about a code at all, and every number in it is scored by how close it
sits to such a word and by what surrounds it. The best number wins if it
scores high enough; otherwise the email has no code.
"""

import re
from html.parser import HTMLParser

MIN_SCORE = 5
MAX_TEXT = 20_000

_BLOCK_TAGS = {
    "p", "div", "br", "tr", "td", "th", "li", "table", "section", "center",
    "h1", "h2", "h3", "h4", "h5", "h6",
}
_SKIPPED_TAGS = {"style", "script", "head", "title"}


class _TextOnly(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.parts: list[str] = []
        self.links: list[tuple[str, str]] = []  # (visible text, address)
        self._skipping = 0
        self._href: str | None = None
        self._link_text: list[str] = []

    def handle_starttag(self, tag, attrs):
        if tag in _SKIPPED_TAGS:
            self._skipping += 1
        elif tag in _BLOCK_TAGS:
            self.parts.append("\n")
        elif tag == "a":
            self._href = dict(attrs).get("href") or ""
            self._link_text = []

    def handle_endtag(self, tag):
        if tag in _SKIPPED_TAGS:
            self._skipping = max(0, self._skipping - 1)
        elif tag in _BLOCK_TAGS:
            self.parts.append("\n")
        elif tag == "a" and self._href is not None:
            self.links.append((" ".join("".join(self._link_text).split()), self._href.strip()))
            self._href = None

    def handle_data(self, data):
        if not self._skipping:
            self.parts.append(data)
            if self._href is not None:
                self._link_text.append(data)


def read_html(html: str) -> tuple[str, list[tuple[str, str]]]:
    """The visible text of an HTML email (one block per line) and its links."""
    parser = _TextOnly()
    parser.feed(html)
    text = "".join(parser.parts).replace("\xa0", " ")
    lines = [re.sub(r"[ \t]+", " ", line).strip() for line in text.splitlines()]
    return "\n".join(line for line in lines if line), parser.links


def html_to_text(html: str) -> str:
    return read_html(html)[0]


_PLAIN_LINK = re.compile(r"https://[^\s<>\"')\]]+")


def text_links(text: str) -> list[tuple[str, str]]:
    """Links in a plain-text email. The line before each one stands in for its label."""
    links = []
    lines = text.splitlines()
    for i, line in enumerate(lines):
        for match in _PLAIN_LINK.finditer(line):
            label = line[: match.start()].strip() or (lines[i - 1].strip() if i else "")
            links.append((label, match.group().rstrip(".,;")))
    return links


# What a "click here to sign in" link says, and what other links in the same email say.
# A link that confirms an address or an account ("Verify your email").
_VERIFY = re.compile(
    r"(?i)verify|verification|confirm|activate|validate|complete (?:your )?(?:registration|sign[ -]?up)"
    r"|bestätigen|best%C3%A4tigen|verifizieren|aktivieren|freischalten"
    r"|verificar|verifica|vérifier|activar|ativar|activer|attiva|bevestig|doğrula|onayla|zweryfikuj|potwierdź"
    r"|подтверд|активир|تأكيد|تحقق|تفعيل|認証|確認する|验证|驗證|确认|激活|인증"
)
# A link that signs you in ("Sign in to Example", a magic link).
_SIGN_IN = re.compile(
    r"(?i)sign[ -]?in|log[ -]?in|magic|authenticate|continue to|anmelden|einloggen"
    r"|iniciar sesión|iniciar sessão|se connecter|accedi|inloggen|giriş yap|zaloguj|войти|تسجيل الدخول|ログイン|登录|登入|로그인"
)
_NOT_SIGN_IN = re.compile(
    r"(?i)unsubscribe|preferences|privacy|terms|help|support|contact|view (?:in|this|online)"
    r"|browser|abmelden|abbestellen|datenschutz|impressum|report|didn.?t|wasn.?t|not you"
    r"|secure your|reset|change your password|settings|learn more|app ?store|google ?play"
    r"|darse de baja|cancelar (?:la )?suscripción|désabonner|désinscrire|descadastrar|disiscri|afmelden|abonelik|wypisz"
    r"|отпис|إلغاء الاشتراك|配信停止|退订|退訂|수신거부|privaci|confidentialit|ayuda|aide|ajuda|contraseña|mot de passe|пароль|パスワード|密码|密碼|비밀번호"
)
# The same words inside a link's own address, for buttons that are a picture
# or just say "Click here".
_ADDRESS_HINT = re.compile(
    r"(?i)[/?&=._-](?:verify|verification|confirm|confirmation|activate|activation|magic|"
    r"login|signin|sign-in|auth)(?:[/?&=._-]|$)"
)
_GENERIC_LABEL = re.compile(
    r"(?i)^(?:click here|click|here|this link|link|continue|get started|open|go|hier klicken|hier|weiter)?$"
)


# A link for choosing a new password. "Reset" and "change" count only when the subject is about that,
# and not in one that says the password was already changed: "Reset your password"
# there is for someone who did not do it.
_PASSWORD = re.compile(
    r"(?i)password|passwort|kennwort|contraseña|senha|mot de passe|wachtwoord|parola|şifre|hasł"
    r"|пароль|пароля|كلمة (?:المرور|السر)|パスワード|密码|密碼|비밀번호"
)
_RESET = re.compile(r"(?i)\breset\b|zurücksetzen|restablecer|redefinir|réinitialiser|reimposta|herstel|sıfırla")
_RECOVER = re.compile(r"(?i)\brecover(?:y)?\b")
# A first password, for a new account: says what it is for, whatever the subject.
_FIRST_PASSWORD = re.compile(r"(?i)^(?:set(?: up)?|create|choose) (?:a |an |your |my )?(?:new )?(?:\w+ )?password$")
_ALREADY_CHANGED = re.compile(
    r"(?i)\b(?:was|were|been|is|successfully|recently) (?:\w+ )?(?:changed|updated|reset|set|modified)\b"
    r"|password (?:changed|updated|reset success)|geändert|cambiad[ao]|alterada|modifié|gewijzigd|изменен|変更されました|已更改|已修改"
)
_NOT_PASSWORD = re.compile(
    r"(?i)help|support|contact|didn.?t|did not|wasn.?t|was not|not you|if you|secure your|learn|tips|manager|policy|unsubscribe|report"
)
_PASSWORD_ADDRESS = re.compile(r"(?i)[/?&=._-](?:reset|password|passwd|pwd|recover|recovery)(?:[/?&=._-]|$)|(?:reset|set|new)-?password")


def _password_link(subject: str, links: list[tuple[str, str]]) -> str | None:
    if _ALREADY_CHANGED.search(subject):
        return None
    about = _PASSWORD.search(subject) or _RESET.search(subject) or _RECOVER.search(subject)
    fallback = None
    for label, address in links:
        if not address.lower().startswith("https://") or len(address) > 2000 or _NOT_PASSWORD.search(label):
            continue
        if about and (_PASSWORD.search(label) or _RESET.search(label)) or _FIRST_PASSWORD.match(label.strip()):
            return address
        if about and not fallback and _GENERIC_LABEL.match(label.strip()) and _PASSWORD_ADDRESS.search(address):
            fallback = address
    return fallback


def find_link(subject: str, links: list[tuple[str, str]]) -> tuple[str, str] | None:
    """The link this email wants clicked to verify, sign in or choose a password, and which it is.

    Returns (address, "verify", "signin" or "password"), or None when the email has no such
    link. Only https links count. A link qualifies by its own label ("Verify
    email"), or, when the label says nothing ("Click here", a picture), by its
    address together with a subject that is about verifying or signing in.
    """
    password = _password_link(subject or "", links)
    if password:
        return password, "password"
    about = "verify" if _VERIFY.search(subject or "") else "signin" if _SIGN_IN.search(subject or "") else ""
    fallback = None
    for label, address in links:
        if not address.lower().startswith("https://") or len(address) > 2000:
            continue
        if _NOT_SIGN_IN.search(label):
            continue
        if _VERIFY.search(label):
            return address, "verify"
        if _SIGN_IN.search(label):
            return address, "signin"
        if about and not fallback and _GENERIC_LABEL.match(label.strip()) and _ADDRESS_HINT.search(address):
            fallback = (address, about)
    return fallback


_LINK = re.compile(r"https?://\S+|www\.\S+|\S+@\S+")

# Words that say "this email is about a code".
_KEYWORD = re.compile(
    r"(?i)\b(?:otp|pin|one[- ]time|verification|verify|verifizierung|password|passwort|kennwort)\b"
    r"|code|c[oó]digo|codice|bestätig|\bkod(?:u|unuz|em)?\b|\bкод(?:а|ом)?\b|رمز|كود"
    r"|(?:認証|確認|検証|セキュリティ|ログイン|ワンタイム) ?(?:コード|番号|パスワード)"
    r"|(?:验证|驗證|校验|确认|確認|动态|動態|安全)(?:码|碼)|(?:인증|확인|보안) ?(?:코드|번호)"
)

# A run of 4 to 8 digits, or 3+3 digits split by a space or hyphen, standing alone.
# Chinese, Japanese and Korean are written without spaces, so their letters may
# touch the code (認証コードは482913です); a counting word after it may not (2026年).
_CJK = r"\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af"
_DIGITS = re.compile(
    rf"(?<![^\W{_CJK}])(?<![.,/#@+€$£¥])"
    r"(\d{4}[ \-]\d{4}(?![ \-]?\d)|\d{3}[ \-]\d{3}(?![ \-]\d)|\d{2} \d{2} \d{2}(?! ?\d)"
    r"|\d(?: \d){5}(?! ?\d)|\d{4,8})"
    rf"(?![^\W{_CJK}]|[/@%]|[.,:]\d|\s?[円元원年년月월日일分분秒초時时시人名명件号號]"
    r"|\s?(?:€|\$|£|USD|EUR|GBP|minutes?\b|minuten\b|min\b|hours?\b|stunden\b|seconds?\b|days?\b))"
)

# A letters-and-digits code is only trusted right after a word for "code".
_AFTER_KEYWORD = re.compile(
    r"(?i)(?:code|otp|pin|password)(\s+is\b|\s*[:：])?\s*([A-Za-z0-9]{5,10})\b(?!-[A-Za-z0-9])"
)

# "MQXMGD is your verification code": the one form where a code made of
# capital letters only is certain enough to take.
_IS_YOUR = re.compile(
    r"(?<![\w-])([A-Z0-9]{4,10}|[A-Z0-9]{3,5}(?:-[A-Z0-9]{3,5}){1,4})\s+(?i:is|ist|est|es)\s+(?i:your|ihr|dein|votre|tu|su)\b"
    r"[^.\n]{0,40}?(?i:code|pin|otp|passcode)"
)

# A line holding nothing but 5 to 8 capitals/digits, or groups joined by hyphens (ABC-123, ABCDE-FGHIJ).
_ALONE = re.compile(r"(?m)^[ \t]*([A-Z0-9]{5,8}|[A-Z0-9]{3,5}(?:-[A-Z0-9]{3,5}){1,4})[ \t]*$")

# The less common styles below are only trusted right after "code is", "code:"
# or "code", or alone on a line: one character at a time (1 2 3 4, A-1-B-2),
# groups joined by hyphens (AB12-CD34), small letters (x7k2p9), four
# characters (A1B2) and nine digits.
_SPREAD = r"[A-Za-z0-9](?: [A-Za-z0-9]){3,7}(?! [A-Za-z0-9]\b)|[A-Za-z0-9](?:-[A-Za-z0-9]){3,7}"
_GROUPS = r"[A-Za-z0-9]{3,5}(?:-[A-Za-z0-9]{3,5}){1,4}"
_RARE_AFTER_KEYWORD = re.compile(
    r"(?i)(?:code|otp|pin)(\s+(?:is|ist|lautet|est|es)\b\s*[:：]?|\s*[:：])?\s*(?<![a-z0-9])"
    rf"({_SPREAD}|{_GROUPS}|[a-z0-9]{{4,10}})(?![\w@/%]|-\w|[.,:]\w)"
)
_RARE_ALONE = re.compile(rf"(?m)^[ \t]*({_SPREAD}|{_GROUPS}|[A-Za-z0-9]{{4,10}})[ \t]*$")
_DURATION = re.compile(r"(?i)\d+(?:st|nd|rd|th|am|pm|x|s|secs?|seconds?|m|mins?|minutes?|minuten|h|hrs?|hours?|stunden|days?|tage)")
# Emails that sell something, and codes that are labelled as another kind.
_SHOPPING = re.compile(r"(?i)% ?off\b|at checkout|promo|discount|coupon|voucher|gutschein|rabatt|gift ?card")
_LABELLED_CODE = re.compile(
    r"(?i)(?:booking|reservation|product|item|error|status|reference|order|tracking|invit\w*|referral|"
    r"licen[cs]e|serial|source|qr|bar|sort|swift|tax|class|meeting|customer|zip|postal|post|area|country)"
    r"\s*-?\s*code\W{0,4}$"
)


def _rare_code(raw: str, said: bool, alone: bool) -> str | None:
    """`raw` as a code when it is written in one of the less common styles, or None.

    `said`: "code is" or "code:" comes right before it. `alone`: it has a line to itself.
    """
    code = re.sub(r"[ \-]", "", raw)
    groups = re.split(r"[ \-]", raw)
    letters, digits = bool(re.search(r"[A-Za-z]", code)), bool(re.search(r"\d", code))
    capitals = code == code.upper()
    # How often it changes between letters and digits: x7k2p9 does all the
    # time, a name such as john99 only once.
    changes = len(re.findall(r"(?<=\d)[A-Za-z]|(?<=[A-Za-z])\d", code))

    if len(groups) > 1 and all(len(group) == 1 for group in groups):
        if not digits or not capitals:
            return None
        counting = code.isdigit() and all(int(b) - int(a) == 1 for a, b in zip(code, code[1:]))
        return code if said or (alone and not counting) else None  # "1 2 3 4" alone may be page numbers

    if len(groups) > 1:
        if not letters:
            # 12345-67890, but not a phone or card number.
            return code if said and len(groups) <= 3 and len({len(g) for g in groups}) == 1 and len(groups[0]) >= 4 else None
        if not digits:
            return code if said and capitals and len({len(g) for g in groups}) == 1 else None
        return code if capitals or ((said or alone) and changes >= 2) else None

    if not letters:
        return code if len(code) == 9 and (said or alone) else None
    if not digits or _DURATION.fullmatch(code):
        return None
    if len(code) == 4:
        return code if capitals and (said or (alone and changes >= 2)) else None
    if capitals:
        return None  # the usual style, handled with the others
    return code if said or (alone and changes >= 2) else None
# Capitalised words that sit alone on a line in ordinary emails.
_CAPITAL_WORDS = {
    "HELLO", "NOTICE", "NOTE", "IMPORTANT", "WARNING", "URGENT", "VERIFY", "LOGIN", "SIGNIN",
    "WELCOME", "THANKS", "ACCOUNT", "SECURITY", "CONFIRM", "BOOKING", "RECEIPT", "INVOICE",
    "UPDATE", "REMINDER", "ACTION", "REQUIRED", "ATTENTION", "PRIVACY", "SUPPORT", "HALLO",
    "WICHTIG", "ACHTUNG", "HINWEIS",
}

_PROMO = re.compile(
    r"(?i)(?:promo(?:tional)?|discount|coupon|voucher|gutschein|rabatt|referral|invite)\w*\s*-?\s*code"
)

# Codes that are not sign-in codes: "promo code", "zip code" and the like.
_OTHER_CODE = re.compile(
    r"(?i)(?:promo(?:tional)?|discount|coupon|voucher|gutschein|rabatt|zip|postal|post|area|"
    r"country|referral|tracking)\s*-?\s*code\W{0,4}$"
    r"|(?:c[oó]digo|code|codice) (?:postal|promo\w*|de descuento|de desconto|de r[ée]duction|sconto|fiscal\w*)\W{0,4}$"
    r"|(?:indirim|posta|promosyon) kodu\W{0,4}$|kod (?:pocztowy|rabatowy|promocyjny)\W{0,4}$"
    r"|(?:промокод|почтовый индекс|код скидки)\W{0,4}$|(?:رمز|كود) (?:الخصم|خصم|البريد\w*|بريدي)\W{0,4}$"
    r"|(?:优惠|優惠|折扣|邀请|邀請|邮政|郵政)(?:码|碼|编码)\w?\W{0,3}$|(?:クーポン|プロモーション|招待)コード\w?\W{0,3}$"
    r"|(?:쿠폰|할인|초대) ?코드\w?\W{0,3}$"
)
# Numbers that are labelled as something else.
_OTHER_NUMBER = re.compile(
    r"(?i)(?:order|invoice|bestellung|bestellnummer|rechnung|reference|ref|ticket|tracking|case|"
    r"customer|kunden\w*|tel|phone|fax|©|\(c\)|copyright|request|device|session|transaction|"
    r"account|konto|member|user|ip|pedido|commande|ordine|sipariş|zamówieni\w*|заказ\w*|factura|facture|fattura|"
    r"الطلب|注文番号|订单号|訂單編號|주문 ?번호|電話|电话|전화)"
    r"\W{0,3}(?:number|no\.?|nr\.?|id|nummer)?\W{0,4}$"
)


def _distance(start: int, end: int, keywords: list[tuple[int, int]]) -> int:
    best = 10**9
    for k_start, k_end in keywords:
        gap = start - k_end if k_end <= start else k_start - end
        best = min(best, max(gap, 0))
    return best


def _own_line(text: str, start: int, end: int) -> bool:
    line_start = text.rfind("\n", 0, start) + 1
    line_end = text.find("\n", end)
    line = text[line_start : len(text) if line_end == -1 else line_end]
    return line.strip() == text[start:end]


def _candidates(text: str, in_subject: bool, whole: str = "") -> list[tuple[int, int, str]]:
    """Every possible code in `text` as (score, position, code).

    `whole` is the entire email (subject and body), for checks that look
    beyond the part being searched.
    """
    whole = whole or text
    keywords = [m.span() for m in _KEYWORD.finditer(text)]
    if not keywords:
        return []
    found = []

    for match in _DIGITS.finditer(text):
        start, end = match.span(1)
        raw = match.group(1)
        if re.search(r"\d[ \-]$", text[max(0, start - 2) : start]):
            continue  # the tail of a longer number, such as a phone number
        if re.search(r"\d[A-Za-z]*-$", text[max(0, start - 8) : start]) or re.match(
            r"-(?:[A-Z]{2,}\b|[A-Za-z]*\d)", text[end : end + 12]
        ):
            continue  # one half of a longer code, such as AB12-3456
        if len(match.group(1)) < 6 and re.search(r"(?<![A-Za-z])[A-Z]{3,}-$", text[max(0, start - 8) : start]):
            continue  # the same with letters in front, ABCD-1234; "G-553201" is a prefix and stays
        code = re.sub(r"\D", "", raw)
        distance = _distance(start, end, keywords)
        own_line = _own_line(text, start, end)

        score = 5 if in_subject else 0
        score += 6 if distance <= 40 else 3 if distance <= 120 else 1 if distance <= 300 else 0
        score += 2 if len(code) == 6 else 1
        if own_line:
            score += 3
        if len(code) == 4 and 1990 <= int(code) <= 2099 and distance > 20 and not own_line:
            score -= 6  # a year
        before = text[max(0, start - 40) : start]
        if _OTHER_CODE.search(before):
            score -= 8
        elif _OTHER_NUMBER.search(before):
            score -= 6
        found.append((score, start, code))

    for match in _AFTER_KEYWORD.finditer(text):
        token = match.group(2)
        if token != token.upper() or token.isdigit():
            continue
        # Capital letters with no digit could be an ordinary word, so they
        # need the plain "code: XXXXXX" or "code is XXXXXX" form.
        if token.isalpha() and not (match.group(1) and 5 <= len(token) <= 8):
            continue
        if _OTHER_CODE.search(text[max(0, match.start() - 30) : match.start() + 4]):
            continue
        found.append((7 + (5 if in_subject else 0), match.start(2), token))

    for match in _IS_YOUR.finditer(text):
        token = match.group(1).replace("-", "")
        if token != match.group(1) and token.isdigit():
            continue  # split digits are handled above
        found.append((9 + (5 if in_subject else 0), match.start(1), token))

    if not _SHOPPING.search(whole):
        for match in _RARE_AFTER_KEYWORD.finditer(text):
            code = _rare_code(match.group(2), said=bool(match.group(1)), alone=False)
            if code and not _LABELLED_CODE.search(text[max(0, match.start() - 30) : match.start() + 4]):
                found.append((10 + (5 if in_subject else 0), match.start(2), code))
        for match in _RARE_ALONE.finditer("" if in_subject else text):
            code = _rare_code(match.group(1), said=False, alone=True)
            before = text[max(0, match.start(1) - 40) : match.start(1)]
            near = 40 if code and code.isdigit() else 120
            if (
                code
                and _distance(match.start(1), match.end(1), keywords) <= near
                and not _LABELLED_CODE.search(before)
                and not _OTHER_NUMBER.search(before)
            ):
                found.append((7, match.start(1), code))

    # A code of capital letters (with or without digits) standing alone on a
    # line, close to a word for "code": how Booking.com, Slack and others show it.
    # Not in emails that talk about promo codes: those are written the same way.
    alone = [] if _PROMO.search(whole) else _ALONE.finditer(text)
    for match in alone:
        token = match.group(1)
        if token.replace("-", "").isdigit() or token in _CAPITAL_WORDS:
            continue
        # A real word (a brand name, a heading) shows up elsewhere in normal
        # writing; a random code only ever appears in capitals.
        if token.isalpha() and any(
            m.group() != token for m in re.finditer(rf"(?i)\b{token}\b", whole)
        ):
            continue
        distance = _distance(match.start(1), match.end(1), keywords)
        if distance > 250:
            continue
        score = 6 if distance <= 120 else 5
        if any(c.isdigit() for c in token) or "-" in token:
            score += 2  # not something a person would write as a word
        found.append((score, match.start(1), token.replace("-", "")))

    return found


# Digits as Arabic, Persian and full-width text write them, as a site expects them typed.
_ASCII_DIGITS = {ord(c): str(i % 10) for i, c in enumerate("٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹０１２３４５６７８９")}


def find_code(subject: str, body: str) -> str | None:
    """The sign-in code in this email, or None when it does not have one."""
    subject, body = (subject or "").translate(_ASCII_DIGITS), (body or "").translate(_ASCII_DIGITS)
    subject = _LINK.sub(" ", subject)
    body = _LINK.sub(" ", (body or "")[:MAX_TEXT])
    # A code laid out one digit per box (a table cell each) arrives as one
    # digit per line: put those back together.
    body = re.sub(r"(?m)^[ \t]*\d[ \t]*(?:\n[ \t]*\d[ \t]*){3,7}$",
                  lambda m: re.sub(r"\s", "", m.group(0)), body)
    # The subject and body are judged together for "is this about a code",
    # so a body that only shows the number still counts when the subject says "code".
    subject_has_keyword = bool(_KEYWORD.search(subject))

    whole = f"{subject}\n{body}"
    candidates = _candidates(subject, in_subject=True, whole=whole)
    body_candidates = _candidates(body, in_subject=False, whole=whole)
    if subject_has_keyword and not body_candidates:
        # The body never says "code" itself: lean on the subject, but only for
        # numbers that stand out on a line of their own.
        for match in _DIGITS.finditer(body):
            start, end = match.span(1)
            if _own_line(body, start, end):
                code = re.sub(r"\D", "", match.group(1))
                body_candidates.append((3 + 3 + (2 if len(code) == 6 else 1), start, code))
    if not subject_has_keyword and _KEYWORD.search(body):
        # "Use 229731 to sign in": the subject shows the number and only the
        # body calls it a code. Long numbers only, and not ones labelled as
        # something else.
        for match in _DIGITS.finditer(subject):
            code = re.sub(r"\D", "", match.group(1))
            before = subject[max(0, match.start(1) - 40) : match.start(1)]
            if len(code) >= 6 and not _OTHER_NUMBER.search(before) and not _OTHER_CODE.search(before):
                candidates.append((7, match.start(1), code))
    candidates += [(score, position + 1_000_000, code) for score, position, code in body_candidates]

    candidates = [c for c in candidates if c[0] >= MIN_SCORE]
    if not candidates:
        return None
    # Highest score first; on a tie, the one that comes first in the email.
    candidates.sort(key=lambda c: (-c[0], c[1]))
    return candidates[0][2]
