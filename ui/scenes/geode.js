/* GEODE (geodehabits.org): blush glass over a rock that grows crystals where you touch it.
   Move: seeds sprout along your path and grow into faceted crystals, tinted through the site's orange / pink / violet.
   Click: the rock cracks, a white fracture runs out and throws a handful of larger crystals. Nothing resets quickly;
   old crystals fade only when the cluster gets crowded. Incognito turns it into the night rock. */
AbScene.register("geode", (env) => {
  const { ctx, util, page } = env;
  const { TAU, clamp, rng, mix } = util;
  const MAX = page ? 150 : 80, SC = page ? 1.5 : 1;
  const STOPS = ["#F26A3D", "#E2559A", "#7B5CF0"];
  const gcol = (t) => (t < 0.5 ? mix(STOPS[0], STOPS[1], t * 2) : mix(STOPS[1], STOPS[2], (t - 0.5) * 2));
  let w = 0, h = 0;
  const crystals = [], cracks = [];
  const cur = { x: 0, y: 0, in: false, acc: 0, dx: 1, dy: 0 };
  let flash = { x: 0, y: 0, t0: -1e9 };
  const R = rng(13);

  function plant(x, y, ang, big = 1, delay = 0) {
    crystals.push({ x, y, ang, bw: (5 + R() * 6) * SC * big, H: (22 + R() * 38) * SC * big, hue: R(), born: performance.now() + delay, fade: 0 });
    if (crystals.length > MAX) { const old = crystals.find((c) => !c.dying); if (old) old.dying = performance.now(); }
  }
  function gem(c, now) {
    const age = (now - c.born) / 1000; if (age < 0) return;
    let g = clamp(age / 1.6, 0, 1); g = 1 - Math.pow(1 - g, 3) + Math.sin(g * Math.PI) * 0.08;
    let a = c.dying ? clamp(1 - (now - c.dying) / 2600, 0, 1) : 1; if (a <= 0) return;
    const H = c.H * g, bw = c.bw * Math.min(1, 0.4 + g), sh = H * 0.72;
    const night = env.night(), base = gcol(c.hue), light = mix(base, "#ffffff", 0.55), dark = mix(base, night ? "#050308" : "#2a1240", 0.45);
    ctx.save(); ctx.translate(c.x, c.y); ctx.rotate(c.ang); ctx.globalAlpha = a;
    const stripe = (x0, x1, y0, y1, col, col2) => { const gr = ctx.createLinearGradient(0, 0, 0, -H); gr.addColorStop(0, col2); gr.addColorStop(1, col); ctx.fillStyle = gr; ctx.beginPath(); ctx.moveTo(x0, 0); ctx.lineTo(x0, -y0); ctx.lineTo(x1, -y1); ctx.lineTo(x1, 0); ctx.closePath(); ctx.fill(); };
    stripe(-bw, -bw * 0.35, sh, H * 0.9, dark, mix(dark, base, 0.4));
    stripe(bw * 0.35, bw, H * 0.9, sh, light, mix(light, base, 0.5));
    ctx.fillStyle = (() => { const gr = ctx.createLinearGradient(0, 0, 0, -H); gr.addColorStop(0, mix(base, "#ffffff", 0.1)); gr.addColorStop(1, mix(base, "#ffffff", 0.65)); return gr; })();
    ctx.beginPath(); ctx.moveTo(-bw * 0.35, 0); ctx.lineTo(-bw * 0.35, -H * 0.9); ctx.lineTo(0, -H); ctx.lineTo(bw * 0.35, -H * 0.9); ctx.lineTo(bw * 0.35, 0); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,.75)"; ctx.lineWidth = 0.8;
    ctx.beginPath(); ctx.moveTo(-bw * 0.35, -2); ctx.lineTo(-bw * 0.35, -H * 0.9); ctx.lineTo(0, -H); ctx.lineTo(bw * 0.35, -H * 0.9); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(-bw, -sh); ctx.lineTo(-bw * 0.35, -H * 0.9); ctx.moveTo(bw, -sh); ctx.lineTo(bw * 0.35, -H * 0.9); ctx.stroke();
    ctx.restore();
  }
  function blobs(now, night) {
    const A = night ? 0.3 : 0.26, t = now / 9000;
    [["#F26A3D", 0.2, 0.2, 0.0], ["#E2559A", 0.6, 0.35, 2.1], ["#7B5CF0", 0.85, 0.15, 4.2]].forEach(([c, fx, fy, p]) => {
      const x = w * (fx + Math.sin(t + p) * 0.08), y = (page ? h : env.focal.y1) * (fy + Math.cos(t * 0.8 + p) * 0.4), r = Math.max(w * 0.34, 260);
      const g = ctx.createRadialGradient(x, y, 0, x, y, r); g.addColorStop(0, `${c}${night ? "66" : "55"}`); g.addColorStop(1, `${c}00`); ctx.globalAlpha = A / 0.26; ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    });
    ctx.globalAlpha = 1;
  }
  return {
    ambient: true, fps: 20,
    resize(W, H) { w = W; h = H; },
    busy: () => crystals.length > 0 || cracks.length > 0,
    cursor(x, y) {
      if (x == null) { cur.in = false; return; }
      if (cur.in) {
        const dx = x - cur.x, dy = y - cur.y, d = Math.hypot(dx, dy); cur.acc += d;
        if (d > 0.5) { cur.dx = dx / d; cur.dy = dy / d; }
        while (cur.acc > 62 * SC) { cur.acc -= 62 * SC; const n = 1 + (R() < 0.4 ? 1 : 0); for (let i = 0; i < n; i++) plant(x - cur.dx * cur.acc, y - cur.dy * cur.acc, Math.atan2(cur.dx, -cur.dy) + (R() < 0.5 ? 1 : -1) * (0.7 + R() * 0.9), 1, i * 120); }
      }
      cur.x = x; cur.y = y; cur.in = true;
    },
    down(x, y) {
      const now = performance.now(); flash = { x, y, t0: now };
      for (let b = 0; b < 4; b++) {
        let px = x, py = y, a = R() * TAU; const pts = [[px, py]];
        for (let i = 0; i < 7; i++) { a += (R() - 0.5) * 0.9; px += Math.cos(a) * (14 + R() * 14) * SC; py += Math.sin(a) * (14 + R() * 14) * SC; pts.push([px, py]); if (i % 2 === 1) plant(px, py, a + Math.PI / 2 * (R() < 0.5 ? 1 : -1), 1.5, 120 + i * 60); }
        cracks.push({ pts, t0: now });
      }
    },
    draw(now) {
      const night = env.night();
      ctx.fillStyle = night ? "#17161a" : "#f8e8ee"; ctx.fillRect(0, 0, w, h);
      blobs(now, night);
      // fine rock grain so the glass has something to refract
      ctx.fillStyle = night ? "rgba(255,255,255,.025)" : "rgba(23,22,26,.035)"; for (let i = 0; i < 70; i++) ctx.fillRect(((i * 197) % 1000) / 1000 * w, ((i * 331) % 1000) / 1000 * (page ? h : 118), 2, 1);
      const f = (now - flash.t0) / 700;
      if (f < 1) { const g = ctx.createRadialGradient(flash.x, flash.y, 0, flash.x, flash.y, 160 * SC); g.addColorStop(0, `rgba(255,255,255,${0.7 * (1 - f)})`); g.addColorStop(1, "rgba(255,255,255,0)"); ctx.fillStyle = g; ctx.fillRect(flash.x - 170 * SC, flash.y - 170 * SC, 340 * SC, 340 * SC); }
      for (let i = cracks.length - 1; i >= 0; i--) {
        const c = cracks[i], t = (now - c.t0) / 1000; if (t > 3.2) { cracks.splice(i, 1); continue; }
        const p = clamp(t / 0.5, 0, 1), a = t < 1.4 ? 1 : 1 - (t - 1.4) / 1.8, n = c.pts.length * p;
        ctx.strokeStyle = `rgba(255,255,255,${a * 0.9})`; ctx.lineWidth = 1.6; ctx.lineJoin = "round"; ctx.beginPath(); ctx.moveTo(c.pts[0][0], c.pts[0][1]);
        for (let k = 1; k < c.pts.length; k++) { if (k > n) break; ctx.lineTo(c.pts[k][0], c.pts[k][1]); }
        ctx.stroke(); ctx.strokeStyle = `rgba(${night ? "226,85,154" : "123,92,240"},${a * 0.4})`; ctx.lineWidth = 4; ctx.stroke();
      }
      for (let i = crystals.length - 1; i >= 0; i--) if (crystals[i].dying && now - crystals[i].dying > 2600) crystals.splice(i, 1);
      crystals.slice().sort((a, b) => a.y - b.y).forEach((c) => gem(c, now));
    },
  };
});
