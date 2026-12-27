"""Run from the receiver folder:  .venv\\Scripts\\python -m unittest discover tests"""

import unittest

from mailcode.extract import find_code, find_link, html_to_text, read_html, text_links
from mailcode.match import NO_MATCH, SAME_DOMAIN, SAME_NAME, main_domain, match_level


class FindCode(unittest.TestCase):
    def check(self, expected, subject, body):
        self.assertEqual(find_code(subject, body), expected)

    def test_plain_sentence(self):
        self.check("482913", "Sign in", "Your verification code is 482913. It expires in 10 minutes.")

    def test_code_in_subject(self):
        self.check("771204", "771204 is your Example code", "Enter it to continue. Sent 2026.")

    def test_code_on_its_own_line(self):
        body = "Hi,\nEnter this code to finish signing in:\n\n905311\n\nIf this wasn't you, ignore this.\n© 2026 Example Inc."
        self.check("905311", "Your login code", body)

    def test_split_code(self):
        self.check("123456", "Security code", "Your security code: 123 456")
        self.check("123456", "Security code", "Your security code: 123-456")

    def test_google_prefix(self):
        self.check("553201", "Google verification", "G-553201 is your Google verification code.")

    def test_four_digit_pin(self):
        self.check("4071", "Your PIN", "Use PIN 4071 to confirm your sign-in.")

    def test_letters_and_digits(self):
        self.check("K7QX2M", "Confirm your email", "Your confirmation code: K7QX2M\nThanks!")

    def test_letters_only_code_in_subject(self):
        body = (
            "Verify email and sign in\nThis is your unique code – use it to securely sign in.\nMQXMGD\n"
            "This code can only be used once and expires after 10 minutes.\n"
            "Copyright © 1996–2026 Example. Oosterdokskade 163, 1011 DL Amsterdam"
        )
        self.check("MQXMGD", "Example – MQXMGD is your verification code", body)

    def test_letters_only_code_alone_on_a_line(self):
        body = "Hi,\nUse this code to sign in to your account.\n\n   KQZTRW\n\nIt expires in 10 minutes."
        self.check("KQZTRW", "Sign in to Example", body)

    def test_hyphenated_code(self):
        body = "Confirm your email address\nYour confirmation code is below.\n\nXP4-9TB\n\nThanks"
        self.check("XP49TB", "Example confirmation code: XP4-9TB", body)

    def test_capital_words_are_not_codes(self):
        body = "IMPORTANT\nWe changed our terms. Use the promo code at checkout.\nTHANKS\nEXAMPLE"
        self.check(None, "News from Example", body)
        body = "Your code expires soon.\n" + "Other text here. " * 30 + "\nNEWSLETTER\nSUMMER"
        self.check(None, "Hello", body)

    def test_letters_only_code_after_colon(self):
        self.check("QWZKPL", "Sign in", "Hello,\nYour login code: QWZKPL\nIt expires soon.")
        self.check(None, "Sign in", "The code below is needed. PLEASE do not share your code WITH anyone.")

    def test_number_in_subject_code_word_in_body(self):
        self.check("229731", "Use 229731 to sign in", "This code expires in 5 minutes. Did you sign in?")
        self.check(None, "Order 4821377 shipped", "Use promo code at checkout next time.")

    def test_german_and_english_together(self):
        body = (
            "Bitte verwenden Sie den unten stehenden Code.\n\nIhr Bestätigungscode: 216232\n\n"
            "Der Code läuft in 20 Minuten ab.\n\nYour confirmation code: 216232\n\nThe code will expire in 20 minutes."
        )
        self.check("216232", "Auslandsportal: Ihr Bestätigungscode / Your confirmation code", body)

    def test_german(self):
        self.check("660182", "Ihr Bestätigungscode", "Ihr Bestätigungscode lautet 660182. Er ist 15 Minuten gültig.")

    def test_html_email(self):
        html = (
            "<html><head><style>.a{width:600px}</style><title>Code 111111</title></head><body>"
            "<p>Use the code below to sign in.</p><div><b>338 271</b></div>"
            "<p>Call us on +1 800 555 0199.</p><a href='https://x.test/v/998877'>Open</a></body></html>"
        )
        self.check("338271", "Sign-in code", html_to_text(html))

    def test_ignores_year_and_phone(self):
        body = "Your code is 918273.\nNeed help? Call 555-123-4567.\n© 2025 Example, 1600 Main Street"
        self.check("918273", "Verify", body)

    def test_ignores_code_inside_link(self):
        self.check("246810", "Code", "Open https://example.com/verify/135790 or type the code 246810.")

    def test_no_code_in_ordinary_mail(self):
        self.check(None, "Your order has shipped", "Order number 48213 is on its way. Total 1299 USD.")
        self.check(None, "Lunch on Friday?", "Does 1230 work for you? My number is 5551234.")

    def test_promo_and_zip_codes_are_not_sign_in_codes(self):
        self.check(None, "Sale!", "Use promo code 55555 at checkout. Zip code 90210 gets free delivery.")

    def test_newsletter_that_mentions_code(self):
        body = "We open-sourced our code this week.\n" + "Lots of other news. " * 40 + "\nRead by 250000 people."
        self.check(None, "Weekly news", body)


class LessCommonStyles(unittest.TestCase):
    def test_groups_joined_by_hyphens_are_read_whole(self):
        for shown in ["ABCDE-FGHIJ", "ABCD-EFGH", "AB12-CD34", "ABC-123", "AB12-3456", "A1B2-C3D4-E5F6", "a1b2-c3d4", "12345-67890"]:
            code = shown.replace("-", "")
            for body in [f"Your verification code is {shown}.", f"Your verification code:\n{shown}\nThanks"]:
                self.assertEqual(find_code("Your code", body), code, body)
            self.assertEqual(find_code(f"Your code: {shown}", "It expires soon."), code, shown)
        self.assertEqual(find_code("Sign in", "Enter code ABC-123 to continue"), "ABC123")
        self.assertEqual(find_code("AB12-CD34 is your verification code", "Hello"), "AB12CD34")

    def test_never_half_a_code(self):
        for body in ["Use AB12-3456 as the code", "The code 12345-67890 is needed", "Use ABCD-1234 as the code", "Your password: ABCDE-FGHIJ"]:
            self.assertIn(find_code("Sign in", body), (None, "AB123456", "ABCD1234", "1234567890", "ABCDEFGHIJ"), body)

    def test_small_and_mixed_letters(self):
        for code in ["a1b2c3", "aB3xY9", "x7k2p9", "ab1234"]:
            self.assertEqual(find_code("Your code", f"Your verification code is {code}. Thanks"), code)
            self.assertEqual(find_code("Your code", f"Your verification code:\n{code}\n"), code)
        self.assertEqual(find_code("Sign in", "Use the code below to sign in.\n\nx7k2p9\n\nThanks"), "x7k2p9")

    def test_one_character_at_a_time(self):
        for shown in ["1 2 3 4", "4 8 2 9", "1-2-3-4-5-6", "A B C 1 2 3", "4 8 2 9 1 3 7 5"]:
            code = shown.replace(" ", "").replace("-", "")
            self.assertEqual(find_code("Your code", f"Your verification code is:\n{shown}\n"), code)
        self.assertEqual(find_code("Sign in", "Enter this code to sign in\n\n4 8 2 9\n"), "4829")

    def test_four_characters_and_nine_digits(self):
        self.assertEqual(find_code("Your code", "Your code is: A1B2"), "A1B2")
        self.assertEqual(find_code("Your code", "Your verification code:\n123456789\n"), "123456789")

    def test_ordinary_mail_has_no_code(self):
        for subject, body in [
            ("Hello", "Your code is ready and we will send it soon."),
            ("Hello", "Your code is: valid for 10minutes only"),
            ("Your account", "Your password was changed.\nUsername:\njohn99\nBye"),
            ("Verify", "Verify your address.\n1 2 3 4\nNext page"),
            ("Trip", "Your booking code: ab12cd\nHave a nice flight"),
            ("Problem", "It stopped with error code: x80f12 yesterday"),
            ("Sale", "Use code SAVE-2026 at checkout for 20% off"),
            ("Shop news", "Your discount is here. Code: a1b2c3"),
            ("Order", "Verify your order number:\n123456789\nThanks"),
            ("Password reset", "Verify it was you, or call us:\n555-123-4567\nThanks"),
            ("Read this", "Our code follows COVID-19 rules and is up-to-date"),
            ("Password", "Never share your password.\nWELL-KNOWN advice from html5 fans"),
        ]:
            self.assertIsNone(find_code(subject, body), body)


class OtherLanguages(unittest.TestCase):
    def test_codes(self):
        for subject, body in [
            ("Tu código", "Tu código de verificación es 482913. Caduca en 10 minutos."),
            ("Votre code", "Votre code de vérification est 482913."),
            ("O seu código", "O seu código de verificação é 482913."),
            ("Il tuo codice", "Il tuo codice di verifica è 482913."),
            ("Je code", "Je verificatiecode is 482913."),
            ("Doğrulama", "Doğrulama kodunuz: 482913"),
            ("Logowanie", "Twój kod weryfikacyjny to 482913."),
            ("Вход", "Ваш код подтверждения: 482913. Никому его не сообщайте."),
            ("رمز التحقق", "رمز التحقق الخاص بك هو 482913"),
            ("رمز التحقق", "رمز التحقق الخاص بك هو\n٤٨٢٩١٣"),
            ("認証コード", "認証コードは482913です。10分以内に入力してください。"),
            ("ログイン", "認証番号\n482913\n© 2026年"),
            ("验证码", "您的验证码是482913，10分钟内有效。"),
            ("登入", "您的驗證碼為：482913"),
            ("인증", "인증번호는 482913입니다. 10분 안에 입력하세요."),
        ]:
            self.assertEqual(find_code(subject, body), "482913", body)

    def test_ordinary_mail_has_no_code(self):
        for subject, body in [
            ("Oferta", "Usa el código promocional 55555. Código postal 28013."),
            ("Votre commande", "Commande 4821377 expédiée. Code postal 75001."),
            ("Скидки", "Промокод 55555 действует до пятницы."),
            ("セール", "クーポンコード55555で割引。2026年まで。3000円以上"),
            ("促销", "优惠码55555，满3000元可用。"),
            ("할인", "쿠폰 코드 55555, 30000원 이상 구매 시"),
            ("طلبك", "رقم الطلب 4821377 في الطريق"),
        ]:
            self.assertIsNone(find_code(subject, body), body)


class FindLink(unittest.TestCase):
    def test_links_in_other_languages(self):
        for label, kind in [("Verificar correo", "verify"), ("Se connecter", "signin"), ("Подтвердить почту", "verify"), ("ログイン", "signin"), ("验证邮箱", "verify")]:
            html = f"<a href='https://example.com/baja'>Darse de baja</a><a href='https://example.com/x'>{label}</a>"
            self.assertEqual(find_link("Hola", read_html(html)[1]), ("https://example.com/x", kind))

    def test_html_sign_in_button(self):
        html = (
            "<p>Click the button to sign in to Example.</p>"
            "<a href='https://example.com/help'>Help centre</a>"
            "<a href='https://example.com/auth/magic?t=abc123'><b>Sign in</b> to Example</a>"
            "<a href='https://example.com/unsub'>Unsubscribe</a>"
        )
        _, links = read_html(html)
        self.assertEqual(find_link("Your sign-in link", links), ("https://example.com/auth/magic?t=abc123", "signin"))

    def test_plain_text_link(self):
        text = "Hello,\nConfirm your email address:\nhttps://example.com/confirm/xyz.\n\nThanks"
        self.assertEqual(find_link("Welcome", text_links(text)), ("https://example.com/confirm/xyz", "verify"))

    def test_verify_button(self):
        html = (
            "<p>Thanks for signing up. Please verify your email address.</p>"
            "<a href='https://example.com/'>Example</a>"
            "<a href='https://example.com/e/verify?token=abc'>Verify email address</a>"
            "<a href='https://example.com/help'>Contact support</a>"
        )
        self.assertEqual(find_link("Welcome to Example", read_html(html)[1]), ("https://example.com/e/verify?token=abc", "verify"))

    def test_button_that_only_says_click_here(self):
        html = (
            "<a href='https://example.com/home'>Example</a>"
            "<a href='https://mail.example.com/account/confirm/9f2c'>Click here</a>"
        )
        links = read_html(html)[1]
        self.assertEqual(find_link("Please confirm your email", links), ("https://mail.example.com/account/confirm/9f2c", "verify"))
        self.assertIsNone(find_link("Our summer sale", links))

    def test_german_verify_link(self):
        html = "<a href='https://example.de/aktivieren/1'>E-Mail-Adresse bestätigen</a>"
        self.assertEqual(find_link("Willkommen", read_html(html)[1]), ("https://example.de/aktivieren/1", "verify"))

    def test_password_link(self):
        for subject, label, address in [
            ("Set your Raycast password", "Set password", "https://example.com/x"),
            ("Reset your password", "Reset Password", "https://example.com/x"),
            ("Reset your Example account", "Choose a new password", "https://example.com/x"),
            ("Password reset request", "Click here", "https://example.com/account/reset?token=abc"),
            ("Change your password", "Change password", "https://example.com/x"),
            ("Password change request", "Change my password", "https://example.com/x"),
            ("Recover your account", "Reset password", "https://example.com/x"),
            ("Finish setting up your account", "Set your password", "https://example.com/x"),
            ("Passwort zurücksetzen", "Neues Passwort festlegen", "https://example.com/x"),
            ("Restablece tu contraseña", "Restablecer contraseña", "https://example.com/x"),
        ]:
            html = (
                "<a href='https://example.com/login'>Log in</a><a href='https://example.com/h'>Password help</a>"
                f"<a href='{address}'>{label}</a><a href='https://example.com/no'>I didn't request a password reset</a>"
            )
            self.assertEqual(find_link(subject, read_html(html)[1]), (address, "password"), subject)

    def test_no_password_link_in_other_emails(self):
        html = "<a href='https://example.com/reset'>Reset your password</a>"
        for subject in [
            "Your password was changed", "Your password has been updated", "Password changed", "Your password was recently changed",
            "New sign-in to your account", "Weekly news", "Ihr Passwort wurde geändert",
        ]:
            self.assertIsNone(find_link(subject, read_html(html)[1]), subject)

    def test_ignores_other_links(self):
        html = (
            "<a href='https://shop.test/sale'>Shop the sale</a>"
            "<a href='https://shop.test/reset'>Reset your password</a>"
            "<a href='http://shop.test/login'>Log in</a>"
            "<a href='https://shop.test/x'>If this wasn't you, sign in and secure your account</a>"
        )
        self.assertIsNone(find_link("News", read_html(html)[1]))


class MatchSite(unittest.TestCase):
    def test_main_domain(self):
        self.assertEqual(main_domain("login.example.co.uk"), "example.co.uk")
        self.assertEqual(main_domain("a.b.example.com"), "example.com")

    def test_levels(self):
        self.assertEqual(match_level("github.com", "noreply@github.com"), SAME_DOMAIN)
        self.assertEqual(match_level("login.live.com", "no-reply@accountprotection.microsoft.com"), SAME_DOMAIN)
        self.assertEqual(match_level("app.example.com", "hello@examplemail.com"), SAME_NAME)
        self.assertEqual(match_level("app.example.com", "x@mailer.net", "Example Team"), SAME_NAME)
        self.assertEqual(match_level("evil.test", "noreply@github.com", "GitHub"), NO_MATCH)


if __name__ == "__main__":
    unittest.main()
