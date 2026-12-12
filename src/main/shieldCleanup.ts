import type { WebContents } from "electron";

/**
 * Cosmetic cleanup for requests Shield cancelled. A blocked <img> leaves a broken-image icon and a
 * blocked <iframe> leaves an error box, and the floating wrapper around them (a fixed "ad" with a
 * little × button) stays on screen. This hides exactly those elements, and only when nothing else of
 * value lives in the wrapper.
 */

/** Key a blocked URL by origin + path so an ad URL whose query varies between page loads still matches. */
export function cleanupKey(url: string): string {
  try {
    const u = new URL(url);
    return `${u.origin}${u.pathname}`;
  } catch {
    return url;
  }
}

/** Page-side logic. Self-contained (it is serialised into the page); installs once per document, later calls only add URLs. */
const PAGE_LOGIC = `
  const keyOf = (raw) => { try { const u = new URL(raw, document.baseURI); return u.origin + u.pathname; } catch { return ""; } };
  const HIDE = (el) => { el.style.setProperty("display", "none", "important"); el.style.setProperty("visibility", "hidden", "important"); el.setAttribute("data-ab-shield", "hidden"); };
  const hidden = (el) => el.getAttribute("data-ab-shield") === "hidden" || getComputedStyle(el).display === "none" || getComputedStyle(el).visibility === "hidden";
  const CLOSE_TEXT = /^(x|×|✕|✖|✗|close|dismiss|skip|hide)$/i;
  const small = (el) => { const r = el.getBoundingClientRect(); return r.width <= 56 && r.height <= 56; };
  /** A little × / close control: small, and either says so in its text or in its label. */
  const isClose = (el) => {
    if (!small(el)) return false;
    const label = (el.getAttribute("aria-label") || "") + " " + (el.getAttribute("title") || "");
    return CLOSE_TEXT.test((el.textContent || "").trim()) || /close|dismiss/i.test(label);
  };
  const inClose = (node, root) => {
    for (let e = node.nodeType === 1 ? node : node.parentElement; e && e !== root; e = e.parentElement) if (isClose(e)) return true;
    return false;
  };
  const MEDIA = "img,video,audio,canvas,iframe,object,embed,input,select,textarea,picture,svg";
  /** Anything in this wrapper a person would miss if it disappeared (ignoring what we already hid, and close buttons). */
  const hasOtherContent = (root) => {
    const w = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) {
      const el = n.nodeType === 1 ? n : n.parentElement;
      if (!el || el.closest('[data-ab-shield="hidden"]')) continue;
      if (n.nodeType === 3) { if ((n.nodeValue || "").trim() && !inClose(n, root)) return true; }
      else if (n.matches(MEDIA) && !hidden(n) && !inClose(n, root)) return true;
    }
    return false;
  };
  const FLOATING = (el) => { const p = getComputedStyle(el).position; return p === "fixed" || p === "absolute" || p === "sticky"; };
  const WRAPPERS = new Set(["A", "DIV", "SPAN", "ASIDE", "FIGURE", "INS", "PICTURE"]);
  /** Climbs at most three levels from a collapsed element; hides anchors and floating boxes that hold nothing else. */
  const collapseWrapper = (start) => {
    let node = start;
    for (let hops = 0; hops < 3; hops++) {
      const parent = node.parentElement;
      if (!parent || !WRAPPERS.has(parent.tagName) || parent === document.body || parent === document.documentElement) return;
      if (hasOtherContent(parent)) return;
      if (parent.tagName === "A" || parent.tagName === "PICTURE" || FLOATING(parent)) {
        HIDE(parent);
        if (FLOATING(parent)) return;
        node = parent;
      } else {
        node = parent;
      }
    }
  };
  s.sweep = () => {
    for (const el of document.querySelectorAll("img:not([data-ab-shield]), iframe:not([data-ab-shield])")) {
      const raw = el.tagName === "IMG" ? (el.currentSrc || el.getAttribute("src") || "") : (el.getAttribute("src") || "");
      if (!raw) continue;
      if (s.keys.has(keyOf(raw))) { HIDE(el); collapseWrapper(el); }
    }
  };
  let queued = false;
  const later = () => { if (queued) return; queued = true; setTimeout(() => { queued = false; s.sweep(); }, 60); };
  new MutationObserver(later).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ["src", "srcset"] });
  document.addEventListener("error", later, true);
  document.addEventListener("load", later, true);
`;

/** The script to run in a frame for these blocked URLs. Safe to run repeatedly and in any frame. */
export function cleanupScript(urls: string[]): string {
  return `(() => {
  const K = Symbol.for("agent-browser.shield-cleanup");
  const keys = ${JSON.stringify(urls.map(cleanupKey))};
  if (!document.documentElement) return;
  let s = window[K];
  if (!s) {
    s = { keys: new Set(), sweep() {} };
    Object.defineProperty(window, K, { value: s, enumerable: false });
    ${PAGE_LOGIC}
  }
  for (const k of keys) s.keys.add(k);
  s.sweep();
})();`;
}

const MAX_KEPT = 300;
const FLUSH_MS = 120;

/** Collects blocked image / iframe URLs per page and pushes them into that page's frames (debounced). */
export class CleanupPusher {
  private readonly urls = new Map<number, Set<string>>();
  private readonly timers = new Map<number, NodeJS.Timeout>();

  constructor(private readonly lookup: (id: number) => WebContents | undefined) {}

  push(contentsId: number, url: string): void {
    let set = this.urls.get(contentsId);
    if (!set) { set = new Set(); this.urls.set(contentsId, set); }
    if (set.size >= MAX_KEPT) set.delete(set.values().next().value as string);
    set.add(url);
    this.schedule(contentsId);
  }

  /** Everything blocked so far on this page, e.g. after a frame finished loading. */
  replay(contentsId: number): void {
    if (this.urls.get(contentsId)?.size) this.schedule(contentsId);
  }

  forget(contentsId: number): void {
    this.urls.delete(contentsId);
    const t = this.timers.get(contentsId);
    if (t) { clearTimeout(t); this.timers.delete(contentsId); }
  }

  known(contentsId: number): string[] {
    return [...(this.urls.get(contentsId) ?? [])];
  }

  private schedule(contentsId: number): void {
    if (this.timers.has(contentsId)) return;
    const t = setTimeout(() => { this.timers.delete(contentsId); this.flush(contentsId); }, FLUSH_MS);
    t.unref?.();
    this.timers.set(contentsId, t);
  }

  private flush(contentsId: number): void {
    const urls = this.known(contentsId);
    const contents = this.lookup(contentsId);
    if (urls.length === 0 || !contents || contents.isDestroyed()) return;
    const script = cleanupScript(urls);
    let frames: Electron.WebFrameMain[] = [];
    try { frames = contents.mainFrame.framesInSubtree; } catch { return; }
    for (const frame of frames) {
      try { void frame.executeJavaScript(script).catch(() => undefined); } catch { /* frame detached */ }
    }
  }
}
