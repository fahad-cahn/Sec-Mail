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
  :root {
    color-scheme: light dark;
    --bg: light-dark(#ffffff, #0c0c0e); --sunken: light-dark(#f4f4f5, #1b1b1f); --line: light-dark(#cfcfd5, #3d3d45);
    --text: light-dark(#111113, #f5f5f6); --muted: light-dark(#64646d, #a0a0aa); --good: light-dark(#0b7a4b, #56d6a0); --good-soft: light-dark(#e3f6ee, #11291f);
    --spring: linear(0, 0.058, 0.189, 0.348, 0.505, 0.644, 0.759, 0.849, 0.915, 0.96, 0.99, 1.007, 1.016, 1.02, 1.017, 1.011, 1.006, 1.002, 1);
    --bounce: linear(0, 0.072, 0.246, 0.465, 0.685, 0.877, 1.024, 1.12, 1.168, 1.179, 1.162, 1.128, 1.088, 1.05, 1.016, 0.992, 0.976, 0.969, 0.972, 0.985, 0.998, 1.005, 1.006, 1.002, 1);
  }
  * { box-sizing: border-box; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: var(--bg); color: var(--text); overflow-x: hidden;
         font: 16px/1.55 Figtree, "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif; }
  main { width: min(520px, calc(100vw - 40px)); padding: 40px 0; text-align: center; }
  main > * { animation: rise .9s var(--spring) backwards; }
  main > :nth-child(3) { animation-delay: 70ms; } main > :nth-child(4) { animation-delay: 140ms; } main > :nth-child(n+5) { animation-delay: 210ms; }
  .mark { width: 52px; height: 52px; fill: none; stroke: #fff; stroke-width: 2.5; stroke-linecap: round; stroke-linejoin: round; }
  .mark rect { fill: light-dark(#111113, #2a2a30); }
  .flap { d: path("M6.4 7.4 12 13.4 17.6 7.4"); animation: flap 1.7s var(--spring) infinite alternate; }
  .done .flap { animation: none; }
  .tag { display: block; margin-top: 26px; color: var(--muted); font-size: 14px; }
  h1 { margin: 8px 0 14px; font: 600 clamp(36px, 7vw, 52px)/1.02 Figtree, "Segoe UI Variable Display", "Segoe UI", sans-serif; letter-spacing: -0.035em; text-wrap: balance; }
  p { margin: 0 auto; max-width: 42ch; color: var(--muted); }
  .boxes { display: flex; justify-content: center; gap: 9px; margin: 34px 0 26px; }
  .boxes input { width: 62px; min-width: 0; height: 76px; padding: 0; border: 1px solid var(--line); border-radius: 18px; background: none; color: var(--text);
                 font: 500 32px Figtree, "Segoe UI Variable Display", "Segoe UI", sans-serif; text-align: center; transition: background .4s, border-color .4s, color .4s; }
  .boxes input:focus { outline: 0; border-color: var(--text); box-shadow: 0 0 0 4px rgb(58 160 255 / .18); }
  .done .boxes input { border-color: transparent; color: var(--good); background: var(--good-soft); animation: hop .7s var(--spring) calc(var(--i) * 60ms); }
  #result { min-height: 78px; }
  #result strong { display: block; margin-bottom: 4px; font-size: 26px; letter-spacing: -0.03em; color: var(--text); animation: rise .8s var(--bounce); }
  small { display: block; margin-top: 26px; color: var(--muted); font-size: 14px; }
  .done small { visibility: hidden; }
  .bit { position: fixed; left: 50%; top: 45%; width: 10px; height: 6px; animation: burst 1.6s cubic-bezier(.12,.7,.4,1) forwards; pointer-events: none; }
  @keyframes rise { from { opacity: 0; transform: translateY(16px); } }
  @keyframes hop { 35% { transform: translateY(-12px); } }
  @keyframes flap { from { d: path("M6.4 7.4 12 13.4 17.6 7.4"); } to { d: path("M6.4 7.4 12 4.6 17.6 7.4"); } }
  @keyframes burst { to { transform: translate(var(--dx), var(--dy)) rotate(var(--turn)); opacity: 0; } }
  @media (prefers-reduced-motion: reduce) { * { animation: none !important; transition: none !important; } .bit { display: none; } }
</style>
</head>
<body>
<main>
  <svg class="mark" viewBox="0 0 24 24" aria-hidden="true"><defs><linearGradient id="light" gradientUnits="userSpaceOnUse" x1="5.2" y1="0" x2="18.8" y2="0"><stop stop-color="#8b6cff"/><stop offset=".5" stop-color="#3aa0ff"/><stop offset="1" stop-color="#2bd6b4"/></linearGradient></defs><rect width="24" height="24" rx="6.5" stroke="none"/><path class="flap" stroke="url(#light)" d="M6.4 7.4 12 13.4 17.6 7.4"/><path d="M6.4 17.3V7.4M17.6 17.3V7.4"/></svg>
  <span class="tag">Practice sign-in. Nothing here is real.</span>
  <h1>Enter your verification code</h1>
  <p>We sent a verification code to your email. Mailcode should type it in for you within a few seconds.</p>
  <form class="boxes" autocomplete="off" onsubmit="return false">
    <input maxlength="1" inputmode="numeric" aria-label="Digit 1"><input maxlength="1" inputmode="numeric" aria-label="Digit 2">
    <input maxlength="1" inputmode="numeric" aria-label="Digit 3"><input maxlength="1" inputmode="numeric" aria-label="Digit 4">
    <input maxlength="1" inputmode="numeric" aria-label="Digit 5"><input maxlength="1" inputmode="numeric" aria-label="Digit 6">
  </form>
  <div id="result"><p>Waiting for the code&hellip;</p></div>
  <small>Nothing happening? Click the black Mailcode button next to the boxes, or the Mailcode icon in the toolbar.</small>
</main>
<script>
  const expected = "__CODE__";
  const boxes = [...document.querySelectorAll(".boxes input")];
  const check = () => {
    const typed = boxes.map((box) => box.value).join("");
    const main = document.querySelector("main");
    if (typed !== expected || main.classList.contains("done")) return;
    main.classList.add("done");
    const colours = ["#8b6cff", "#3aa0ff", "#2bd6b4", "#ffb86b", "#ff7eb6"];
    for (let i = 0; i < 60; i++) {
      const bit = document.createElement("span");
      const angle = Math.random() * Math.PI * 2, far = 120 + Math.random() * 340;
      bit.className = "bit";
      bit.style.cssText = `background:${colours[i % 5]};--dx:${Math.cos(angle) * far}px;--dy:${Math.sin(angle) * far + 120}px;--turn:${Math.random() * 900}deg`;
      bit.addEventListener("animationend", () => bit.remove());
      document.body.append(bit);
    }
    document.getElementById("result").innerHTML =
      "<strong>It worked.</strong><p>That is all Mailcode does: on a real sign-in page the code from your inbox lands here the same way. You can close this tab.</p>";
  };
  boxes.forEach((box, i) => {
    box.style.setProperty("--i", i);
    box.addEventListener("input", check);
  });
  setInterval(check, 500);
</script>
</body>
</html>
"""


def page(code: str) -> bytes:
    return PAGE.replace("__CODE__", code).encode("utf-8")
