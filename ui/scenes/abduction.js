/* ABDUCTION (exp-abduction.lusion.co): greyscale haze over a ridge valley full of tiny figures.
   Your pointer is the UFO. Its beam lifts the crowd into a bright column and scatters it; a click throws a shock-wave.
   The site simulates 32k figures on the GPU; this is the same idea on the CPU with a few thousand. */
AbScene.register("abduction", (env) => {
  const { ctx, util, page } = env;
  const { TAU, clamp, rng, noise } = util;
  let w = 0, h = 0, N = 0, floorTop = 0, floorBot = 0, sky = null;
  let hx, hy, ox, oy, vx, vy, lift;
  const ufo = { x: 0, y: 24, tx: 0, ty: 24, tilt: 0 };
  const cur = { x: 0, y: 0, in: false };
  const waves = [];
  let disturbance = 0, seed = 0;

  function paintSky() {
    const c = document.createElement("canvas"); c.width = Math.round(w); c.height = Math.round(h); const g = c.getContext("2d");
    const grad = g.createLinearGradient(0, 0, w, floorTop);
    grad.addColorStop(0, "#161515"); grad.addColorStop(0.62, "#232120"); grad.addColorStop(1, "#4a4640");
    g.fillStyle = grad; g.fillRect(0, 0, w, h);
    // haze glow low on the right, like the cream horizon in the render
    const hz = g.createRadialGradient(w * 0.86, floorTop, 0, w * 0.86, floorTop, w * 0.55);
    hz.addColorStop(0, "rgba(214,200,172,.26)"); hz.addColorStop(1, "rgba(214,200,172,0)"); g.fillStyle = hz; g.fillRect(0, 0, w, h);
    // three ridges, far to near
    const layers = [["#2c2a28", 0.55, 0.012, 11], ["#222120", 0.35, 0.02, 23], ["#181716", 0.2, 0.034, 37]];
    for (const [col, amp, f, s] of layers) {
      g.fillStyle = col; g.beginPath(); g.moveTo(0, h);
      const base = floorTop + (floorBot - floorTop) * (0.28 - amp * 0.2);
      for (let x = 0; x <= w; x += 6) g.lineTo(x, base - noise(x * f + s, s) * (floorBot - floorTop) * amp);
      g.lineTo(w, h); g.closePath(); g.fill();
    }
    // the valley floor: warm sand and green patches under the crowd
    const fl = g.createLinearGradient(0, floorTop, 0, floorBot);
    fl.addColorStop(0, "rgba(120,112,88,.0)"); fl.addColorStop(1, "rgba(96,104,78,.32)"); g.fillStyle = fl; g.fillRect(0, floorTop, w, floorBot - floorTop + 40);
    return c;
  }

  function resize(W, H) {
    w = W; h = H;
    floorTop = page ? H * 0.58 : 46; floorBot = page ? H * 0.94 : env.focal.y1 - 6;
    N = page ? 8000 : 2600; const r = rng(3 + seed++);
    hx = new Float32Array(N); hy = new Float32Array(N); ox = new Float32Array(N); oy = new Float32Array(N); vx = new Float32Array(N); vy = new Float32Array(N); lift = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      // clump into groups so it reads as a crowd, not as noise
      const cluster = noise(r() * w * 0.02, r() * 9);
      hx[i] = r() * w; hy[i] = floorTop + Math.pow(r(), 0.8) * (floorBot - floorTop) + cluster * 2;
    }
    sky = paintSky(); ufo.x = ufo.tx = w * 0.5;
  }

  return {
    ambient: false, fps: 45,
    resize,
    busy: () => cur.in || disturbance > 0.01 || waves.length > 0,
    cursor(x, y) {
      if (x == null) { cur.in = false; return; }
      cur.in = true; cur.x = x; cur.y = y; ufo.tx = x; ufo.ty = page ? clamp(y, 30, floorTop - 28) : 26;
    },
    down(x, y) { waves.push({ x, y: floorBot - 6, born: performance.now() }); disturbance = 1; },
    draw(now, dt) {
      const k = Math.min(2.5, dt / 16.7 || 1);
      ctx.drawImage(sky, 0, 0, w, h);
      const px = ufo.x; ufo.x += (ufo.tx - ufo.x) * 0.1 * k; ufo.y += (ufo.ty - ufo.y) * 0.1 * k; ufo.tilt += ((ufo.x - px) * 0.05 - ufo.tilt) * 0.2;
      const half = page ? 84 : 44, beam = cur.in || disturbance > 0.05;
      let moved = 0;
      for (let i = 0; i < N; i++) {
        const dx = hx[i] - ufo.x, depth = (hy[i] - floorTop) / (floorBot - floorTop);
        const hw = half * (0.55 + depth * 0.7), inBeam = beam && Math.abs(dx) < hw;
        const H = page ? 90 : 34;
        if (inBeam) {
          const f = 1 - Math.abs(dx) / hw;
          lift[i] += (f - lift[i]) * 0.08 * k;
          vx[i] += (-dx * 0.0016 + Math.sin(now / 260 + i) * 0.03) * k;
          oy[i] += ((-(f * H + noise(i * 0.3, now / 500) * 14)) - oy[i]) * 0.07 * k; vy[i] = 0;
        } else {
          lift[i] *= Math.pow(0.94, k);
          if (oy[i] < 0) vy[i] += 0.05 * k;
          oy[i] += vy[i] * k; vy[i] *= 0.97;
          if (oy[i] >= 0) { oy[i] = 0; vy[i] = 0; }
        }
        vx[i] += -ox[i] * 0.012 * k; vx[i] *= 0.93; ox[i] += vx[i] * k;
        moved += Math.abs(vx[i]) + Math.abs(oy[i]) * 0.02;
      }
      for (let n = waves.length - 1; n >= 0; n--) {
        const wv = waves[n], t = (now - wv.born) / 900; if (t > 1) { waves.splice(n, 1); continue; }
        const rad = t * (page ? 320 : 170);
        for (let i = 0; i < N; i += 1) {
          const dx = hx[i] + ox[i] - wv.x, dy = (hy[i] - wv.y) * 2.2, d = Math.hypot(dx, dy);
          if (Math.abs(d - rad) < 14) { vx[i] += (dx / (d || 1)) * 1.4 * (1 - t); vy[i] -= (1 - t) * (0.9 + (i % 7) * 0.25); }
        }
      }
      disturbance = beam ? 1 : Math.max(0, Math.min(disturbance * 0.97, moved / N * 6));
      // figures: one dull batch, one bright batch for the ones in the air
      ctx.fillStyle = "rgba(226,222,208,.5)";
      for (let i = 0; i < N; i++) if (lift[i] < 0.12) ctx.fillRect(hx[i] + ox[i], hy[i] + oy[i], 1.3, depthSize(hy[i]));
      ctx.fillStyle = "rgba(255,255,248,.95)";
      for (let i = 0; i < N; i++) if (lift[i] >= 0.12) ctx.fillRect(hx[i] + ox[i], hy[i] + oy[i], 1.6, 2.6);
      // the beam and the saucer
      if (beam) {
        const topY = ufo.y + 6, fb = floorBot - 4, hwF = half * 1.25;
        const g = ctx.createLinearGradient(0, topY, 0, fb); g.addColorStop(0, "rgba(255,255,244,.5)"); g.addColorStop(1, "rgba(255,255,244,.07)");
        ctx.globalCompositeOperation = "lighter"; ctx.fillStyle = g;
        ctx.beginPath(); ctx.moveTo(ufo.x - 7, topY); ctx.lineTo(ufo.x + 7, topY); ctx.lineTo(ufo.x + hwF, fb); ctx.lineTo(ufo.x - hwF, fb); ctx.closePath(); ctx.fill();
        const foot = ctx.createRadialGradient(ufo.x, fb, 0, ufo.x, fb, hwF * 1.3); foot.addColorStop(0, "rgba(255,255,244,.45)"); foot.addColorStop(1, "rgba(255,255,244,0)");
        ctx.fillStyle = foot; ctx.fillRect(ufo.x - hwF * 1.4, fb - hwF * 0.5, hwF * 2.8, hwF);
        ctx.globalCompositeOperation = "source-over";
      }
      drawUfo(ufo.x, ufo.y, ufo.tilt, beam);
      for (const wv of waves) { const t = Math.max(0, (now - wv.born) / 900); ctx.strokeStyle = `rgba(255,255,248,${0.5 * (1 - t)})`; ctx.lineWidth = 1; ctx.beginPath(); ctx.ellipse(wv.x, wv.y, t * (page ? 320 : 170), t * (page ? 320 : 170) / 2.2, 0, 0, TAU); ctx.stroke(); }
    },
  };
  function depthSize(y) { return 1.3 + ((y - floorTop) / Math.max(1, floorBot - floorTop)) * 1.7; }
  function drawUfo(x, y, tilt, on) {
    ctx.save(); ctx.translate(x, y); ctx.rotate(clamp(tilt, -0.35, 0.35));
    const s = page ? 1.3 : 1;
    ctx.fillStyle = "rgba(255,255,248,.2)"; ctx.beginPath(); ctx.ellipse(0, 0, 26 * s, 7 * s, 0, 0, TAU); ctx.fill();
    const body = ctx.createLinearGradient(0, -6 * s, 0, 7 * s); body.addColorStop(0, "#f2f2ee"); body.addColorStop(1, "#8d8d88");
    ctx.fillStyle = body; ctx.beginPath(); ctx.ellipse(0, 0, 18 * s, 5.5 * s, 0, 0, TAU); ctx.fill();
    ctx.fillStyle = on ? "#fffff4" : "#cfd8cf"; ctx.beginPath(); ctx.ellipse(0, -3 * s, 8 * s, 6 * s, 0, Math.PI, TAU); ctx.fill();
    ctx.strokeStyle = "rgba(255,255,248,.55)"; ctx.lineWidth = 1;
    for (let i = 0; i < 10; i++) { const a = (i / 10) * TAU; ctx.beginPath(); ctx.moveTo(Math.cos(a) * 20 * s, Math.sin(a) * 6 * s); ctx.lineTo(Math.cos(a) * 26 * s, Math.sin(a) * 8 * s); ctx.stroke(); }
    ctx.restore();
  }
});
