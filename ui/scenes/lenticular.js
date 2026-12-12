/* LENTICULAR (orangepanda.nl): black, white and grey, and one coloured card that travels.
   The card follows the pointer on a spring, tilts with its own velocity, and its two pictures (sunrise / night) are
   interlaced in thin lens stripes, so tilting it swaps the picture through a moiré. Stop moving and it glides to the
   nearest dashed slot, like the site's per-section card slots. Click: the card flips edge-on to its other side. */
AbScene.register("lenticular", (env) => {
  const { ctx, util, page } = env;
  const { TAU, clamp, smooth, rng } = util;
  const CW = page ? 132 : 62, CH = page ? 186 : 88, SW = page ? 3 : 2;
  let w = 0, h = 0, A = null, B = null, slots = [];
  const card = { x: 0, y: 0, vx: 0, vy: 0, ry: 0, rx: 0, vry: 0, vrx: 0 };
  const cur = { x: 0, y: 0, in: false, last: 0 };
  let flip = { t0: -1e9, side: 0 }, born = 0, idleSince = 0;

  function art(sunrise) {
    const c = document.createElement("canvas"); c.width = CW * 2; c.height = CH * 2; const g = c.getContext("2d"); g.scale(2, 2);
    const r = rng(sunrise ? 4 : 9);
    const bg = g.createLinearGradient(0, 0, 0, CH); bg.addColorStop(0, sunrise ? "#ff7a1a" : "#12175e"); bg.addColorStop(1, sunrise ? "#ffb347" : "#2a1a6e"); g.fillStyle = bg; g.fillRect(0, 0, CW, CH);
    if (!sunrise) { g.fillStyle = "#fff"; for (let i = 0; i < 40; i++) g.fillRect(r() * CW, r() * CH * 0.7, 1.2, 1.2); }
    g.fillStyle = sunrise ? "#fff3d6" : "#ff7a1a"; g.beginPath(); g.arc(CW / 2, CH * 0.5, CW * 0.26, 0, TAU); g.fill();
    g.fillStyle = sunrise ? "#101010" : "#05060f";
    for (let i = 0; i < 7; i++) g.fillRect(0, CH * 0.62 + i * (CH * 0.055) * (1 + i * 0.12), CW, 1 + i * 0.7);
    g.fillRect(0, CH * 0.86, CW, CH * 0.2);
    g.fillStyle = sunrise ? "#101010" : "#f5f5f5"; g.font = `700 ${Math.round(CW * 0.12)}px Inter, "SF Pro Display", sans-serif`; g.fillText(sunrise ? "ORANGE" : "PANDA", CW * 0.1, CH * 0.12 + CW * 0.1);
    return c;
  }
  function layout() {
    slots = page ? [[0.16, 0.34], [0.5, 0.66], [0.82, 0.3]].map(([x, y]) => ({ x: x * w, y: y * h })) : [0.12, 0.5, 0.88].map((x) => ({ x: x * w, y: 62 }));
  }
  const rr = (x, y, a, b, r) => { ctx.beginPath(); ctx.roundRect(x, y, a, b, r); };

  function drawCard(night, now) {
    const sinceFlip = (now - flip.t0) / 600, fl = sinceFlip < 1 ? smooth(sinceFlip) * Math.PI : Math.PI, side = flip.side;
    const sx = Math.max(0.04, Math.abs(Math.cos(sinceFlip < 1 ? fl : 0)) * Math.max(0.4, Math.cos(card.ry))), sy = Math.max(0.5, Math.cos(card.rx));
    const t = clamp(card.ry / 0.75 * 0.5 + 0.5, 0, 1), face = side ? 1 - t : t;
    ctx.save(); ctx.translate(card.x, card.y); ctx.transform(sx, Math.sin(card.ry) * 0.1, 0, sy, 0, 0);
    ctx.save(); ctx.shadowColor = night ? "rgba(0,0,0,.7)" : "rgba(0,0,0,.2)"; ctx.shadowBlur = 24; ctx.shadowOffsetY = 8; ctx.fillStyle = "#fff"; rr(-CW / 2, -CH / 2, CW, CH, 5); ctx.fill(); ctx.restore();
    ctx.save(); rr(-CW / 2, -CH / 2, CW, CH, 5); ctx.clip(); ctx.translate(-CW / 2, -CH / 2);
    ctx.drawImage(A, 0, 0, CW, CH);
    for (let i = 0; i < CW / SW; i++) { ctx.globalAlpha = face * (i % 2 ? 1 : 0.28); ctx.drawImage(B, i * SW * 2, 0, SW * 2, CH * 2, i * SW, 0, SW, CH); }
    ctx.globalAlpha = 1;
    const sheen = ctx.createLinearGradient(CW * (card.ry * 1.2 - 0.1), 0, CW * (card.ry * 1.2 + 0.7), CH); sheen.addColorStop(0, "rgba(255,255,255,0)"); sheen.addColorStop(0.5, "rgba(255,255,255,.34)"); sheen.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = sheen; ctx.fillRect(0, 0, CW, CH);
    ctx.restore();
    ctx.strokeStyle = "rgba(255,255,255,.7)"; ctx.lineWidth = 1; rr(-CW / 2 + 0.5, -CH / 2 + 0.5, CW - 1, CH - 1, 5); ctx.stroke();
    ctx.restore();
  }
  return {
    ambient: false, fps: 60,
    resize(W, H) { w = W; h = H; A = A || art(true); B = B || art(false); layout(); if (!card.x) { card.x = slots[1].x; card.y = slots[1].y; } born = performance.now(); },
    busy() { const now = performance.now(); return cur.in || Math.hypot(card.vx, card.vy) > 0.05 || Math.abs(card.vry) > 0.002 || Math.abs(card.ry) > 0.01 || now - flip.t0 < 700 || now - born < 6000; },
    cursor(x, y) { if (x == null) { cur.in = false; idleSince = performance.now(); return; } cur.x = x; cur.y = y; cur.in = true; cur.last = performance.now(); },
    down() { flip = { t0: performance.now(), side: 1 - flip.side }; },
    draw(now, dt) {
      const k = Math.min(2.5, dt / 16.7 || 1), night = env.night();
      ctx.fillStyle = night ? "#080808" : "#f5f5f5"; ctx.fillRect(0, 0, w, h);
      // placeholder slots: 1px dashed, radius .5rem, as on the site
      ctx.setLineDash([4, 4]); ctx.strokeStyle = night ? "rgba(208,206,196,.28)" : "rgba(0,0,0,.28)"; ctx.lineWidth = 1;
      for (const s of slots) { rr(s.x - CW / 2 - 6, s.y - CH / 2 - 6, CW + 12, CH + 12, 8); ctx.stroke(); }
      ctx.setLineDash([]);
      if (page && now - born < 9000) { ctx.fillStyle = night ? "rgba(208,206,196,.6)" : "rgba(0,0,0,.55)"; ctx.font = "600 10px Inter, sans-serif"; ctx.fillText("H O V E R   T O   S E E   I T   M O V E", slots[0].x - CW / 2, slots[0].y + CH / 2 + 28); }
      // where is the card trying to be?
      let tx, ty;
      const idle = !cur.in || now - cur.last > 1100;
      if (!idle) { tx = cur.x + (page ? 26 : 8); ty = cur.y + (page ? 26 : 30); } else { let best = slots[0], bd = 1e9; for (const s of slots) { const d = Math.hypot(s.x - card.x, s.y - card.y); if (d < bd) { bd = d; best = s; } } tx = best.x; ty = best.y; }
      const px = card.x, py = card.y;
      card.vx += (tx - card.x) * 0.045 * k; card.vy += (ty - card.y) * 0.045 * k; card.vx *= Math.pow(0.8, k); card.vy *= Math.pow(0.8, k);
      card.x += card.vx * k; card.y += card.vy * k;
      const vx = card.x - px, vy = card.y - py;
      card.vry += (clamp(vx * 0.07, -0.9, 0.9) - card.ry) * 0.12 * k; card.vrx += (clamp(-vy * 0.05, -0.5, 0.5) - card.rx) * 0.12 * k;
      card.vry *= Math.pow(0.78, k); card.vrx *= Math.pow(0.78, k); card.ry += card.vry * k; card.rx += card.vrx * k;
      if (idle) { card.ry *= Math.pow(0.9, k); card.rx *= Math.pow(0.9, k); }
      else if (now - born < 2000) card.ry += Math.sin(now / 260) * 0.01;
      drawCard(night, now);
    },
  };
});
