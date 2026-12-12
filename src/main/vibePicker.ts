import type { BrowserView } from "electron";
import type { PickedElement } from "../domain/vibe";
import type { Tab } from "./tabTypes";

/**
 * Click-to-Edit: a hover/click element picker injected into the page the person is looking at.
 *
 * It runs in a CDP isolated world, so the page's own scripts can neither see nor tamper with it, and it only
 * reacts to real (trusted) mouse events. It never talks to the renderer: the main process polls the isolated
 * world for the answer, so nothing page-controlled reaches the chrome except the picked element's description,
 * which is treated as untrusted data downstream.
 */

const WORLD = "agent-browser-picker";
const POLL_MS = 120;
const TIMEOUT_MS = 120_000;

export const PICKER_SCRIPT = `(() => {
  const KEY = Symbol.for("agent-browser.picker");
  if (globalThis[KEY]) globalThis[KEY].stop();
  const doc = document;
  const box = doc.createElement("div");
  const tag = doc.createElement("div");
  const css = (el, rules) => { el.style.cssText = rules; };
  css(box, "all:initial;position:fixed;z-index:2147483647;pointer-events:none;border:2px solid #ff3b30;background:rgba(255,59,48,.12);box-shadow:0 0 0 99999px rgba(0,0,0,.18);border-radius:3px;transition:all 60ms linear;display:none");
  css(tag, "all:initial;position:fixed;z-index:2147483647;pointer-events:none;font:600 11px/1.2 ui-monospace,Menlo,monospace;color:#fff;background:#ff3b30;padding:3px 6px;border-radius:3px;display:none;max-width:60vw;white-space:nowrap;overflow:hidden;text-overflow:ellipsis");
  const state = { hover: null, picked: null, cancelled: false, done: false };
  const mine = (el) => el === box || el === tag;
  const target = (x, y) => {
    let el = doc.elementFromPoint(x, y);
    while (el && el.shadowRoot && el.shadowRoot.elementFromPoint) {
      const inner = el.shadowRoot.elementFromPoint(x, y);
      if (!inner || inner === el) break;
      el = inner;
    }
    return el && !mine(el) && el !== doc.documentElement && el !== doc.body ? el : (el === doc.body ? el : null);
  };
  const esc = (s) => (globalThis.CSS && CSS.escape ? CSS.escape(s) : String(s).replace(/[^a-zA-Z0-9_-]/g, "\\\\$&"));
  const part = (el) => {
    const name = el.localName;
    if (el.id && doc.querySelectorAll("#" + esc(el.id)).length === 1) return { text: "#" + esc(el.id), unique: true };
    const classes = [...el.classList].filter((c) => c.length < 40 && !/^\\d|[0-9a-f]{6,}/i.test(c)).slice(0, 2).map((c) => "." + esc(c)).join("");
    let text = name + classes;
    const parent = el.parentElement;
    if (parent) {
      const same = [...parent.children].filter((c) => c.localName === name);
      if (same.length > 1) text += ":nth-of-type(" + (same.indexOf(el) + 1) + ")";
    }
    return { text, unique: false };
  };
  const selector = (el) => {
    const parts = [];
    for (let cur = el, depth = 0; cur && cur.nodeType === 1 && depth < 6; cur = cur.parentElement, depth += 1) {
      const p = part(cur);
      parts.unshift(p.text);
      if (p.unique || cur === doc.body) break;
      try { if (doc.querySelectorAll(parts.join(" > ")).length === 1) break; } catch { /* keep climbing */ }
    }
    return parts.join(" > ");
  };
  const place = (el) => {
    if (!el) { box.style.display = "none"; tag.style.display = "none"; return; }
    const r = el.getBoundingClientRect();
    box.style.display = "block";
    box.style.left = r.left + "px"; box.style.top = r.top + "px"; box.style.width = r.width + "px"; box.style.height = r.height + "px";
    tag.textContent = el.localName + (el.id ? "#" + el.id : "") + "  " + Math.round(r.width) + "×" + Math.round(r.height);
    tag.style.display = "block";
    tag.style.left = Math.max(0, Math.min(innerWidth - 160, r.left)) + "px";
    tag.style.top = (r.top > 24 ? r.top - 22 : r.bottom + 4) + "px";
  };
  const swallow = (e) => { if (e.isTrusted) { e.preventDefault(); e.stopImmediatePropagation(); } };
  const onMove = (e) => { if (!e.isTrusted) return; state.hover = target(e.clientX, e.clientY); place(state.hover); };
  const onClick = (e) => {
    if (!e.isTrusted) return;
    swallow(e);
    const el = target(e.clientX, e.clientY);
    if (!el) return;
    const r = el.getBoundingClientRect();
    state.picked = {
      selector: selector(el),
      rect: { x: r.left, y: r.top, width: r.width, height: r.height },
      html: el.outerHTML.slice(0, 4000),
      text: (el.innerText || el.textContent || "").trim().slice(0, 300),
    };
    globalThis.__abPickedEl = el;
    stop();
  };
  const onKey = (e) => { if (e.isTrusted && e.key === "Escape") { swallow(e); state.cancelled = true; stop(); } };
  const swallowEvents = ["mousedown", "mouseup", "pointerdown", "pointerup", "auxclick", "contextmenu", "dblclick", "submit"];
  function stop() {
    state.done = true;
    removeEventListener("mousemove", onMove, true);
    removeEventListener("click", onClick, true);
    removeEventListener("keydown", onKey, true);
    for (const t of swallowEvents) removeEventListener(t, swallow, true);
    box.remove(); tag.remove(); // the handle stays so the result can still be read
  }
  addEventListener("mousemove", onMove, true);
  addEventListener("click", onClick, true);
  addEventListener("keydown", onKey, true);
  for (const t of swallowEvents) addEventListener(t, swallow, true);
  doc.documentElement.append(box, tag);
  globalThis[KEY] = { stop, state };
  return true;
})()`;

const READ_SCRIPT = `(() => { const h = globalThis[Symbol.for("agent-browser.picker")]; const s = h ? h.state : null;
  if (s) return JSON.stringify({ running: !s.done, picked: s.picked, cancelled: s.cancelled });
  return JSON.stringify({ running: false, picked: null, cancelled: false }); })()`;

const STOP_SCRIPT = `(() => { const h = globalThis[Symbol.for("agent-browser.picker")]; if (h) h.stop(); return true; })()`;

export type PickResult =
  | { status: "picked"; element: PickedElement }
  | { status: "cancelled" | "timeout" | "navigated" };

interface Cdp { sendCommand(method: string, params?: object): Promise<unknown> }

const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const str = (v: unknown, max: number): string => (typeof v === "string" ? v.slice(0, max) : "");

/** Validates what came out of the page-side picker. Never trusts shapes or sizes. */
export function parsePicked(raw: unknown): Omit<PickedElement, "ref"> | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const rect = (o.rect && typeof o.rect === "object" ? o.rect : {}) as Record<string, unknown>;
  const selector = str(o.selector, 400);
  if (!selector) return null;
  return {
    selector,
    rect: { x: num(rect.x), y: num(rect.y), width: num(rect.width), height: num(rect.height) },
    html: str(o.html, 4000),
    text: str(o.text, 300),
  };
}

export class VibePicker {
  private active: { tabId: string; session: Cdp; contextId: number; cancel: () => void } | null = null;

  get running(): boolean { return this.active !== null; }
  get tabId(): string | null { return this.active?.tabId ?? null; }

  /** Starts hovering/picking on the tab and resolves when an element is clicked, Esc is pressed, or it times out. */
  async pick(tab: Tab, view: BrowserView, lookupRef: (backendNodeId: number) => Promise<string | null>): Promise<PickResult> {
    this.cancel();
    const session = view.webContents.debugger as unknown as Cdp;
    const tree = await session.sendCommand("Page.getFrameTree") as { frameTree: { frame: { id: string } } };
    const world = await session.sendCommand("Page.createIsolatedWorld", {
      frameId: tree.frameTree.frame.id, worldName: WORLD, grantUniveralAccess: false,
    }) as { executionContextId: number };
    const contextId = world.executionContextId;
    await session.sendCommand("Runtime.evaluate", { expression: PICKER_SCRIPT, contextId, returnByValue: true });

    let cancelled = false;
    const handle = { tabId: tab.id, session, contextId, cancel: () => { cancelled = true; } };
    this.active = handle;
    const end = Date.now() + TIMEOUT_MS;
    try {
      while (!cancelled) {
        if (Date.now() > end) { await this.stopPage(session, contextId); return { status: "timeout" }; }
        await new Promise((r) => setTimeout(r, POLL_MS));
        let out: { result?: { value?: unknown } };
        try {
          out = await session.sendCommand("Runtime.evaluate", { expression: READ_SCRIPT, contextId, returnByValue: true }) as typeof out;
        } catch {
          return { status: "navigated" }; // the page navigated; its isolated world is gone
        }
        const state = typeof out.result?.value === "string" ? JSON.parse(out.result.value) as { running: boolean; picked: unknown; cancelled: boolean } : null;
        if (!state) return { status: "navigated" };
        if (state.picked) {
          const parsed = parsePicked(state.picked);
          if (!parsed) return { status: "cancelled" };
          let ref: string | null = null;
          try {
            const el = await session.sendCommand("Runtime.evaluate", { expression: "globalThis.__abPickedEl", contextId }) as { result?: { objectId?: string } };
            const described = el.result?.objectId
              ? await session.sendCommand("DOM.describeNode", { objectId: el.result.objectId }) as { node?: { backendNodeId?: number } }
              : null;
            if (described?.node?.backendNodeId) ref = await lookupRef(described.node.backendNodeId);
            await session.sendCommand("Runtime.evaluate", { expression: "delete globalThis.__abPickedEl", contextId }).catch(() => undefined);
          } catch { /* no ref for this element: the selector still identifies it */ }
          return { status: "picked", element: { ...parsed, ref } };
        }
        if (state.cancelled || !state.running) return { status: "cancelled" };
      }
      await this.stopPage(session, contextId);
      return { status: "cancelled" };
    } finally {
      if (this.active === handle) this.active = null;
    }
  }

  private async stopPage(session: Cdp, contextId: number): Promise<void> {
    await session.sendCommand("Runtime.evaluate", { expression: STOP_SCRIPT, contextId }).catch(() => undefined);
  }

  /** Stops an active pick (switching tabs, a second pick, app quit). The overlay is removed from the page. */
  cancel(): void {
    const a = this.active;
    if (!a) return;
    this.active = null;
    a.cancel();
    void this.stopPage(a.session, a.contextId);
  }
}

/** Click-to-Edit is for the person's own dev server: http(s) on this machine. */
export function isLocalDevUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return (u.protocol === "http:" || u.protocol === "https:") && ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname.toLowerCase());
  } catch {
    return false;
  }
}
