/*
 * Living halftone field: a grid of dots that swell, darken, shift away from the
 * cursor, lean with its motion, and ripple outward on click. Only the region
 * around the cursor is redrawn each frame, and the loop sleeps when idle.
 * Classic script (no modules) so pages, the chrome and data: URLs can all use it.
 */
(() => {
  const SPACING = 6;
  const INFLUENCE = 140;       // px radius of the cursor's pull
  const PUSH = 15;             // px dots are shoved away at the centre
  const REST_R = 0.9, REST_A = 0.2;
  const INK = [13, 13, 13], RED = [215, 38, 30];
  const PAPER = "#f1e8d0";
  // Dark room (incognito, chrome + new tab only): matte-black paper, cream dots. The red spot colour never changes.
  const NIGHT = "#111113", CREAM = [241, 232, 208];
  const dark = () => document.documentElement.dataset.incognito === "true";
  const paper = () => (dark() ? NIGHT : PAPER);
  const ink = () => (dark() ? CREAM : INK);
  const CLEAR_X = 8, CLEAR_Y = 2, FEATHER = 11; // more room left/right of words than above/below

  function start({ canvas, external = false, obstacles = null }) {
    const ctx = canvas.getContext("2d", { alpha: false });
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    let w = 0, h = 0, dpr = 1;
    const cur = { x: -9999, y: -9999, tx: -9999, ty: -9999, vx: 0, vy: 0, inside: false };
    const ripples = [];
    let raf = 0, last = null, frames = 0;

    function paintStatic() {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = paper();
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = `rgba(${ink()},${REST_A})`;
      ctx.beginPath();
      for (let y = SPACING / 2; y < h; y += SPACING) {
        for (let x = SPACING / 2; x < w; x += SPACING) { ctx.moveTo(x + REST_R, y); ctx.arc(x, y, REST_R, 0, 6.2832); }
      }
      ctx.fill();
    }

    function resize() {
      dpr = Math.min(2, window.devicePixelRatio || 1);
      w = window.innerWidth; h = window.innerHeight;
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
      canvas.style.width = `${w}px`; canvas.style.height = `${h}px`;
      paintStatic();
      last = null;
    }

    function influenceBox() {
      let box = null;
      const add = (cx, cy, r) => {
        const b = { x0: cx - r, y0: cy - r, x1: cx + r, y1: cy + r };
        box = box ? { x0: Math.min(box.x0, b.x0), y0: Math.min(box.y0, b.y0), x1: Math.max(box.x1, b.x1), y1: Math.max(box.y1, b.y1) } : b;
      };
      if (cur.inside) add(cur.x, cur.y, INFLUENCE + PUSH + 6);
      for (const r of ripples) add(r.x, r.y, r.radius + 70);
      return box;
    }

    function frame(now) {
      raf = 0;
      frames++;
      cur.vx += ((cur.tx - cur.x) * 0.22 - cur.vx) * 0.35;
      cur.vy += ((cur.ty - cur.y) * 0.22 - cur.vy) * 0.35;
      cur.x += (cur.tx - cur.x) * 0.22;
      cur.y += (cur.ty - cur.y) * 0.22;
      for (let i = ripples.length - 1; i >= 0; i--) {
        const r = ripples[i];
        r.t = Math.min(1, (now - r.born) / 900);
        r.radius = r.t * 380;
        if (r.t >= 1) ripples.splice(i, 1);
      }
      const cb = influenceBox();
      let dirty = cb;
      if (last) dirty = cb ? { x0: Math.min(cb.x0, last.x0), y0: Math.min(cb.y0, last.y0), x1: Math.max(cb.x1, last.x1), y1: Math.max(cb.y1, last.y1) } : last;
      last = cb;
      if (dirty) draw(dirty);
      const moving = Math.abs(cur.tx - cur.x) > 0.05 || Math.abs(cur.ty - cur.y) > 0.05;
      if (!document.hidden && (cur.inside || ripples.length || moving || last)) schedule();
    }

    function draw(box) {
      const x0 = Math.max(0, Math.floor(box.x0 / SPACING) * SPACING), y0 = Math.max(0, Math.floor(box.y0 / SPACING) * SPACING);
      const x1 = Math.min(w, Math.ceil(box.x1 / SPACING) * SPACING), y1 = Math.min(h, Math.ceil(box.y1 / SPACING) * SPACING);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = paper();
      ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
      // Text boxes near the cursor: dots clear out around them, as wide/tall as the text itself.
      const near = obstacles ? obstacles().filter((r) => r[2] > x0 - 24 && r[0] < x1 + 24 && r[3] > y0 - 24 && r[1] < y1 + 24) : [];
      const buckets = Array.from({ length: 9 }, () => []);
      const tNow = performance.now();
      for (let gy = y0 + SPACING / 2; gy < y1; gy += SPACING) {
        for (let gx = x0 + SPACING / 2; gx < x1; gx += SPACING) {
          let ox = 0, oy = 0, boost = 0;
          if (cur.inside) {
            const dx = gx - cur.x, dy = gy - cur.y, d2 = dx * dx + dy * dy;
            if (d2 < INFLUENCE * INFLUENCE) {
              const d = Math.sqrt(d2) || 1, f = (1 - d / INFLUENCE) ** 2;
              const pulse = 1 + 0.06 * Math.sin(tNow / 380);
              ox += (dx / d) * PUSH * f * pulse + cur.vx * f * 0.5;
              oy += (dy / d) * PUSH * f * pulse + cur.vy * f * 0.5;
              boost = Math.max(boost, f * pulse);
            }
          }
          for (const r of ripples) {
            const dx = gx - r.x, dy = gy - r.y, d = Math.sqrt(dx * dx + dy * dy) || 1;
            const g = Math.exp(-(((d - r.radius) / 34) ** 2)) * (1 - r.t);
            if (g > 0.02) { ox += (dx / d) * 11 * g; oy += (dy / d) * 11 * g; boost = Math.max(boost, g * 0.9); }
          }
          if (near.length && boost > 0) {
            let vis = 1;
            for (const r of near) {
              const ddx = Math.max(r[0] - CLEAR_X - gx, 0, gx - (r[2] + CLEAR_X)), ddy = Math.max(r[1] - CLEAR_Y - gy, 0, gy - (r[3] + CLEAR_Y));
              const v = Math.sqrt(ddx * ddx + ddy * ddy) / FEATHER;
              if (v < vis) vis = v;
            }
            const factor = 1 - Math.min(1, boost * 3) * (1 - vis);
            if (factor < 0.08) continue;
            boost *= factor;
          }
          const level = Math.min(8, Math.round(boost * 8));
          buckets[level].push(gx + ox, gy + oy, boost);
        }
      }
      buckets.forEach((list, level) => {
        if (!list.length) return;
        const f = level / 8, red = Math.max(0, (f - 0.55) / 0.45);
        const c = ink().map((v, i) => Math.round(v + (RED[i] - v) * red));
        ctx.fillStyle = `rgba(${c[0]},${c[1]},${c[2]},${Math.min(0.9, REST_A + f * 0.7)})`;
        const radius = REST_R + f * 1.9;
        ctx.beginPath();
        for (let i = 0; i < list.length; i += 3) { ctx.moveTo(list[i] + radius, list[i + 1]); ctx.arc(list[i], list[i + 1], radius, 0, 6.2832); }
        ctx.fill();
      });
    }

    function schedule() { if (!raf && !reduce) raf = requestAnimationFrame(frame); }

    const api = {
      /** Cursor in viewport coordinates, or null when it left. */
      cursor(x, y) {
        if (x == null) { cur.inside = false; cur.tx = cur.x; cur.ty = cur.y; }
        else {
          if (!cur.inside) { cur.x = x; cur.y = y; }
          cur.inside = true; cur.tx = x; cur.ty = y;
        }
        schedule();
      },
      burst(x, y) { if (!reduce) { ripples.push({ x, y, born: performance.now(), t: 0, radius: 0 }); schedule(); } },
      poke: () => schedule(),
      stats: () => ({ frames, running: raf !== 0 }),
    };
    const onMove = (e) => api.cursor(e.clientX, e.clientY);
    const onLeave = () => api.cursor(null);
    const onDown = (e) => api.burst(e.clientX, e.clientY);
    const onVisible = () => { if (!document.hidden) schedule(); };
    if (!external) {
      window.addEventListener("pointermove", onMove, { passive: true, capture: true });
      document.documentElement.addEventListener("pointerleave", onLeave);
      window.addEventListener("blur", onLeave);
      window.addEventListener("pointerdown", onDown, { passive: true, capture: true });
    }
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("resize", resize);
    const mood = new MutationObserver(() => resize());
    mood.observe(document.documentElement, { attributes: true, attributeFilter: ["data-incognito"] });
    api.stop = () => {
      mood.disconnect();
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      window.removeEventListener("pointermove", onMove, true);
      document.documentElement.removeEventListener("pointerleave", onLeave);
      window.removeEventListener("blur", onLeave);
      window.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("resize", resize);
    };
    resize();
    return api;
  }

  function mount() {
    const canvas = document.createElement("canvas");
    canvas.id = "ab-dots";
    canvas.setAttribute("aria-hidden", "true");
    canvas.style.cssText = "position:fixed;left:0;top:0;z-index:-1;pointer-events:none;display:block";
    document.body.prepend(canvas);
    return canvas;
  }

  window.AbDots = { start, mount };
  const tag = document.currentScript;
  if (tag && tag.hasAttribute("data-auto")) {
    const go = () => { window.__abDots = start({ canvas: mount() }); };
    if (document.body) go(); else document.addEventListener("DOMContentLoaded", go);
  }
})();
