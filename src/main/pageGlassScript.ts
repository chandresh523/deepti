import * as fs from "node:fs";
import * as path from "node:path";

import type { GlassGeo } from "./glassEnv";

let engineSource: string | null = null;
const engine = (): string => (engineSource ??= fs.readFileSync(path.join(__dirname, "../../ui/glass-engine.js"), "utf8"));

/**
 * The Glass theme for a web page: the same WebGL engine as the chrome (water you stir with the pointer, lit by the cursor, one glass sheet
 * under the page). It runs in an isolated world, so the page's own scripts cannot call it. The recolour script (pageThemeScript, glass palette) makes panels see-through and marks them [data-ab-glass];
 * this script puts a lens under each mark. Window moves arrive through `__abGlassPage.geo(...)` from main.
 */
export function pageGlassScript(opts: { geo: GlassGeo | null; dark: boolean }): string {
  return `(() => {
  if (window.__abGlassPage) { window.__abGlassPage.geo(${JSON.stringify(opts.geo)}); window.__abGlassPage.on(); return; }
  ${engine()}
  const DARK = ${opts.dark ? "true" : "false"};
  let geo = ${JSON.stringify(opts.geo)}, canvas = null, g = null, loop = null, queued = 0, mo = null, listening = false;

  // One overscanned sheet: the page is a see-through view over the chrome's glass, so this canvas only adds light and ripples (no rim, no tint).
  function rects() { return [{ x: -600, y: -600, w: innerWidth + 1200, h: innerHeight + 1200, r: 0 }]; }
  const origin = () => geo ? { x: geo.win.x + (geo.view ? geo.view.x : 0), y: geo.win.y + (geo.view ? geo.view.y : 0) } : { x: 0, y: 0 };
  const apply = () => { if (g && geo) g.setGeo(origin(), geo.display); };
  const mark = () => { if (queued || !g) return; queued = requestAnimationFrame(() => { queued = 0; if (g) { g.dirty(); loop.wake(); } }); };
  const move = (e) => { if (g) { g.pointer(e.clientX, e.clientY); loop.wake(); } };
  const leave = () => { if (g) { g.pointer(null); loop.wake(); } };
  const down = (e) => { if (g) { g.splash(e.clientX, e.clientY); loop.wake(); } };
  const resize = () => { if (g) { g.resize(innerWidth, innerHeight, Math.min(1.5, devicePixelRatio || 1)); loop.wake(); } };
  function listen(on) {
    if (on === listening) return; listening = on;
    const a = on ? "addEventListener" : "removeEventListener";
    window[a]("pointermove", move, { capture: true, passive: true }); window[a]("pointerdown", down, { capture: true, passive: true });
    document.documentElement[a]("pointerleave", leave); window[a]("resize", resize); window[a]("scroll", mark, { capture: true, passive: true });
    if (on) { mo = new MutationObserver(mark); mo.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-ab-glass", "class", "style", "hidden"] }); }
    else if (mo) { mo.disconnect(); mo = null; }
  }
  function on() {
    if (canvas) return;
    canvas = document.createElement("canvas");
    canvas.setAttribute("aria-hidden", "true");
    canvas.style.cssText = "position:fixed;left:0;top:0;z-index:-1;pointer-events:none;display:block";
    document.documentElement.appendChild(canvas);
    g = AbGlass.start({ canvas, getRects: rects, page: true, tint: 0, forceDark: DARK, opaque: !!(geo && geo.reduceTransparency) });
    if (!g.supported) { canvas.remove(); canvas = null; g = null; return; }
    loop = AbGlass.loop(g);
    g.resize(innerWidth, innerHeight, Math.min(1.5, devicePixelRatio || 1)); apply();
    listen(true);
    loop.wake();
  }
  function off() {
    listen(false); if (queued) cancelAnimationFrame(queued); queued = 0;
    if (loop) loop.stop(); loop = null;
    if (g) g.destroy(); g = null;
    if (canvas) canvas.remove(); canvas = null;
  }
  window.__abGlassPage = { on, off, geo: (ng) => { if (ng) geo = ng; apply(); if (g) { g.dirty(); loop.wake(); } }, dispose: () => { off(); delete window.__abGlassPage; } };
  on();
})()`;
}
