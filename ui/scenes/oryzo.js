/* ORYZO (oryzo.ai): a dark desk, one cork coaster, a thermal diffusion model and an AI "thinking" rim.
   Move: you leave heat on the desk that diffuses and cools (orange -> cream). Click: a cork coaster lands and
   imprints a heat ring. The rim around the window drifts between the two palettes the site cycles through. */
AbScene.register("oryzo", (env) => {
  const { ctx, util, page } = env;
  const { TAU, clamp, rng } = util;
  const CELL = page ? 10 : 12;
  let w = 0, h = 0, cols = 0, rows = 0, heat, next, small, sctx, img;
  let desk = null, cork = null, rimA = null, rimB = null;
  const cur = { x: 0, y: 0, px: 0, py: 0, in: false, a: 0 };
  const coasters = [];
  let t0 = 0, quiet = 0;

  function makeDesk() {
    const c = document.createElement("canvas"); c.width = c.height = 512; const g = c.getContext("2d"), r = rng(5);
    g.fillStyle = "#100904"; g.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 260; i++) { g.fillStyle = `rgba(255,237,215,${0.012 + r() * 0.03})`; g.fillRect(r() * 512, r() * 512, 40 + r() * 260, 1); }
    for (let i = 0; i < 700; i++) { g.fillStyle = `rgba(0,0,0,${0.12 + r() * 0.2})`; g.fillRect(r() * 512, r() * 512, 1 + r() * 2, 1); }
    return ctx.createPattern(c, "repeat");
  }
  function makeCork() {
    const c = document.createElement("canvas"); c.width = c.height = 160; const g = c.getContext("2d"), r = rng(11);
    g.fillStyle = "#a9794a"; g.fillRect(0, 0, 160, 160);
    for (let i = 0; i < 900; i++) {
      const v = r(), s = 0.6 + r() * 2.2;
      g.fillStyle = v < 0.45 ? `rgba(66,38,18,${0.25 + r() * 0.4})` : v < 0.8 ? `rgba(226,178,120,${0.2 + r() * 0.4})` : `rgba(32,18,8,${0.3 + r() * 0.3})`;
      g.beginPath(); g.ellipse(r() * 160, r() * 160, s, s * (0.5 + r()), r() * 3, 0, TAU); g.fill();
    }
    return c;
  }
  function makeRim(stops) {
    const c = document.createElement("canvas"); c.width = Math.max(2, Math.round(w)); c.height = Math.max(2, Math.round(h));
    const g = c.getContext("2d");
    const grad = g.createConicGradient(0, w / 2, h / 2);
    stops.forEach((col, i) => grad.addColorStop(i / (stops.length - 1), col));
    g.filter = "blur(18px)"; g.strokeStyle = grad; g.lineWidth = page ? 26 : 22;
    g.beginPath(); g.roundRect(-4, -4, w + 8, h + 8, 28); g.stroke();
    g.filter = "none"; g.globalCompositeOperation = "destination-in";
    g.fillStyle = "#000"; g.fillRect(0, 0, w, h);
    return c;
  }
  function resize(W, H) {
    w = W; h = H; cols = Math.ceil(w / CELL) + 1; rows = Math.ceil(h / CELL) + 1;
    heat = new Float32Array(cols * rows); next = new Float32Array(cols * rows);
    small = document.createElement("canvas"); small.width = cols; small.height = rows; sctx = small.getContext("2d"); img = sctx.createImageData(cols, rows);
    desk = makeDesk(); cork = cork || makeCork();
    rimA = makeRim(["#ff3fb4", "#ffd400", "#31e06f", "#ff3fb4"]);
    rimB = makeRim(["#2f6bff", "#ffffff", "#ff7a00", "#ff2a2a", "#2f6bff"]);
  }
  const addHeat = (x, y, amt, rad) => {
    const cx = x / CELL, cy = y / CELL, R = rad / CELL;
    for (let j = Math.max(0, Math.floor(cy - R)); j <= Math.min(rows - 1, Math.ceil(cy + R)); j++) {
      for (let i = Math.max(0, Math.floor(cx - R)); i <= Math.min(cols - 1, Math.ceil(cx + R)); i++) {
        const d = Math.hypot(i - cx, j - cy) / R; if (d > 1) continue;
        const k = j * cols + i; heat[k] = Math.min(1.4, heat[k] + amt * (1 - d) * (1 - d));
      }
    }
  };
  function diffuse() {
    let total = 0;
    for (let j = 1; j < rows - 1; j++) {
      for (let i = 1; i < cols - 1; i++) {
        const k = j * cols + i, v = heat[k];
        const nv = v + 0.22 * ((heat[k - 1] + heat[k + 1] + heat[k - cols] + heat[k + cols]) * 0.25 - v) - 0.0035 - v * 0.004;
        next[k] = nv > 0.004 ? nv : 0; total += next[k];
      }
    }
    [heat, next] = [next, heat];
    return total;
  }
  const ramp = (v) => {
    // transparent -> deep brown -> orange -> cream (the site's own palette)
    const a = clamp(v, 0, 1.2);
    if (a < 0.35) return [140, 52, 6, a / 0.35 * 0.55];
    if (a < 0.75) { const t = (a - 0.35) / 0.4; return [140 + 80 * t, 52 + 28 * t, 6 * (1 - t), 0.55 + 0.3 * t]; }
    const t = Math.min(1, (a - 0.75) / 0.45); return [220 + 35 * t, 80 + 157 * t, 0 + 215 * t, 0.85 + 0.12 * t];
  };
  function coaster(x, y, r, rot, alpha) {
    ctx.save(); ctx.globalAlpha = alpha; ctx.translate(x, y);
    ctx.shadowColor = "rgba(0,0,0,.6)"; ctx.shadowBlur = r * 0.5; ctx.shadowOffsetY = r * 0.18;
    ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU); ctx.fillStyle = "#6c4a2c"; ctx.fill(); ctx.shadowColor = "transparent";
    ctx.save(); ctx.clip(); ctx.rotate(rot); ctx.drawImage(cork, -r, -r, r * 2, r * 2); ctx.restore();
    ctx.strokeStyle = "rgba(255,237,215,.5)"; ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(0, 0, r - 4, 0, TAU); ctx.stroke();
    ctx.strokeStyle = "rgba(16,9,4,.45)"; ctx.beginPath(); ctx.arc(0, 0, r * 0.62, 0, TAU); ctx.stroke();
    ctx.restore();
  }
  function dial(x, y, r, a) {
    ctx.save(); ctx.translate(x, y); ctx.globalAlpha = a; ctx.strokeStyle = "#ffedd7"; ctx.fillStyle = "#ffedd7"; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU); ctx.stroke();
    for (let i = 0; i < 4; i++) { ctx.rotate(Math.PI / 2); ctx.beginPath(); ctx.moveTo(r + 3, 0); ctx.lineTo(r + 9, 0); ctx.stroke(); }
    ctx.beginPath(); ctx.arc(0, 0, 2, 0, TAU); ctx.fill(); ctx.restore();
  }

  return {
    ambient: true, fps: 24,
    resize,
    cursor(x, y) {
      if (x == null) { cur.in = false; return; }
      cur.px = cur.in ? cur.x : x; cur.py = cur.in ? cur.y : y; cur.x = x; cur.y = y; cur.in = true; quiet = 0;
      const d = Math.hypot(x - cur.px, y - cur.py), n = Math.max(1, Math.ceil(d / (CELL * 0.7)));
      for (let i = 1; i <= n; i++) addHeat(cur.px + (x - cur.px) * i / n, cur.py + (y - cur.py) * i / n, 0.14, CELL * 3.4);
    },
    down(x, y) {
      coasters.push({ x, y, born: performance.now(), rot: Math.random() * TAU, r: page ? 64 : 42 });
      if (coasters.length > 5) coasters.shift();
      addHeat(x, y, 1.1, CELL * 7); quiet = 0; cur.a = 1;
    },
    draw(now) {
      if (!t0) t0 = now;
      ctx.fillStyle = desk; ctx.fillRect(0, 0, w, h);
      const vg = ctx.createRadialGradient(w * 0.5, h * 0.4, h * 0.1, w * 0.5, h * 0.5, Math.max(w, h) * 0.75);
      vg.addColorStop(0, "rgba(0,0,0,0)"); vg.addColorStop(1, "rgba(0,0,0,.62)"); ctx.fillStyle = vg; ctx.fillRect(0, 0, w, h);
      // the cork coasters, fading as they cool
      for (const c of coasters) { const age = (now - c.born) / 1000; if (age > 9) continue; const pop = Math.min(1, age / 0.18); coaster(c.x, c.y, c.r * (0.9 + 0.1 * pop + (1 - pop) * 0.25), c.rot, Math.max(0, Math.min(1, 1 - (age - 5) / 4)) * pop); }
      while (coasters.length && now - coasters[0].born > 9000) coasters.shift();
      // heat
      const total = diffuse();
      const d = img.data;
      for (let k = 0; k < heat.length; k++) { const [r, g, b, a] = ramp(heat[k]); const o = k * 4; d[o] = r; d[o + 1] = g; d[o + 2] = b; d[o + 3] = heat[k] > 0.004 ? a * 255 : 0; }
      sctx.putImageData(img, 0, 0);
      ctx.save(); ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = "high"; ctx.globalCompositeOperation = "lighter"; ctx.drawImage(small, 0, 0, cols * CELL, rows * CELL); ctx.restore();
      if (cur.in) dial(cur.x, cur.y, 11, 0.8);
      // the rim: two palettes cross-fading, brighter right after a click
      cur.a = Math.max(0, cur.a - 0.012);
      const ph = (Math.sin((now - t0) / 4200) + 1) / 2, base = page ? 0.62 : 0.5 + cur.a * 0.4;
      ctx.globalCompositeOperation = "screen";
      ctx.globalAlpha = base * (1 - ph); ctx.drawImage(rimA, 0, 0, w, h);
      ctx.globalAlpha = base * ph; ctx.drawImage(rimB, 0, 0, w, h);
      ctx.globalAlpha = 1; ctx.globalCompositeOperation = "source-over";
      void total;
    },
  };
});
