"""The practice page: a pretend sign-in that shows a new user Mailcode working.

Opening it makes the service invent a code and a pretend email carrying it,
as if this page had just sent it. The extension then finds and fills that code
exactly as it would a real one. Nothing leaves the computer.
"""

PAGE = """<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Mailcode practice sign-in</title>
<style>
  :root { color-scheme: light dark; --bg: #f6f6f7; --card: #fff; --line: #d0d0d6; --text: #121214; --muted: #5f6068; --brand: #d7263d; --good: #0f7a3d; --good-soft: #e0f5e8; }
  @media (prefers-color-scheme: dark) { :root { --bg: #0e0e10; --card: #17171a; --line: #38383f; --text: #f3f3f5; --muted: #a2a3ad; --brand: #df3349; --good: #5fd28c; --good-soft: #12301e; } }
  * { box-sizing: border-box; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: var(--bg); color: var(--text);
         font: 15px/1.5 "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif; }
  main { width: min(440px, calc(100vw - 32px)); padding: 32px; border: 1px solid var(--line); border-radius: 20px; background: var(--card); }
  .tag { display: inline-block; padding: 3px 10px; border-radius: 999px; background: var(--good-soft); color: var(--good); font-size: 12px; font-weight: 600; }
  h1 { margin: 14px 0 6px; font: 600 24px "Segoe UI Variable Display", "Segoe UI", sans-serif; letter-spacing: -0.02em; }
  p { margin: 0; color: var(--muted); }
  .boxes { display: flex; gap: 8px; margin: 24px 0 18px; }
  .boxes input { width: 100%; height: 58px; border: 1px solid var(--line); border-radius: 12px; background: var(--card); color: var(--text);
                 font: 600 24px "Cascadia Code", Consolas, monospace; text-align: center; }
  .boxes input:focus { outline: 2px solid var(--brand); outline-offset: 1px; }
  .done .boxes input { border-color: var(--good); color: var(--good); background: var(--good-soft); }
  #result { min-height: 48px; }
  #result strong { color: var(--good); font-size: 17px; }
  small { display: block; margin-top: 18px; color: var(--muted); }
</style>
</head>
<body>
<main>
  <span class="tag">Practice &middot; nothing here is real</span>
  <h1>Enter your verification code</h1>
  <p>We sent a verification code to your email. Mailcode should type it in for you within a few seconds.</p>
  <form class="boxes" autocomplete="off" onsubmit="return false">
    <input maxlength="1" inputmode="numeric" aria-label="Digit 1"><input maxlength="1" inputmode="numeric" aria-label="Digit 2">
    <input maxlength="1" inputmode="numeric" aria-label="Digit 3"><input maxlength="1" inputmode="numeric" aria-label="Digit 4">
    <input maxlength="1" inputmode="numeric" aria-label="Digit 5"><input maxlength="1" inputmode="numeric" aria-label="Digit 6">
  </form>
  <div id="result"><p>Waiting for the code&hellip;</p></div>
  <small>Nothing happening? Click the red Mailcode button next to the boxes, or the Mailcode icon in the toolbar.</small>
</main>
<script>
  const expected = "__CODE__";
  const boxes = [...document.querySelectorAll(".boxes input")];
  const check = () => {
    const typed = boxes.map((box) => box.value).join("");
    if (typed !== expected) return;
    document.querySelector("main").classList.add("done");
    document.getElementById("result").innerHTML =
      "<strong>It worked.</strong><p>That is all Mailcode does: on a real sign-in page the code from your inbox lands here the same way. You can close this tab.</p>";
  };
  for (const box of boxes) box.addEventListener("input", check);
  setInterval(check, 500);
</script>
</body>
</html>
"""


def page(code: str) -> bytes:
    return PAGE.replace("__CODE__", code).encode("utf-8")
