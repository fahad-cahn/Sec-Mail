// Movement shared by Mailcode's own pages. The curves themselves are in
// style.css; this file is for what needs the pointer or a measurement.
// Nothing here is needed for a page to work, and all of it stays still for
// people who asked their computer for less motion.

const still = matchMedia("(prefers-reduced-motion: reduce)");

// A heading that comes into focus one word at a time. The text stays the same
// for screen readers and for copying.
export function words(element, text = element.textContent) {
  const parts = text.trim().split(/\s+/);
  element.replaceChildren(
    ...parts.flatMap((part, i) => {
      const span = document.createElement("span");
      span.className = "word";
      span.style.setProperty("--i", i);
      span.textContent = part;
      return i ? [" ", span] : [span];
    }),
  );
}

// Tells `container` where its chosen child is, so its marker can slide there.
// The first time it is simply put in place.
export function slideTo(container, child) {
  if (!child?.offsetWidth) return;
  const placed = container.style.getPropertyValue("--slide-w");
  container.classList.toggle("sliding", Boolean(placed));
  container.style.setProperty("--slide-x", `${child.offsetLeft}px`);
  container.style.setProperty("--slide-w", `${child.offsetWidth}px`);
}

// A row that closes up before it is taken away.
export async function collapse(row) {
  if (still.matches) return;
  row.style.overflow = "hidden";
  await row.animate(
    [
      { height: `${row.offsetHeight}px`, minHeight: 0, opacity: 1 },
      { height: 0, minHeight: 0, paddingBlock: 0, opacity: 0, transform: "translateX(24px)" },
    ],
    { duration: 320, easing: "cubic-bezier(0.22, 1, 0.36, 1)", fill: "forwards" },
  ).finished;
}

// Runs `change`, which switches the theme, and opens the new look as a circle from `button`.
export async function openTheme(button, change) {
  if (still.matches || !document.startViewTransition) return change();
  const box = button.getBoundingClientRect();
  const root = document.documentElement;
  root.style.setProperty("--cx", `${box.left + box.width / 2}px`);
  root.style.setProperty("--cy", `${box.top + box.height / 2}px`);
  root.classList.add("theming");
  await document.startViewTransition(change).finished.catch(() => {});
  root.classList.remove("theming");
}

// A short burst of paper in the colours of the light.
export function confetti(x = innerWidth / 2, y = innerHeight * 0.4) {
  if (still.matches) return;
  const canvas = document.createElement("canvas");
  canvas.className = "confetti";
  const scale = devicePixelRatio;
  canvas.width = innerWidth * scale;
  canvas.height = innerHeight * scale;
  document.body.append(canvas);
  const pen = canvas.getContext("2d");
  pen.scale(scale, scale);
  const colours = ["#8b6cff", "#3aa0ff", "#2bd6b4", "#ffb86b", "#ff7eb6"];
  const bits = Array.from({ length: 90 }, (_, i) => {
    const angle = Math.random() * Math.PI * 2;
    const speed = 4 + Math.random() * 11;
    return { x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 5, turn: Math.random() * 6, spin: (Math.random() - 0.5) * 0.3, size: 5 + Math.random() * 6, colour: colours[i % 5] };
  });
  const began = performance.now();
  let last = began;
  requestAnimationFrame(function frame(now) {
    const step = Math.min(3, Math.max(0, now - last) / 16.7);
    last = now;
    const age = (now - began) / 1900;
    if (age >= 1) return canvas.remove();
    pen.clearRect(0, 0, innerWidth, innerHeight);
    pen.globalAlpha = Math.min(1, (1 - age) * 2.5);
    for (const bit of bits) {
      bit.vx *= 0.97 ** step;
      bit.vy = bit.vy * 0.97 ** step + 0.32 * step;
      bit.x += bit.vx * step;
      bit.y += bit.vy * step;
      bit.turn += bit.spin * step;
      pen.save();
      pen.translate(bit.x, bit.y);
      pen.rotate(bit.turn);
      pen.fillStyle = bit.colour;
      pen.fillRect(-bit.size / 2, -bit.size / 4, bit.size, (bit.size / 2) * Math.abs(Math.cos(bit.turn * 2)) + 1);
      pen.restore();
    }
    requestAnimationFrame(frame);
  });
}

// ---- What follows the pointer ----------------------------------------------------

// The glow on [data-spot], the pull of a main button, and the tilt of [data-tilt].
let pulled = null;
document.addEventListener("pointermove", (event) => {
  if (still.matches || event.pointerType === "touch") return;
  const spot = event.target.closest?.("[data-spot]");
  if (spot) {
    const box = spot.getBoundingClientRect();
    spot.style.setProperty("--x", `${event.clientX - box.left}px`);
    spot.style.setProperty("--y", `${event.clientY - box.top}px`);
  }
  const button = event.target.closest?.("button.primary:not(:disabled)");
  if (pulled && pulled !== button) pulled.style.translate = "";
  pulled = button;
  if (button) {
    const box = button.getBoundingClientRect();
    const pull = (at, from, size) => Math.max(-1, Math.min(1, (at - from - size / 2) / (size / 2)));
    button.style.translate = `${pull(event.clientX, box.left, box.width) * 4}px ${pull(event.clientY, box.top, box.height) * 3}px`;
  }
  for (const scene of document.querySelectorAll("[data-tilt]")) {
    scene.style.setProperty("--tilt-y", `${(event.clientX / innerWidth - 0.5) * 22}deg`);
    scene.style.setProperty("--tilt-x", `${(0.5 - event.clientY / innerHeight) * 16}deg`);
  }
});
document.documentElement.addEventListener("pointerleave", () => {
  if (pulled) pulled.style.translate = "";
  pulled = null;
});

document.addEventListener("pointerdown", (event) => {
  const button = event.target.closest?.("button:not(:disabled):not(.cells)");
  if (!button || still.matches) return;
  const box = button.getBoundingClientRect();
  const ring = document.createElement("span");
  ring.className = "ripple";
  ring.style.left = `${event.clientX - box.left}px`;
  ring.style.top = `${event.clientY - box.top}px`;
  ring.addEventListener("animationend", () => ring.remove());
  button.append(ring);
});
