import * as fs from "node:fs";
import * as path from "node:path";

/**
 * The browser's own halftone, as the *background* of every themed page: a fixed
 * canvas at z-index -1 (above only the page's root background). Buttons, links,
 * images, video and any element with its own background paint over it; the
 * theme makes full-page wrapper backgrounds transparent so it can show through.
 */
const sources = new Map<string, string>();
function engine(file: string): string {
  let src = sources.get(file);
  if (src === undefined) {
    src = fs.readFileSync(path.join(__dirname, "../../ui", file), "utf8");
    sources.set(file, src);
  }
  return src;
}

/** manga uses the halftone engine (dots.js); claw and dada use fx.js. */
export function pageDotsScript(name = "manga"): string {
  const fx = ["claw", "dada"].includes(name);
  return `(() => {
  if (window.__abDots) { window.__abDots.on(); return; }
  ${engine("dots.js")}
  ${fx ? engine("fx.js") : ""}
  const NAME = ${JSON.stringify(name)};
  let inst = null, canvas = null;
  // Dark sites keep their own (themed) backgrounds: cream dots would swallow their light text.
  function isDark() {
    for (const el of [document.body, document.documentElement]) {
      const m = el && /^rgba?\\(([^)]+)\\)$/.exec(getComputedStyle(el).backgroundColor);
      if (!m) continue;
      const p = m[1].split(/[ ,\\/]+/).filter(Boolean).map(Number);
      if (p.length > 3 && p[3] === 0) continue;
      return (0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2]) / 255 < 0.45;
    }
    return false;
  }
  // Where the page's text is (viewport coords), so dots can clear around words and links.
  let rects = [], dirty = true, built = 0, watching = false, mo = null, tm = 0;
  const SKIP_TAGS = { SCRIPT: 1, STYLE: 1, NOSCRIPT: 1, TEXTAREA: 1 };
  function build() {
    dirty = false; built = performance.now();
    const out = [], vw = innerWidth, vh = innerHeight;
    const walker = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    let n, seen = 0;
    while ((n = walker.nextNode()) && seen++ < 6000) {
      const t = n.nodeValue;
      if (!t || !t.trim()) continue;
      const p = n.parentElement;
      if (!p || SKIP_TAGS[p.tagName]) continue;
      range.selectNodeContents(n);
      for (const r of range.getClientRects()) {
        if (r.width < 2 || r.height < 2 || r.bottom < 0 || r.top > vh || r.right < 0 || r.left > vw) continue;
        out.push([r.left, r.top, r.right, r.bottom]);
      }
    }
    rects = out;
  }
  function textRects() {
    if (dirty && performance.now() - built > 250) build();
    return rects;
  }
  const markDirty = () => { dirty = true; if (!tm) tm = setTimeout(() => { tm = 0; if (inst) inst.poke(); }, 280); };
  function watch(onOff) {
    if (onOff === watching) return;
    watching = onOff;
    const act = onOff ? "addEventListener" : "removeEventListener";
    window[act]("scroll", markDirty, { capture: true, passive: true });
    window[act]("resize", markDirty);
    if (onOff) { mo = new MutationObserver(markDirty); mo.observe(document.documentElement, { childList: true, subtree: true, characterData: true }); }
    else if (mo) { mo.disconnect(); mo = null; }
  }
  function on() {
    if (inst) return;
    window.__abDarkPage = isDark();
    if (window.__abDarkPage) return;
    canvas = document.createElement("canvas");
    canvas.setAttribute("aria-hidden", "true");
    canvas.style.cssText = "position:fixed;left:0;top:0;z-index:-1;pointer-events:none;display:block";
    document.documentElement.appendChild(canvas);
    watch(true); dirty = true;
    if (NAME === "manga") inst = window.AbDots.start({ canvas, obstacles: textRects });
    else { inst = window.AbFx.start({ canvas, page: true }); inst.setTheme(NAME); }
  }
  function off() {
    if (!inst) return;
    if (inst.stop) inst.stop(); watch(false); canvas.remove(); inst = null; canvas = null; window.__abDarkPage = false;
  }
  window.__abDots = { on, off, dispose: () => { off(); delete window.__abDots; }, stats: () => ({ on: !!inst, canvas: !!(canvas && canvas.isConnected) }) };
  on();
})()`;
}

export const PAGE_DOTS_OFF_SCRIPT = "window.__abDots && window.__abDots.off()";
