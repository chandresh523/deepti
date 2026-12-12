import * as fs from "node:fs";
import * as path from "node:path";

import type { GlassGeo } from "./glassEnv";

let engineSource: string | null = null;
const engine = (): string => (engineSource ??= fs.readFileSync(path.join(__dirname, "../../ui/glass-engine.js"), "utf8"));

/**
 * The Glass theme for a web page: the same WebGL engine as the chrome (water you stir with the pointer, the wallpaper rippling and lit
 * by the cursor, thick lenses over the page's panels). It runs in an isolated world, so the page's own scripts can neither read the
 * wallpaper nor call it. The recolour script (pageThemeScript, glass palette) makes panels see-through and marks them [data-ab-glass];
 * this script puts a lens under each mark. Window moves arrive through `__abGlassPage.geo(...)` from main.
 */
export function pageGlassScript(opts: { wallpaper: string | null; geo: GlassGeo | null; dark: boolean }): string {
  return `(() => {
  if (window.__abGlassPage) { window.__abGlassPage.geo(${JSON.stringify(opts.geo)}); window.__abGlassPage.on(); return; }
  ${engine()}
  const WALL = ${JSON.stringify(opts.wallpaper)}, DARK = ${opts.dark ? "true" : "false"};
  let geo = ${JSON.stringify(opts.geo)}, canvas = null, g = null, loop = null, img = null, queued = 0, mo = null, listening = false;

  function rects() {
    const out = [];
    for (const el of document.querySelectorAll("[data-ab-glass]")) {
      const r = el.getBoundingClientRect();
      if (r.width < 40 || r.height < 24 || r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) continue;
      const bar = el.getAttribute("data-ab-glass") === "bar", cs = getComputedStyle(el);
      if (cs.visibility === "hidden" || cs.display === "none") continue;
      out.push({ x: r.left, y: r.top, w: r.width, h: r.height, r: bar ? 0 : Math.min(20, r.width / 2, r.height / 2) });
    }
    out.sort((a, b) => b.w * b.h - a.w * a.h);
    const kept = [];
    for (const r of out) if (!kept.some((k) => r.x >= k.x - 1 && r.y >= k.y - 1 && r.x + r.w <= k.x + k.w + 1 && r.y + r.h <= k.y + k.h + 1)) kept.push(r);
    return kept.slice(0, 24);
  }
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
  async function decode() {
    if (img || !WALL) return img;
    try {
      const bin = atob(WALL), bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      img = await createImageBitmap(new Blob([bytes], { type: "image/jpeg" }));
    } catch { img = null; }
    return img;
  }
  async function on() {
    if (canvas) return;
    canvas = document.createElement("canvas");
    canvas.setAttribute("aria-hidden", "true");
    canvas.style.cssText = "position:fixed;left:0;top:0;z-index:-1;pointer-events:none;display:block";
    document.documentElement.appendChild(canvas);
    g = AbGlass.start({ canvas, getRects: rects, page: true, forceDark: DARK, opaque: !!(geo && geo.reduceTransparency) });
    if (!g.supported) { canvas.remove(); canvas = null; g = null; return; }
    loop = AbGlass.loop(g);
    g.resize(innerWidth, innerHeight, Math.min(1.5, devicePixelRatio || 1)); apply();
    listen(true);
    const bmp = await decode();
    if (!g) return;
    g.setWallpaper(bmp); loop.wake();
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
