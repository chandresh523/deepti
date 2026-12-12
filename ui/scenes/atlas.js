/* ATLAS (atlasmotion.com): an engineering drawing. A 24-column hairline grid, and a brushless motor in wireframe.
   The pointer orbits the drawing; a click explodes it along its axis (rotor can, stator, shaft, both plates drift apart
   on a spring) and the callouts appear, then it assembles again on the next click. Lines fade with depth, as in a
   technical plot. Spin rises with how fast you move. */
AbScene.register("atlas", (env) => {
  const { ctx, util, page } = env;
  const { TAU, clamp } = util;
  const circle = (r, z, n = 28) => Array.from({ length: n + 1 }, (_, i) => [Math.cos((i / n) * TAU) * r, Math.sin((i / n) * TAU) * r, z]);
  const rod = (r, z0, z1, k) => Array.from({ length: k }, (_, i) => { const a = (i / k) * TAU; return [[Math.cos(a) * r, Math.sin(a) * r, z0], [Math.cos(a) * r, Math.sin(a) * r, z1]]; });
  const PARTS = [
    { id: "SHAFT  Ø12", off: 0, spin: true, acc: false, lines: [circle(6, -130), circle(6, 130), ...rod(6, -130, 130, 4)] },
    { id: "ROTOR  14P", off: -95, spin: true, acc: true, lines: [circle(44, -34), circle(44, 34), circle(40, -34), circle(40, 34), ...rod(44, -34, 34, 14), ...Array.from({ length: 14 }, (_, i) => { const a = (i / 14) * TAU; return [[Math.cos(a) * 38, Math.sin(a) * 38, -30], [Math.cos(a + 0.2) * 38, Math.sin(a + 0.2) * 38, -30], [Math.cos(a + 0.2) * 38, Math.sin(a + 0.2) * 38, 30], [Math.cos(a) * 38, Math.sin(a) * 38, 30], [Math.cos(a) * 38, Math.sin(a) * 38, -30]]; })] },
    { id: "STATOR  12N", off: 0, spin: false, acc: false, lines: [circle(34, -22), circle(34, 22), circle(20, -22), circle(20, 22), ...Array.from({ length: 12 }, (_, i) => { const a = (i / 12) * TAU; return [[Math.cos(a) * 20, Math.sin(a) * 20, -22], [Math.cos(a) * 34, Math.sin(a) * 34, -22], [Math.cos(a) * 34, Math.sin(a) * 34, 22], [Math.cos(a) * 20, Math.sin(a) * 20, 22]]; })] },
    { id: "WINDINGS  3Ø", off: 0, spin: false, acc: true, lines: Array.from({ length: 12 }, (_, i) => { const a = (i / 12) * TAU; return [-12, 0, 12].map((z) => circle(5, z, 10).map(([x, y]) => [Math.cos(a) * 27 + x, Math.sin(a) * 27 + y, z])); }).flat() },
    { id: "FRONT BELL", off: 150, spin: false, acc: false, lines: [circle(50, 84), circle(50, 90), circle(14, 84), circle(14, 90), ...[0, 1, 2, 3].map((i) => circle(3, 84).map(([x, y]) => [x + Math.cos(i * 1.5708 + 0.78) * 36, y + Math.sin(i * 1.5708 + 0.78) * 36, 90]))] },
    { id: "REAR PLATE  KV1550", off: -150, spin: false, acc: false, lines: [circle(50, -84), circle(50, -90), circle(10, -84), ...[0, 1, 2].map((i) => [[Math.cos(i * 2.094) * 30, Math.sin(i * 2.094) * 30, -90], [Math.cos(i * 2.094) * 30, Math.sin(i * 2.094) * 30, -150 - i * 12]])] },
  ];
  let w = 0, h = 0, cx = 0, cy = 0, U = 1;
  const cam = { yaw: 0.7, pitch: 0.42, vy: 0, vp: 0, ty: 0.7, tp: 0.42 };
  const ex = { v: 0, x: 0, t: 0 };
  const cur = { x: 0, y: 0, in: false, sp: 0 };
  let spin = 0, last = { x: 0, y: 0 };

  const project = (p, spinA) => {
    let [x, y, z] = p;
    if (spinA) { const c = Math.cos(spinA), s = Math.sin(spinA); [x, y] = [x * c - y * s, x * s + y * c]; }
    const cyw = Math.cos(cam.yaw), syw = Math.sin(cam.yaw), cp = Math.cos(cam.pitch), sp = Math.sin(cam.pitch);
    let X = x * cyw + z * syw, Z = -x * syw + z * cyw, Y = y * cp - Z * sp; Z = y * sp + Z * cp;
    const f = 700 / (700 + Z * 0.9);
    return [cx + X * U * f, cy + Y * U * f, Z];
  };
  return {
    ambient: true, fps: 30,
    resize(W, H) { w = W; h = H; cx = page ? W * 0.62 : W * 0.78; cy = page ? H * 0.5 : env.focal.y1 * 0.5; U = page ? Math.min(W / 1000, H / 560) * 1.25 : 0.3; },
    cursor(x, y) { if (x == null) { cur.in = false; return; } cur.sp = Math.hypot(x - last.x, y - last.y); last = { x, y }; cur.x = x; cur.y = y; cur.in = true; cam.ty = 0.7 + (x / w - 0.5) * 1.6; cam.tp = 0.42 + (y / h - 0.5) * (page ? 0.9 : 0.5); },
    down() { ex.t = ex.t ? 0 : 1; },
    draw(now, dt) {
      const k = Math.min(2.5, dt / 16.7 || 1), night = true;
      ctx.fillStyle = "#181818"; ctx.fillRect(0, 0, w, h);
      // 24-column hairline grid + registration ticks
      ctx.fillStyle = "rgba(238,232,232,.075)"; for (let i = 0; i <= 24; i++) ctx.fillRect(Math.round((w / 24) * i), 0, 1, h);
      ctx.fillStyle = "rgba(238,232,232,.4)"; ctx.font = `500 ${page ? 10 : 8}px ${env.token("--f-mono") || "monospace"}`;
      if (page) for (let i = 1; i < 24; i += 2) ctx.fillText(String(i + 1).padStart(2, "0"), (w / 24) * i + 4, 14);
      // orbit + explode springs
      if (!cur.in) cam.ty += 0.0025 * k;
      cam.vy += (cam.ty - cam.yaw) * 0.06 * k; cam.vp += (cam.tp - cam.pitch) * 0.06 * k; cam.vy *= Math.pow(0.8, k); cam.vp *= Math.pow(0.8, k); cam.yaw += cam.vy * k; cam.pitch += cam.vp * k;
      ex.v += (ex.t - ex.x) * 0.07 * k; ex.v *= Math.pow(0.82, k); ex.x += ex.v * k;
      spin += (0.012 + cur.sp * 0.0015 + ex.x * 0.012) * k; cur.sp *= 0.9;
      const ink = night ? [238, 232, 232] : [0, 0, 0], acc = [246, 88, 147];
      const bag = [];
      for (const part of PARTS) {
        for (const ln of part.lines) {
          const pts = ln.map((p) => project([p[0], p[1], p[2] + part.off * ex.x], part.spin ? spin : 0)), zc = pts.reduce((s, p) => s + p[2], 0) / pts.length;
          bag.push([zc, pts, part.acc]);
        }
      }
      bag.sort((a, b) => b[0] - a[0]);
      ctx.lineWidth = page ? 1.1 : 0.9; ctx.lineJoin = "round";
      for (const [z, pts, isAcc] of bag) {
        const a = clamp(0.62 - z / 420, 0.12, 0.95) * (page ? 1 : 0.7), c = isAcc ? acc : ink;
        ctx.strokeStyle = `rgba(${c[0]},${c[1]},${c[2]},${a})`; ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]); for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]); ctx.stroke();
      }
      // callouts: leader line from each part's centre to a label in the margin
      if (ex.x > 0.45) {
        const al = clamp((ex.x - 0.45) / 0.4, 0, 1); ctx.font = `500 ${page ? 10 : 8}px ${env.token("--f-mono") || "monospace"}`;
        PARTS.forEach((part, i) => {
          const c = project([0, 0, part.off * ex.x], part.spin ? spin : 0), lx = Math.min(w - 8 - ctx.measureText(part.id).width, c[0] + 70 + i * 6), ly = cy - (PARTS.length / 2 - i) * (page ? 26 : 12);
          ctx.strokeStyle = `rgba(238,232,232,${0.5 * al})`; ctx.beginPath(); ctx.moveTo(c[0], c[1]); ctx.lineTo(lx - 6, ly); ctx.lineTo(lx - 2, ly); ctx.stroke();
          ctx.fillStyle = `rgba(238,232,232,${0.85 * al})`; ctx.fillText(part.id, lx, ly + 3);
        });
      }
    },
  };
});
