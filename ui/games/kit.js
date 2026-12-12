// Small helpers shared by the nine collector-theme games. Pure: no DOM, so the games can be simulated headlessly in tests.
export const TAU = Math.PI * 2;
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const dist = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);

/** One call to draw text: opts { size, color, align, weight, font, alpha }. */
export function txt(c, s, x, y, o = {}) {
  c.save();
  c.font = `${o.weight ?? 600} ${o.size ?? 14}px ${o.font ?? '"AB Geist Mono","SF Mono",ui-monospace,Menlo,monospace'}`;
  c.fillStyle = o.color ?? "#fff"; c.textAlign = o.align ?? "left"; c.textBaseline = o.base ?? "alphabetic"; c.globalAlpha = o.alpha ?? 1;
  c.fillText(s, x, y);
  c.restore();
}

/** Floating score popups. */
export function pops() {
  const list = [];
  return {
    add(text, x, y, color = "#fff", size = 16) { list.push({ text, x, y, color, size, t: 0 }); if (list.length > 24) list.shift(); },
    update(dt) { for (let i = list.length - 1; i >= 0; i--) { list[i].t += dt; list[i].y -= 28 * dt; if (list[i].t > 0.9) list.splice(i, 1); } },
    draw(c, font) { for (const p of list) txt(c, p.text, p.x, p.y, { size: p.size, color: p.color, align: "center", weight: 800, alpha: 1 - p.t / 0.9, font }); },
    get count() { return list.length; },
  };
}

/** Lives as pips along the top-left. */
export function pips(c, n, max, x, y, color, off = "rgba(128,128,128,.4)") {
  for (let i = 0; i < max; i++) { c.fillStyle = i < n ? color : off; c.fillRect(x + i * 16, y, 11, 11); }
}

/** A stand-in rng-free pseudo wave for previews. */
export const wave = (t, a = 1, f = 1, p = 0) => Math.sin(t * f * TAU + p) * a;
