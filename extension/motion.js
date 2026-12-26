// Movement shared by Sec-Mail's own pages. The curves themselves are in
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

// ---- What follows the pointer ----------------------------------------------------

// The pull of a main button, and the tilt of [data-tilt].
let pulled = null;
document.addEventListener("pointermove", (event) => {
  if (still.matches || event.pointerType === "touch") return;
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

// The picture of an email and its code plays again on a click.
const stage = document.getElementById("stage");
stage?.addEventListener("click", () => {
  stage.classList.remove("play");
  void stage.offsetWidth;
  stage.classList.add("play");
});
