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
)
# A link that signs you in ("Sign in to Example", a magic link).
_SIGN_IN = re.compile(
    r"(?i)sign[ -]?in|log[ -]?in|magic|authenticate|continue to|anmelden|einloggen"
)
_NOT_SIGN_IN = re.compile(
    r"(?i)unsubscribe|preferences|privacy|terms|help|support|contact|view (?:in|this|online)"
    r"|browser|abmelden|abbestellen|datenschutz|impressum|report|didn.?t|wasn.?t|not you"
    r"|secure your|reset|change your password|settings|learn more|app ?store|google ?play"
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


def find_link(subject: str, links: list[tuple[str, str]]) -> tuple[str, str] | None:
    """The link this email wants clicked to verify or sign in, and which of the two it is.

    Returns (address, "verify" or "signin"), or None when the email has no such
    link. Only https links count. A link qualifies by its own label ("Verify
    email"), or, when the label says nothing ("Click here", a picture), by its
    address together with a subject that is about verifying or signing in.
    """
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
    r"|code|código|codice|bestätig"
)

# A run of 4 to 8 digits, or 3+3 digits split by a space or hyphen, standing alone.
_DIGITS = re.compile(
    r"(?<![\w.,/#@+€$£])"
    r"(\d{4}[ \-]\d{4}(?![ \-]?\d)|\d{3}[ \-]\d{3}(?![ \-]\d)|\d{2} \d{2} \d{2}(?! ?\d)"
    r"|\d(?: \d){5}(?! ?\d)|\d{4,8})"
    r"(?![\w/@%]|[.,:]\d|\s?(?:€|\$|£|USD|EUR|GBP|minutes?\b|minuten\b|min\b|hours?\b|stunden\b|seconds?\b|days?\b))"
)

# A letters-and-digits code is only trusted right after a word for "code".
_AFTER_KEYWORD = re.compile(
    r"(?i)(?:code|otp|pin|password)(\s+is\b|\s*[:：])?\s*([A-Za-z0-9]{5,10})\b"
)

# "MQXMGD is your verification code": the one form where a code made of
# capital letters only is certain enough to take.
_IS_YOUR = re.compile(
    r"(?<![\w-])([A-Z0-9]{4,10})\s+(?i:is|ist|est|es)\s+(?i:your|ihr|dein|votre|tu|su)\b"
    r"[^.\n]{0,40}?(?i:code|pin|otp|passcode)"
)

# A line holding nothing but 5 to 8 capitals/digits, or two groups joined by a hyphen (ABC-123).
_ALONE = re.compile(r"(?m)^[ \t]*([A-Z0-9]{5,8}|[A-Z0-9]{3,4}-[A-Z0-9]{3,4})[ \t]*$")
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
)
# Numbers that are labelled as something else.
_OTHER_NUMBER = re.compile(
    r"(?i)(?:order|invoice|bestellung|bestellnummer|rechnung|reference|ref|ticket|tracking|case|"
    r"customer|kunden\w*|tel|phone|fax|©|\(c\)|copyright|request|device|session|transaction|"
    r"account|konto|member|user|ip)"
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
        found.append((9 + (5 if in_subject else 0), match.start(1), match.group(1)))

    # A code of capital letters (with or without digits) standing alone on a
    # line, close to a word for "code": how Booking.com, Slack and others show it.
    # Not in emails that talk about promo codes: those are written the same way.
    alone = [] if _PROMO.search(whole) else _ALONE.finditer(text)
    for match in alone:
        token = match.group(1)
        if token.isdigit() or token in _CAPITAL_WORDS:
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


def find_code(subject: str, body: str) -> str | None:
    """The sign-in code in this email, or None when it does not have one."""
    subject = _LINK.sub(" ", subject or "")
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
