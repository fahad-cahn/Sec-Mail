"""Does this email come from the site the browser is on?

A code is only filled into a page automatically when its sender matches the
page. That stops a look-alike page from being handed a real code.
"""

import re

# Endings where the name sits one label further left (example.co.uk).
_TWO_PART_ENDINGS = {
    "co.uk", "org.uk", "ac.uk", "gov.uk", "com.au", "net.au", "org.au", "co.nz", "co.jp",
    "co.in", "com.br", "com.mx", "com.tr", "com.pk", "net.pk", "org.pk", "com.sg", "co.za",
}

_GENERIC_SECOND_LEVEL = {
    "co", "com", "net", "org", "gov", "edu", "ac", "or", "ne", "go", "gob", "gouv", "mil", "nic",
    "ltd", "plc", "sch",
}

# Companies that send from a different domain than the one you sign in on.
_SAME_COMPANY = [
    {"microsoft.com", "live.com", "outlook.com", "microsoftonline.com", "office.com", "hotmail.com"},
    {"google.com", "youtube.com", "gmail.com"},
    {"x.com", "twitter.com"},
    {"facebook.com", "facebookmail.com", "meta.com", "instagram.com"},
    {"amazon.com", "amazon.de", "amazon.co.uk", "aws.amazon.com"},
    {"apple.com", "icloud.com"},
]

SAME_DOMAIN = 2
SAME_NAME = 1
NO_MATCH = 0


def main_domain(host: str) -> str:
    """'login.example.co.uk' -> 'example.co.uk'."""
    labels = host.lower().strip(".").split(".")
    if len(labels) <= 2:
        return ".".join(labels)
    # Country endings in two parts (co.kr, com.hk, gov.au, ...): the list above
    # names the common ones, and any "<generic word>.<country>" is treated the
    # same, so bank.co.kr and evil.co.kr never count as one site.
    two_part = ".".join(labels[-2:]) in _TWO_PART_ENDINGS or (
        len(labels[-1]) == 2 and labels[-2] in _GENERIC_SECOND_LEVEL
    )
    keep = 3 if two_part else 2
    return ".".join(labels[-keep:])


def match_level(site_host: str, sender_email: str, sender_name: str = "") -> int:
    """How well the sender fits the site: SAME_DOMAIN, SAME_NAME or NO_MATCH."""
    if not site_host or "@" not in sender_email:
        return NO_MATCH
    site = main_domain(site_host)
    sender = main_domain(sender_email.rsplit("@", 1)[1])
    if site == sender:
        return SAME_DOMAIN
    if any(site in group and sender in group for group in _SAME_COMPANY):
        return SAME_DOMAIN

    # "github" from github.com also fits githubmail.com or a sender named "GitHub".
    name = site.split(".")[0]
    if len(name) >= 4:
        squashed_domain = re.sub(r"[^a-z0-9]", "", sender.split(".")[0])
        squashed_name = re.sub(r"[^a-z0-9]", "", sender_name.lower())
        if name in squashed_domain or name in squashed_name:
            return SAME_NAME
    return NO_MATCH


def normalize_address(address: str) -> str:
    """An email address in the one form used for comparing: lower case, and
    for Gmail without the dots and the "+tag" that Gmail ignores anyway."""
    address = (address or "").strip().lower()
    if address.count("@") != 1:
        return ""
    local, domain = address.split("@")
    if domain in ("gmail.com", "googlemail.com"):
        local = local.split("+", 1)[0].replace(".", "")
        domain = "gmail.com"
    return f"{local}@{domain}"


def addresses_in(header: str) -> list[str]:
    """Every address in a To header, normalized."""
    from email.utils import getaddresses

    return [a for a in (normalize_address(address) for _, address in getaddresses([header or ""])) if a]
