import type { PagePalette } from "./collectorPageSkin";

/**
 * Animated page backgrounds for the nine collector themes. Same contract as pageDotsScript (`window.__abDots`: on/off/dispose/stats),
 * so the page-theme toggle, pause-for-diagnostics and theme switching already know how to drive it.
 *
 * Budget: one fixed canvas at z-index -1 (under the page's own content), drawn at half resolution and ~24 fps, only while the tab is
 * visible. Prefers-reduced-motion gets a single still frame. Everything is low alpha so it tints the page without hurting legibility.
 */
export function pageFxScript(name: string, pal: PagePalette): string {
  return `(() => {
  if (window.__abDots) { window.__abDots.on(); return; }
  const NAME = ${JSON.stringify(name)}, PAL = ${JSON.stringify(pal)};
  const TAU = Math.PI * 2, REDUCE = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let canvas = null, ctx = null, raf = 0, last = 0, t0 = 0, W = 0, H = 0, px = -1, py = -1, listening = false;
  const rgb = (c, a) => "rgba(" + c[0] + "," + c[1] + "," + c[2] + "," + a + ")";
  const hour = new Date().getHours();
  const chars = "01#%&*+=<>/\\\\░▒▓";
  const bits = Array.from({ length: 36 }, (_, i) => ({ x: (i * 0.6180339) % 1, y: (i * 0.3819) % 1, s: 0.03 + ((i * 7) % 5) * 0.012, c: chars[i % chars.length] }));
  const P = {
    oryzo(c, t, fg, ac) {
      for (let i = 0; i < 4; i++) {
        const x = W * (0.2 + 0.6 * ((i * 0.37 + Math.sin(t * 0.07 + i * 2) * 0.12 + 1) % 1)), y = H * (0.2 + 0.6 * ((i * 0.53 + Math.cos(t * 0.06 + i) * 0.1 + 1) % 1)), r = Math.min(W, H) * (0.3 + 0.05 * Math.sin(t * 0.4 + i));
        const g = c.createRadialGradient(x, y, 0, x, y, r); g.addColorStop(0, rgb(ac, 0.2)); g.addColorStop(1, rgb(ac, 0));
        c.fillStyle = g; c.fillRect(0, 0, W, H);
      }
      if (px >= 0) { const g = c.createRadialGradient(px, py, 0, px, py, 160); g.addColorStop(0, rgb(ac, 0.22)); g.addColorStop(1, rgb(ac, 0)); c.fillStyle = g; c.fillRect(0, 0, W, H); }
    },
    abduction(c, t, fg, ac) {
      for (let i = 0; i < 3; i++) {
        const x = W * (((t * 0.012 + i * 0.37) % 1.4) - 0.2), g = c.createLinearGradient(x, 0, x + W * 0.18, H);
        g.addColorStop(0, rgb(ac, 0)); g.addColorStop(0.5, rgb(ac, 0.09)); g.addColorStop(1, rgb(ac, 0));
        c.fillStyle = g; c.beginPath(); c.moveTo(x, 0); c.lineTo(x + W * 0.1, 0); c.lineTo(x + W * 0.28, H); c.lineTo(x + W * 0.12, H); c.fill();
      }
      c.fillStyle = rgb(fg, 0.25); for (const b of bits) { const y = (b.y - t * b.s * 0.1 + 10) % 1; c.fillRect(b.x * W, y * H, 1.5, 1.5); }
    },
    aday(c, t, fg, ac) {
      const night = hour >= 20 || hour < 5, f = ((t * 0.004) % 1), sx = W * (0.15 + 0.7 * f), sy = H * (0.3 - Math.sin(f * Math.PI) * 0.18);
      if (night) { c.fillStyle = rgb(fg, 0.5); for (const b of bits) c.fillRect(b.x * W, b.y * H * 0.7, 1.4, 1.4); }
      else { const g = c.createRadialGradient(sx, sy, 0, sx, sy, Math.min(W, H) * 0.5); g.addColorStop(0, rgb(ac, 0.26)); g.addColorStop(1, rgb(ac, 0)); c.fillStyle = g; c.fillRect(0, 0, W, H); }
      c.fillStyle = rgb(fg, 0.06);
      for (let i = 0; i < 4; i++) { const x = ((t * (6 + i * 3) + i * W * 0.3) % (W + 400)) - 200, y = H * (0.12 + i * 0.16); c.beginPath(); c.ellipse(x, y, 140, 22, 0, 0, TAU); c.ellipse(x + 70, y - 12, 90, 20, 0, 0, TAU); c.fill(); }
    },
    atelier(c, t, fg, ac) {
      c.strokeStyle = rgb(fg, 0.07); c.lineWidth = 1; c.beginPath();
      for (let x = 0; x < W; x += 24) { c.moveTo(x + 0.5, 0); c.lineTo(x + 0.5, H); } for (let y = 0; y < H; y += 24) { c.moveTo(0, y + 0.5); c.lineTo(W, y + 0.5); } c.stroke();
      const x = W * (0.5 + 0.45 * Math.sin(t * 0.18));
      c.strokeStyle = rgb(ac, 0.45); c.setLineDash([14, 4, 3, 4]); c.beginPath(); c.moveTo(x, 0); c.lineTo(x, H); c.stroke(); c.setLineDash([]);
    },
    geode(c, t, fg, ac) {
      const hues = [[255, 138, 92], [181, 120, 255], [255, 120, 190], [110, 190, 255]];
      for (let i = 0; i < 4; i++) {
        const x = W * (0.5 + 0.4 * Math.sin(t * 0.05 + i * 1.7)), y = H * (0.5 + 0.4 * Math.cos(t * 0.06 + i * 2.3)), r = Math.min(W, H) * 0.42, h = hues[i];
        const g = c.createRadialGradient(x, y, 0, x, y, r); g.addColorStop(0, rgb(h, 0.2)); g.addColorStop(1, rgb(h, 0)); c.fillStyle = g; c.fillRect(0, 0, W, H);
      }
    },
    lenticular(c, t, fg, ac) {
      const off = Math.sin(t * 0.25) * 18 + (px >= 0 ? (px / W - 0.5) * 30 : 0);
      c.fillStyle = rgb(fg, 0.07); for (let x = -40; x < W + 40; x += 10) c.fillRect(x + off, 0, 4, H);
      c.fillStyle = rgb(ac, 0.05); for (let x = -40; x < W + 40; x += 10) c.fillRect(x + off * 0.5 + 5, 0, 3, H);
    },
    spec(c, t, fg, ac) {
      c.fillStyle = rgb(fg, 0.16); for (let y = 8; y < H; y += 16) for (let x = 8; x < W; x += 16) c.fillRect(x, y, 1, 1);
      const w = 180, h = 90, x = (W - w) * (0.5 + 0.45 * Math.sin(t * 0.2)), y = (H - h) * (0.5 + 0.45 * Math.cos(t * 0.15));
      c.strokeStyle = rgb(ac, 0.4); c.lineWidth = 1; c.setLineDash([4, 3]); c.strokeRect(x + 0.5, y + 0.5, w, h); c.setLineDash([]);
      c.fillStyle = rgb(ac, 0.5); c.fillRect(x, y - 13, 64, 12);
    },
    glyph(c, t, fg, ac) {
      c.font = "600 14px ui-monospace, Menlo, monospace"; c.textBaseline = "top";
      for (const b of bits) { const y = ((b.y + t * b.s * 0.06) % 1) * H; c.fillStyle = rgb(b.c === "#" || b.c === "%" ? ac : fg, 0.18); c.fillText(b.c, Math.round((b.x * W) / 8) * 8, Math.round(y / 16) * 16); }
    },
    atlas(c, t, fg, ac) {
      c.strokeStyle = rgb(fg, 0.07); c.lineWidth = 1; c.beginPath(); for (let i = 0; i <= 24; i++) { const x = Math.round((W / 24) * i) + 0.5; c.moveTo(x, 0); c.lineTo(x, H); } c.stroke();
      const cx = W * 0.78, cy = H * 0.5, R = Math.min(W, H) * 0.3;
      c.save(); c.translate(cx, cy); c.rotate(t * 0.08); c.strokeStyle = rgb(ac, 0.35);
      for (const r of [R, R * 0.7, R * 0.2]) { c.beginPath(); c.arc(0, 0, r, 0, TAU); c.stroke(); }
      for (let i = 0; i < 6; i++) { c.rotate(TAU / 6); c.fillStyle = rgb(ac, 0.3); c.fillRect(R * 0.55, -6, R * 0.13, 12); }
      c.restore();
    },
  };
  const paint = P[NAME];

  function size() {
    if (!canvas) return;
    W = Math.max(1, Math.round(innerWidth * 0.5)); H = Math.max(1, Math.round(innerHeight * 0.5));
    canvas.width = W; canvas.height = H; canvas.style.width = "100vw"; canvas.style.height = "100vh";
  }
  function frame(now) {
    raf = 0;
    if (!canvas || document.hidden) return;
    if (now - last >= 41) {
      last = now;
      const dark = PAL.dark || window.__abDarkPage, fg = dark ? PAL.light : PAL.ink, t = (now - t0) / 1000;
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, W, H);
      paint(ctx, t, fg, PAL.accent);
      if (REDUCE) return;
    }
    raf = requestAnimationFrame(frame);
  }
  const kick = () => { if (!raf && canvas && !document.hidden) raf = requestAnimationFrame(frame); };
  const onMove = (e) => { px = e.clientX * 0.5; py = e.clientY * 0.5; };
  const onLeave = () => { px = -1; py = -1; };
  const onResize = () => { size(); last = 0; kick(); };
  function listen(on) {
    if (on === listening) return; listening = on;
    const a = on ? "addEventListener" : "removeEventListener";
    document[a]("visibilitychange", kick); window[a]("resize", onResize);
    if (!REDUCE) { window[a]("pointermove", onMove, { passive: true }); document.documentElement[a]("pointerleave", onLeave); }
  }
  function on() {
    if (canvas || !paint) return;
    canvas = document.createElement("canvas");
    canvas.setAttribute("aria-hidden", "true");
    canvas.style.cssText = "position:fixed;left:0;top:0;z-index:-1;pointer-events:none;display:block;image-rendering:auto";
    document.documentElement.appendChild(canvas);
    ctx = canvas.getContext("2d"); t0 = performance.now(); size(); listen(true); kick();
  }
  function off() {
    if (raf) cancelAnimationFrame(raf); raf = 0; listen(false);
    if (canvas) canvas.remove(); canvas = null; ctx = null;
  }
  window.__abDots = { on, off, dispose: () => { off(); delete window.__abDots; }, stats: () => ({ on: !!canvas, canvas: !!(canvas && canvas.isConnected), running: !!raf }) };
  on();
})()`;
}
