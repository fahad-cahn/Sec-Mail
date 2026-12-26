"""Turn a raw email (as it sits in a file or comes over IMAP) into the parts Sec-Mail uses."""

import email
import email.policy
from email.utils import parseaddr

from mailcode.extract import read_html, text_links
from mailcode.match import addresses_in


def parse_email(raw: bytes) -> dict:
    """Sender, subject, readable text and links of one raw email."""
    parsed = email.message_from_bytes(raw, policy=email.policy.default)
    plain = parsed.get_body(preferencelist=("plain",))
    html = parsed.get_body(preferencelist=("html",))
    text, links = "", []
    if html is not None:
        try:
            html_text, links = read_html(html.get_content())
        except (LookupError, ValueError):  # an encoding Python does not know
            html_text = ""
        text = html_text
    if plain is not None:
        try:
            plain_text = plain.get_content()
        except (LookupError, ValueError):
            plain_text = ""
        text = f"{plain_text}\n{text}" if text else plain_text
        if not links:
            links = text_links(plain_text)
    sender_name, sender_email = parseaddr(str(parsed.get("from", "")))
    return {
        "sender_name": sender_name,
        "sender_email": sender_email.lower(),
        "subject": str(parsed.get("subject", "")),
        "text": text,
        "links": links,
        "to": addresses_in(str(parsed.get("to", ""))),
    }
