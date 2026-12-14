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
_SIGN_IN = re.compile(
    r"(?i)sign[ -]?in|log[ -]?in|verify|verification|confirm|magic|activate|authenticate"
    r"|anmelden|einloggen|bestätigen|best%C3%A4tigen"
)
_NOT_SIGN_IN = re.compile(
    r"(?i)unsubscribe|preferences|privacy|terms|help|support|contact|view (?:in|this|online)"
    r"|browser|abmelden|abbestellen|datenschutz|impressum|report|didn.?t|wasn.?t|not you"
    r"|secure your|reset|change your password|settings|learn more|app ?store|google ?play"
)


def find_link(subject: str, links: list[tuple[str, str]]) -> str | None:
    """The "click to sign in" link of this email, or None when it does not have one.

    Only https links whose own label talks about signing in or confirming count.
    """
    for label, address in links:
        if not address.lower().startswith("https://") or len(address) > 2000:
            continue
        if _NOT_SIGN_IN.search(label):
            continue
        if _SIGN_IN.search(label):
            return address
    return None


_LINK = re.compile(r"https?://\S+|www\.\S+|\S+@\S+")

# Words that say "this email is about a code".
_KEYWORD = re.compile(
    r"(?i)\b(?:otp|pin|one[- ]time|verification|verify|verifizierung|password|passwort|kennwort)\b"
    r"|code|código|codice|bestätig"
)

# A run of 4 to 8 digits, or 3+3 digits split by a space or hyphen, standing alone.
_DIGITS = re.compile(
    r"(?<![\w.,/#@+€$£])"
    r"(\d{3}[ \-]\d{3}(?![ \-]\d)|\d{4,8})"
    r"(?![\w/@%]|[.,:]\d|\s?(?:€|\$|£|USD|EUR|GBP|minutes?\b|minuten\b|min\b|hours?\b|stunden\b|seconds?\b|days?\b))"
)

# A letters-and-digits code is only trusted right after a word for "code".
_AFTER_KEYWORD = re.compile(
    r"(?i)(?:code|otp|pin|password)(?:\s+is)?\s*[:：]?\s*([A-Za-z0-9]{5,10})\b"
)

# Codes that are not sign-in codes: "promo code", "zip code" and the like.
_OTHER_CODE = re.compile(
    r"(?i)(?:promo(?:tional)?|discount|coupon|voucher|gutschein|rabatt|zip|postal|post|area|"
    r"country|referral|tracking)\s*-?\s*code\W{0,4}$"
)
# Numbers that are labelled as something else.
_OTHER_NUMBER = re.compile(
    r"(?i)(?:order|invoice|bestellung|bestellnummer|rechnung|reference|ref|ticket|tracking|case|"
    r"customer|kunden\w*|tel|phone|fax|©|\(c\)|copyright)"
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


def _candidates(text: str, in_subject: bool) -> list[tuple[int, int, str]]:
    """Every possible code in `text` as (score, position, code)."""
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
        token = match.group(1)
        has_both = any(c.isdigit() for c in token) and any(c.isalpha() for c in token)
        if not has_both or token != token.upper():
            continue
        if _OTHER_CODE.search(text[max(0, match.start() - 30) : match.start() + 4]):
            continue
        found.append((7 + (5 if in_subject else 0), match.start(1), token))

    return found


def find_code(subject: str, body: str) -> str | None:
    """The sign-in code in this email, or None when it does not have one."""
    subject = _LINK.sub(" ", subject or "")
    body = _LINK.sub(" ", (body or "")[:MAX_TEXT])
    # The subject and body are judged together for "is this about a code",
    # so a body that only shows the number still counts when the subject says "code".
    subject_has_keyword = bool(_KEYWORD.search(subject))

    candidates = _candidates(subject, in_subject=True)
    body_candidates = _candidates(body, in_subject=False)
    if subject_has_keyword and not body_candidates:
        # The body never says "code" itself: lean on the subject, but only for
        # numbers that stand out on a line of their own.
        for match in _DIGITS.finditer(body):
            start, end = match.span(1)
            if _own_line(body, start, end):
                code = re.sub(r"\D", "", match.group(1))
                body_candidates.append((3 + 3 + (2 if len(code) == 6 else 1), start, code))
    candidates += [(score, position + 1_000_000, code) for score, position, code in body_candidates]

    candidates = [c for c in candidates if c[0] >= MIN_SCORE]
    if not candidates:
        return None
    # Highest score first; on a tie, the one that comes first in the email.
    candidates.sort(key=lambda c: (-c[0], c[1]))
    return candidates[0][2]
