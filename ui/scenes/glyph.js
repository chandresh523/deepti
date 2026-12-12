/* GLYPH (ahaconcepts.com): a sunset film made only of characters on a 10px grid, like the studio's 230 KB "movie".
   Orange and pink sky, cream sun, teal sea, all picked from a short glyph ramp. The pointer is a spotlight: inside it the
   night turns to cream paper and the picture to pencil hatching (their storyboard reveal). A click sends a ring of
   shuffling characters outward, the same glyph wipe the site uses as its loader. */
AbScene.register("glyph", (env) => {
  const { ctx, util, page } = env;
  const { TAU, clamp, noise, rng } = util;
  const CELL = page ? 12 : 10, RAMP = [" ", ".", ":", "-", "+", "o", "O", "#", "@"], PENCIL = [" ", ".", "'", "/", "\\", "|", "-", "x", "X"], SHUF = "#@Oo+=-:;*/|{}()<>%&$.~xvw^',_!?";
  const COLORS = ["#ff571a", "#f24d73", "#3fd8c6", "#f4f2ec", "#f4f2ec"]; // sky, sky low, sea, sun/ring, pencil (light graphite: no paper disc under the pointer)
  let w = 0, h = 0, cols = 0, rows = 0, atlas = null, shuf = null, hz = 0;
  const cur = { x: 0, y: 0, in: false };
  const rings = [];

  function makeAtlas() {
    const c = document.createElement("canvas"); const gw = CELL, gh = Math.round(CELL * 1.25); c.width = gw * 9; c.height = gh * COLORS.length; const g = c.getContext("2d");
    g.font = `600 ${CELL}px "Geist Mono","SF Mono",Menlo,monospace`; g.textBaseline = "middle"; g.textAlign = "center";
    COLORS.forEach((col, r) => { g.fillStyle = col; for (let i = 0; i < 9; i++) g.fillText((r === 4 ? PENCIL : RAMP)[i], i * gw + gw / 2, r * gh + gh / 2 + 1); });
    const s = document.createElement("canvas"); s.width = gw * SHUF.length; s.height = gh; const sg = s.getContext("2d");
    sg.font = g.font; sg.textBaseline = "middle"; sg.textAlign = "center"; sg.fillStyle = COLORS[3]; [...SHUF].forEach((ch, i) => sg.fillText(ch, i * gw + gw / 2, gh / 2 + 1));
    shuf = s; return { c, gw, gh };
  }
  return {
    ambient: true, fps: 24,
    resize(W, H) { w = W; h = H; cols = Math.ceil(W / CELL); rows = Math.ceil((page ? H : env.focal.y1 + CELL) / CELL); hz = rows * CELL * (page ? 0.6 : 0.64); atlas ??= makeAtlas(); },
    cursor(x, y) { if (x == null) { cur.in = false; return; } cur.x = x; cur.y = y; cur.in = true; },
    down(x, y) { rings.push({ x, y, born: performance.now() }); if (rings.length > 4) rings.shift(); },
    draw(now) {
      const t = now / 1000, { c, gw, gh } = atlas, R = page ? 150 : 100, alpha = page ? 0.92 : 0.6;
      ctx.fillStyle = "#03040c"; ctx.fillRect(0, 0, w, h);
      const sunX = w * 0.7 + Math.sin(t / 11) * w * 0.05, sunY = hz * (0.5 + 0.2 * Math.sin(t / 9 + 1)), sunR = CELL * (page ? 6 : 4.2);
      ctx.globalAlpha = alpha;
      const pen = [];
      for (let j = 0; j < rows; j++) {
        const y = j * CELL + CELL / 2;
        for (let i = 0; i < cols; i++) {
          const x = i * CELL + CELL / 2; let lvl = 0, row = 0;
          const dSun = Math.hypot(x - sunX, y - sunY);
          if (y < hz) {
            const g = 1 - y / hz, cloud = noise(x * 0.011 + t * 0.05, y * 0.05), glow = Math.max(0, 1 - dSun / (hz * 1.7));
            lvl = (0.25 + g * 0.5 + glow * 0.7) * (0.55 + cloud * 0.7); row = y > hz * 0.55 ? 1 : 0;
            if (dSun < sunR) { lvl = 1.2; row = 3; }
          } else {
            const depth = (y - hz) / Math.max(1, rows * CELL - hz), wave = 0.5 + 0.5 * Math.sin(y * 0.7 - t * 1.8 + x * 0.03);
            const refl = Math.max(0, 1 - Math.abs(x - sunX) / (sunR * (1.2 + depth * 3))) * wave;
            lvl = 0.12 + (1 - depth) * 0.2 + refl * 0.9; row = refl > 0.5 ? 3 : 2;
          }
          let pencil = false;
          if (cur.in) { const d = Math.hypot(x - cur.x, y - cur.y); if (d < R * 0.92) { pencil = true; const e = 1 - d / R; lvl = 0.15 + noise(x * 0.05, y * 0.12) * 0.7 * (0.6 + e * 0.6); row = 4; } }
          for (const r of rings) { const age = (now - r.born) / 1000, rad = age * 520; if (age < 1.3 && Math.abs(Math.hypot(x - r.x, y - r.y) - rad) < CELL * 2.2) { const k = ((i * 7 + j * 13 + Math.floor(t * 20)) % SHUF.length + SHUF.length) % SHUF.length; ctx.drawImage(shuf, k * gw, 0, gw, gh, i * CELL, j * CELL - 1, gw, gh); lvl = -1; break; } }
          if (lvl < 0) continue;
          const L = clamp(Math.round(lvl * 8), 0, 8); if (!L && !pencil) continue;
          if (pencil) { pen.push(L, i, j); continue; }
          ctx.drawImage(c, L * gw, row * gh, gw, gh, i * CELL, j * CELL - 1, gw, gh);
        }
      }
      ctx.globalAlpha = 1;
      if (cur.in) {
        // the pencil hatching only: the spotlight is made of characters, never a filled disc
        for (let n = 0; n < pen.length; n += 3) ctx.drawImage(c, pen[n] * gw, 4 * gh, gw, gh, pen[n + 1] * CELL, pen[n + 2] * CELL - 1, gw, gh);
      }
      void rng;
    },
  };
});
