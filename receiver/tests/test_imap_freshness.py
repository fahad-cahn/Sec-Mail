"""An open IMAP connection must keep seeing new mail (Gmail needs a NOOP for that)."""

import time
import unittest
from unittest import mock

from mailcode.sources import imap


class GmailLikeConnection:
    """Shows mail that arrived after the folder was opened only once NOOP is sent, like Gmail."""

    def __init__(self, mailbox):
        self.mailbox = mailbox  # uid -> (arrived, raw email), shared with the "server"
        self.visible = set(mailbox)
        self.noops = 0
        self.untagged_responses = {}
        self.stray = []  # flag news the server slips into the next answer

    def noop(self):
        self.noops += 1
        self.visible = set(self.mailbox)
        return "OK", [b""]

    def uid(self, command, *args):
        if command == "SEARCH":
            return "OK", [b" ".join(str(uid).encode() for uid in sorted(self.visible))]
        uids = [int(uid) for uid in args[0].split(b",")]
        parts = []
        for uid in uids:
            arrived, raw = self.mailbox[uid]
            stamp = time.strftime("%d-%b-%Y %H:%M:%S +0000", time.gmtime(arrived)).encode()
            header = b'%d (UID %d INTERNALDATE "%s"' % (uid, uid, stamp)
            parts.append((header, raw) if "BODY" in args[1] else header)
        return "OK", self.stray + parts

    def logout(self):
        pass


def email(code: str) -> bytes:
    return (
        "From: Booking.com <noreply@booking.com>\r\nTo: me@example.test\r\nSubject: Your code\r\n"
        f"Content-Type: text/plain\r\n\r\nYour verification code is {code}\r\n"
    ).encode()


class FreshnessTests(unittest.TestCase):
    def test_new_mail_is_seen_while_polled_every_second(self):
        now = time.time()
        mailbox = {1: (now - 3600, email("111111"))}
        connection = GmailLikeConnection(mailbox)
        source = imap.ImapSource("test", "me@example.test", "imap.example.test")
        with mock.patch.object(imap, "connect", return_value=connection), \
             mock.patch.object(imap, "_all_mail", return_value="INBOX"), \
             mock.patch.object(source, "_password", return_value="x"):
            connection.select = lambda *a, **k: ("OK", [b"1"])
            self.assertEqual(source.recent(now - 600), [])
            mailbox[2] = (time.time(), email("222222"))  # the code arrives while the page waits
            found = source.recent(now - 600)
        self.assertEqual(len(found), 1, "a new email was not seen by the open connection")
        self.assertGreaterEqual(connection.noops, 1)

    def test_flag_news_does_not_hide_a_new_email(self):
        now = time.time()
        mailbox = {1: (now - 3600, email("111111"))}
        connection = GmailLikeConnection(mailbox)
        source = imap.ImapSource("test", "me@example.test", "imap.example.test")
        with mock.patch.object(imap, "connect", return_value=connection), \
             mock.patch.object(imap, "_all_mail", return_value="INBOX"), \
             mock.patch.object(source, "_password", return_value="x"):
            connection.select = lambda *a, **k: ("OK", [b"1"])
            source.recent(now - 600)
            mailbox[2] = (time.time(), email("222222"))
            connection.stray = [b"1 (FLAGS (\\Seen))"]  # the user read an old email on their phone
            found = source.recent(now - 600)
        self.assertEqual(len(found), 1)

    def test_an_old_connection_is_opened_afresh(self):
        source = imap.ImapSource("test", "me@example.test", "imap.example.test")
        first, second = mock.MagicMock(), mock.MagicMock()
        with mock.patch.object(imap, "connect", side_effect=[first, second]), \
             mock.patch.object(imap, "_all_mail", return_value="INBOX"), \
             mock.patch.object(source, "_password", return_value="x"):
            self.assertIs(source._open(), first)
            source._opened_at -= imap.MAX_CONNECTION_AGE + 1
            self.assertIs(source._open(), second)
        first.logout.assert_called_once()


if __name__ == "__main__":
    unittest.main()
