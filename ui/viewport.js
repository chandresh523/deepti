import { api } from "./state.js";

// The native page view is not part of the DOM: main places it exactly over #viewport-slot. Anything that
// moves or resizes the slot (window, terminal dock, agent panel, Studio split, VIBE bar) ends up here.
const slot = document.querySelector("#viewport-slot");
let rectKey = "";

export function sendRect() {
  const r = slot.getBoundingClientRect();
  const rect = { x: r.x, y: r.y, width: r.width, height: r.height };
  const key = JSON.stringify(rect);
  if (key === rectKey) return;
  rectKey = key;
  void api.setViewport(rect);
}

/** Call after layout changes that may move the slot without resizing it (swapping sides); also settles after transitions. */
export function syncViewport() {
  requestAnimationFrame(() => { sendRect(); requestAnimationFrame(sendRect); });
}

export function initViewport() {
  new ResizeObserver(sendRect).observe(slot);
  window.addEventListener("resize", sendRect);
  sendRect();
}
