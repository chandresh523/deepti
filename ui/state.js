export const api = window.agentBrowser;

export const state = {
  tabs: [],
  activeId: null,
  heatmap: new Set(),
};

export const active = () => state.tabs.find((t) => t.id === state.activeId) ?? null;

/** Tiny DOM builder; only ever assigns textContent, never innerHTML. */
export function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

const msg = document.querySelector("#st-msg");
let msgTimer = 0;
export function say(text, ms = 4200) {
  msg.textContent = text;
  msg.classList.remove("flash");
  void msg.offsetWidth;
  msg.classList.add("flash");
  clearTimeout(msgTimer);
  msgTimer = setTimeout(() => { msg.textContent = ""; }, ms);
}

export function mb(bytes) {
  return bytes ? `${Math.round(bytes / 1048576)} MB` : "—";
}

export async function guarded(fn) {
  try {
    return await fn();
  } catch (error) {
    say(String(error?.message ?? error).replace(/^Error invoking remote method '[^']+': (Error: )?/u, ""));
    return undefined;
  }
}
