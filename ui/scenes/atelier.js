/* ATELIER (capezzonearchitecture.com): paper, ink, hairlines. A floor plan draws itself line by line.
   The pointer is a section cut: two rules run to the edges with an odometer readout of where you are, and the walls near
   it darken. A click wipes the plan away to the elevation (the site's clip-path slide change) and back again. */
AbScene.register("atelier", (env) => {
  const { ctx, util, page } = env;
  const { TAU, clamp, smooth } = util;
  const PLAN = [], ELEV = [], LABELS = [];
  const P = (pts, wt = 1) => PLAN.push({ pts, wt });
  const rect = (x, y, w, h, wt) => P([[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]], wt);
  const arc = (cx, cy, r, a0, a1, n = 14) => Array.from({ length: n + 1 }, (_, i) => { const a = a0 + ((a1 - a0) * i) / n; return [cx + Math.cos(a) * r, cy + Math.sin(a) * r]; });
  // outer shell as a double line, then the rooms
  rect(60, 60, 880, 440, 2.2); rect(66, 66, 868, 428, 1);
  P([[60, 250], [420, 250]], 2); P([[66, 256], [420, 256]]); P([[420, 60], [420, 500]], 2); P([[426, 60], [426, 500]]);
  P([[420, 330], [940, 330]], 2); P([[426, 336], [934, 336]]); P([[700, 330], [700, 500]], 2); P([[706, 330], [706, 494]]);
  P([[560, 60], [560, 200]], 2); P([[566, 60], [566, 200]]);
  P(arc(420, 150, 52, Math.PI / 2, 0, 10)); P([[420, 150], [472, 150]]);          // door swings
  P(arc(700, 410, 46, Math.PI, Math.PI * 1.5, 10)); P([[700, 410], [654, 410]]);
  P(arc(150, 250, 40, 0, Math.PI / 2, 10)); P([[150, 250], [190, 250]]);
  for (let i = 0; i < 12; i++) P([[760 + i * 14, 345], [760 + i * 14, 400]]);        // stair treads
  P([[760, 345], [760, 400], [928, 400], [928, 345], [760, 345]]);
  for (const x of [180, 300, 640, 820]) P(arc(x, 130, 6, 0, TAU, 12), 1.6);            // columns
  for (const [x, y] of [[250, 60], [800, 60], [940, 420], [100, 500]]) P([[x - 22, y - 3], [x + 22, y - 3], [x + 22, y + 3], [x - 22, y + 3], [x - 22, y - 3]]); // windows
  P([[60, 530], [940, 530]], 0.8); for (const x of [60, 420, 700, 940]) P([[x, 522], [x, 538]], 0.8);                   // dimension chain
  P(arc(970, 70, 18, 0, TAU, 20), 0.8); P([[970, 52], [970, 88]], 0.8); P([[970, 52], [962, 66]], 0.8); P([[970, 52], [978, 66]], 0.8); // north
  for (const [t, x, y] of [["SALON  24.60", 200, 160], ["CUISINE  11.20", 700, 190], ["CHAMBRE  18.90", 240, 400], ["ESCALIER", 840, 372], ["BAINS  6.40", 560, 420], ["N", 970, 108]]) LABELS.push({ t, x, y });
  LABELS.push({ t: "880", x: 240, y: 550 }, { t: "280", x: 560, y: 550 }, { t: "240", x: 820, y: 550 });
  // elevation: roofline, openings, ground, two trees, a scale figure
  const E = (pts, wt = 1) => ELEV.push({ pts, wt });
  E([[60, 460], [940, 460]], 2); E([[90, 460], [90, 190], [510, 90], [910, 190], [910, 460]], 2);
  for (let i = 0; i < 5; i++) { const x = 150 + i * 150; E([[x, 440], [x, 280], [x + 70, 280], [x + 70, 440]]); E(arc(x + 35, 280, 35, Math.PI, 0, 12)); E([[x + 35, 245], [x + 35, 440]], 0.6); }
  E([[420, 460], [420, 380], [520, 380], [520, 460]], 1.6); E([[470, 380], [470, 460]], 0.8);
  for (const [x, r] of [[30, 56], [972, 66]]) { E(arc(x, 330, r, 0, TAU, 24)); E([[x, 386], [x, 460]]); }
  E(arc(600, 428, 7, 0, TAU, 10)); E([[600, 435], [600, 452], [594, 460]]); E([[600, 452], [606, 460]]); E([[600, 438], [592, 446]]); E([[600, 438], [608, 446]]);
  for (const sh of [PLAN, ELEV]) for (const s of sh) { let L = 0; s.cum = [0]; for (let i = 1; i < s.pts.length; i++) { L += Math.hypot(s.pts[i][0] - s.pts[i - 1][0], s.pts[i][1] - s.pts[i - 1][1]); s.cum.push(L); } s.len = L; }

  let w = 0, h = 0, S = 1, OX = 0, OY = 0, born = 0;
  const cur = { x: 0, y: 0, in: false };
  let wipe = { t0: 0, on: false };
  const digits = { x: [0, 0, 0, 0], y: [0, 0, 0, 0] };

  function partial(s, p) {
    const target = s.len * p; ctx.beginPath(); ctx.moveTo(s.pts[0][0], s.pts[0][1]);
    for (let i = 1; i < s.pts.length; i++) {
      if (s.cum[i] <= target) ctx.lineTo(s.pts[i][0], s.pts[i][1]);
      else { const t = (target - s.cum[i - 1]) / (s.cum[i] - s.cum[i - 1] || 1); ctx.lineTo(s.pts[i - 1][0] + (s.pts[i][0] - s.pts[i - 1][0]) * t, s.pts[i - 1][1] + (s.pts[i][1] - s.pts[i - 1][1]) * t); break; }
    }
    ctx.stroke();
  }
  function sheet(list, ink, now, reveal, a0, sx0, sx1) {
    ctx.save(); ctx.translate(OX, OY); ctx.scale(S, S);
    if (sx1 != null) { ctx.beginPath(); ctx.rect((sx0 - OX) / S, -OY / S, (sx1 - sx0) / S, h / S + OY / S); ctx.clip(); }
    ctx.lineCap = "round"; ctx.lineJoin = "round";
    list.forEach((s, i) => {
      const p = reveal == null ? 1 : smooth(clamp(((now - born) / 1000 - i * 0.045) / 0.7, 0, 1));
      if (p <= 0) return;
      let a = a0;
      if (cur.in) { const mx = (s.pts[0][0] + s.pts[s.pts.length >> 1][0]) / 2 * S + OX, my = (s.pts[0][1] + s.pts[s.pts.length >> 1][1]) / 2 * S + OY, d = Math.hypot(mx - cur.x, my - cur.y); a = Math.min(0.85, a0 + clamp(1 - d / 240, 0, 1) * 0.55); }
      ctx.strokeStyle = ink(a); ctx.lineWidth = s.wt / S * (page ? 1.15 : 1) * (S < 0.8 ? 1.2 : 1); partial(s, p);
    });
    ctx.restore();
  }
  function odo(x, y, v, arr, ink) {
    const str = String(Math.max(0, Math.round(v))).padStart(4, "0").slice(-4);
    ctx.font = `500 10px ${env.token("--f-mono") || "monospace"}`; ctx.textBaseline = "middle";
    for (let i = 0; i < 4; i++) {
      const tgt = +str[i]; arr[i] += (tgt - arr[i] + (Math.abs(tgt - arr[i]) > 5 ? (tgt > arr[i] ? -10 : 10) : 0)) * 0.3; arr[i] = (arr[i] + 10) % 10;
      const f = Math.floor(arr[i]), fr = arr[i] - f; ctx.save(); ctx.beginPath(); ctx.rect(x + i * 8, y - 7, 8, 14); ctx.clip();
      ctx.fillStyle = ink(0.95); ctx.fillText(String(f % 10), x + i * 8 + 1, y - fr * 14); ctx.fillText(String((f + 1) % 10), x + i * 8 + 1, y + 14 - fr * 14); ctx.restore();
    }
  }
  return {
    ambient: false, fps: 40,
    resize(W, H) { w = W; h = H; S = (W / 1000) * (page ? 0.92 : 1); OX = (W - 1000 * S) / 2; OY = page ? (H - 560 * S) / 2 : -70 * S; born = performance.now(); },
    busy: () => cur.in || wipe.on || performance.now() - born < 5200,
    cursor(x, y) { if (x == null) { cur.in = false; return; } cur.x = x; cur.y = y; cur.in = true; },
    down() { if (!wipe.on) wipe = { t0: performance.now(), on: true }; },
    draw(now) {
      const night = env.night(), ink = (a) => (night ? `rgba(244,244,242,${a})` : `rgba(20,20,20,${a})`);
      ctx.fillStyle = night ? "#0a0a0a" : "#f4f4f2"; ctx.fillRect(0, 0, w, h);
      const base = page ? 0.5 : 0.22;
      // 1px registration grid, like the site's column lines
      ctx.fillStyle = ink(0.05); for (let i = 1; i < 12; i++) ctx.fillRect(Math.round((w / 12) * i), 0, 1, h);
      let edge = null;
      if (wipe.on) {
        const t = (now - wipe.t0) / 1000, p = t < 0.9 ? smooth(t / 0.9) : t < 2.7 ? 1 : t < 3.6 ? 1 - smooth((t - 2.7) / 0.9) : (wipe.on = false, 0);
        edge = p * w;
      }
      sheet(PLAN, ink, now, true, base);
      if (edge != null && edge > 0) {
        ctx.save(); ctx.beginPath(); ctx.rect(0, 0, edge, h); ctx.clip(); ctx.fillStyle = night ? "#0a0a0a" : "#f4f4f2"; ctx.fillRect(0, 0, w, h); ctx.restore();
        sheet(ELEV, ink, now, null, base + 0.08, 0, edge);
        ctx.fillStyle = ink(0.9); ctx.fillRect(Math.round(edge) - 1, 0, 1, h);
        ctx.font = `500 9px ${env.token("--f-mono") || "monospace"}`; ctx.fillStyle = ink(0.9); ctx.fillText("COUPE A—A", Math.max(6, edge - 74), 12);
      }
      // labels, tiny caps
      ctx.font = `500 ${page ? 11 : 9}px ${env.token("--f-body") || "sans-serif"}`; ctx.textBaseline = "alphabetic"; ctx.fillStyle = ink(base + 0.15);
      const lab = clamp(((now - born) / 1000 - 1.6) / 0.8, 0, 1); ctx.globalAlpha = lab;
      for (const l of LABELS) { const x = OX + l.x * S, y = OY + l.y * S; if (x < edge) continue; ctx.fillText(l.t.split("").join(String.fromCharCode(8202)), x, y); }
      ctx.globalAlpha = 1;
      if (cur.in) {
        ctx.fillStyle = ink(0.34); ctx.fillRect(0, Math.round(cur.y), w, 1); ctx.fillRect(Math.round(cur.x), 0, 1, h);
        for (let x = cur.x % 20; x < w; x += 20) ctx.fillRect(Math.round(x), Math.round(cur.y) - 3, 1, 7);
        for (let y = cur.y % 20; y < h; y += 20) ctx.fillRect(Math.round(cur.x) - 3, Math.round(y), 7, 1);
        const bx = clamp(cur.x + 14, 4, w - 78), by = clamp(cur.y + 18, 12, h - 14);
        ctx.fillStyle = night ? "#f4f4f2" : "#141414"; ctx.fillRect(bx - 4, by - 9, 74, 18);
        ctx.save(); const inv = (a) => (night ? `rgba(10,10,10,${a})` : `rgba(244,244,242,${a})`);
        ctx.font = `500 8px ${env.token("--f-mono") || "monospace"}`; ctx.fillStyle = inv(0.7); ctx.fillText("X", bx, by + 3); ctx.fillText("Y", bx + 36, by + 3);
        odo(bx + 8, by, cur.x, digits.x, inv); odo(bx + 44, by, cur.y, digits.y, inv); ctx.restore();
      }
    },
  };
});
