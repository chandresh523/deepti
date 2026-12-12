/* A DAY (aday.daikifujita.com): one seaside road, graded by the hour and the season.
   The sky follows your real clock. Scroll to scrub the hour (it drifts back to now). A sunset or a night
   changes the browser itself: this scene sets html[data-sky] and tokens.css re-inks the whole chrome.
   Move the pointer and the cyclist rolls; click and the season throws petals, sparks, leaves or snow. */
AbScene.register("aday", (env) => {
  const { ctx, util, page } = env;
  const { TAU, clamp, mix, rng, noise } = util;
  const root = document.documentElement;
  // [hour, zenith, horizon] after the site's own grades (blue hour, dawn, winter day, evening)
  const KEYS = [
    [0, "#05071c", "#0d1240"], [4.5, "#0a0e30", "#1c2a6e"], [5.75, "#1c2a6e", "#d9703a"], [7, "#4f8fb0", "#f2c79a"], [9, "#2f9a96", "#bfe3dc"],
    [13, "#2f9a96", "#e8f0ee"], [16.5, "#3d8fa0", "#e9d3a8"], [18, "#6b4a6e", "#e08a4a"], [19, "#3a2a5a", "#c9573a"], [20.2, "#14173c", "#7a2f22"],
    [21.6, "#070a28", "#1a1f55"], [24, "#05071c", "#0d1240"],
  ];
  const season = (() => { const m = new Date().getMonth(); return m >= 2 && m <= 4 ? "spring" : m >= 5 && m <= 7 ? "summer" : m >= 8 && m <= 10 ? "autumn" : "winter"; })();
  const FALL = { spring: ["#d9b8c4", "#f2d6df"], summer: ["#fff2c0", "#ffe08a"], autumn: ["#c9783a", "#a65a2e"], winter: ["#e8f0ee", "#ffffff"] }[season];
  let w = 0, h = 0, hz = 0, off = 0, offIdle = 0, hv = null, skyState = "", skySince = 0, stars = [], bits = [], dashes = [];
  const rider = { x: 0.3, v: 0, wheel: 0 };
  const cur = { x: 0, in: false, lastX: 0 };

  const realHour = () => { const d = new Date(); return d.getHours() + d.getMinutes() / 60; };
  function grade(hr) {
    let i = 0; while (i < KEYS.length - 2 && hr >= KEYS[i + 1][0]) i++;
    const [h0, z0, o0] = KEYS[i], [h1, z1, o1] = KEYS[i + 1], t = clamp((hr - h0) / (h1 - h0), 0, 1);
    return { top: mix(z0, z1, t), hor: mix(o0, o1, t) };
  }
  const lumOf = (rgb) => { const m = rgb.match(/\d+/g).map(Number); return (0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2]) / 255; };

  function resize(W, H) {
    w = W; h = H; hz = page ? H * 0.58 : env.focal.y1 * 0.62;
    const r = rng(9); stars = Array.from({ length: page ? 160 : 70 }, () => ({ x: r() * w, y: r() * hz * 0.9, s: 0.5 + r() * 1.3, p: r() * TAU }));
    dashes = Array.from({ length: page ? 90 : 36 }, () => ({ x: r() * w, y: hz + 3 + r() * ((page ? h : env.focal.y1) - hz - 8), l: 8 + r() * 40, v: 0.15 + r() * 0.5 }));
    bits = Array.from({ length: page ? 70 : 26 }, () => bit(r, true));
  }
  function bit(r = Math.random, anywhere = false) {
    return { x: r() * w, y: anywhere ? r() * (page ? h : env.focal.y1) : -6, vx: -0.15 + r() * 0.4, vy: 0.2 + r() * 0.5, a: r() * TAU, va: (r() - 0.5) * 0.05, s: 1.6 + r() * 2.6, c: r() < 0.5 ? FALL[0] : FALL[1], life: 1 };
  }
  function setSky(night, lum, now) {
    const want = night ? "night" : lum < 0.075 ? "night" : lum < 0.26 ? "dusk" : "day";
    if (want !== skyState) { if (now - skySince < 700 && skyState) return; skyState = want; skySince = now; root.dataset.sky = want; }
  }

  return {
    ambient: true, fps: 20, resize,
    wheel(dy) { off += dy * 0.01; offIdle = performance.now(); },
    mood() { skyState = ""; },
    destroy() { delete root.dataset.sky; },
    cursor(x) {
      if (x == null) { cur.in = false; return; }
      if (cur.in) rider.v += Math.min(14, Math.abs(x - cur.lastX)) * 0.0009;
      cur.lastX = x; cur.x = x; cur.in = true;
    },
    down(x, y) { for (let i = 0; i < 26; i++) { const b = bit(); b.x = x + (Math.random() - 0.5) * 30; b.y = y + (Math.random() - 0.5) * 12; b.vx = (Math.random() - 0.5) * 3; b.vy = -1.5 - Math.random() * 1.5; b.life = 1.4; bits.push(b); } if (bits.length > 160) bits.splice(0, bits.length - 160); },
    draw(now, dt) {
      const k = Math.min(3, dt / 16.7 || 1), night = env.night();
      if (now - offIdle > 9000) off *= Math.pow(0.97, k);
      const target = night ? 23.2 : (realHour() + off + 24) % 24;
      hv = hv == null ? target : hv + (((target - hv + 36) % 24) - 12) * 0.12; hv = (hv + 24) % 24;
      const g = grade(hv), floorY = page ? h : env.focal.y1;
      const sk = ctx.createLinearGradient(0, 0, 0, hz); sk.addColorStop(0, g.top); sk.addColorStop(1, g.hor); ctx.fillStyle = sk; ctx.fillRect(0, 0, w, hz + 1);
      const lum = lumOf(mix(g.top, g.hor, 0.5)); setSky(night, lum, now);
      const nightness = clamp((0.22 - lum) / 0.18, 0, 1);
      for (const s of stars) { ctx.fillStyle = `rgba(255,248,231,${nightness * (0.35 + 0.35 * Math.sin(now / 900 + s.p))})`; ctx.fillRect(s.x, s.y, s.s, s.s); }
      // sun by day, moon by night, on one arc
      const day = hv >= 5.5 && hv <= 19.2, t = day ? (hv - 5.5) / 13.7 : ((hv + (hv < 5.5 ? 24 : 0)) - 19.2) / 10.3;
      const bx = w * (0.08 + 0.84 * clamp(t, 0, 1)), by = hz - Math.sin(clamp(t, 0, 1) * Math.PI) * hz * 0.82, low = 1 - Math.sin(clamp(t, 0, 1) * Math.PI);
      const col = day ? mix("#fff2c0", "#ff8a3c", low * low) : "rgb(238,238,226)", R = (day ? 15 : 11) * (page ? 1.6 : 1);
      const glow = ctx.createRadialGradient(bx, by, 0, bx, by, R * 6); glow.addColorStop(0, day ? "rgba(255,226,160,.5)" : "rgba(220,226,255,.22)"); glow.addColorStop(1, "rgba(255,226,160,0)");
      ctx.fillStyle = glow; ctx.fillRect(bx - R * 6, by - R * 6, R * 12, R * 12);
      ctx.fillStyle = col; ctx.beginPath(); ctx.arc(bx, by, R, 0, TAU); ctx.fill();
      if (!day) { ctx.fillStyle = g.top; ctx.beginPath(); ctx.arc(bx + R * 0.45, by - R * 0.2, R * 0.9, 0, TAU); ctx.fill(); }
      // coast: a low hill to the left, the sea, the road
      ctx.fillStyle = mix(g.top, "#0b1d1c", 0.62); ctx.beginPath(); ctx.moveTo(0, hz);
      for (let x = 0; x <= w * 0.36; x += 8) ctx.lineTo(x, hz - (noise(x * 0.012, 4) * 0.7 + 0.3) * (page ? 48 : 16) * (1 - x / (w * 0.4)));
      ctx.lineTo(w * 0.36, hz); ctx.closePath(); ctx.fill();
      const sea = ctx.createLinearGradient(0, hz, 0, floorY); sea.addColorStop(0, mix(g.hor, g.top, 0.25)); sea.addColorStop(1, mix(g.top, "#04101a", 0.45)); ctx.fillStyle = sea; ctx.fillRect(0, hz, w, floorY - hz);
      ctx.fillStyle = col; ctx.globalAlpha = 0.28; ctx.fillRect(bx - 2, hz, 4, (floorY - hz) * 0.9); ctx.globalAlpha = 1;
      ctx.fillStyle = day ? "rgba(255,255,255,.34)" : "rgba(220,230,255,.22)";
      for (const d of dashes) { d.x += d.v * k; if (d.x > w + 40) d.x = -d.l; ctx.fillRect(d.x, d.y + Math.sin(now / 700 + d.l) * 0.8, d.l, 1); }
      const roadY = floorY - (page ? 46 : 10);
      ctx.fillStyle = mix(g.top, "#0a0e0e", 0.7); ctx.fillRect(0, roadY, w, floorY - roadY);
      ctx.fillStyle = "rgba(255,248,231,.35)"; ctx.fillRect(0, roadY, w, 1);
      // the rider
      rider.v *= Math.pow(0.9, k); rider.x = (rider.x + rider.v * k * 0.04 + 0.00035 * k) % 1.1; // a gentle idle glide; pointer speed (rider.v) adds to it rider.wheel += rider.v * 0.6 * k;
      cycle((rider.x - 0.05) * w, roadY, (page ? 1.7 : 1), night || skyState !== "day" ? "#ffd9a0" : "#b3272a", rider.wheel);
      // season
      for (let i = bits.length - 1; i >= 0; i--) {
        const b = bits[i]; b.x += b.vx * k; b.y += b.vy * k; b.a += b.va * k; b.vy += b.life > 1 ? 0.04 * k : 0; b.life -= b.life > 1 ? 0.01 * k : 0;
        if (b.y > floorY + 6 || b.x < -10 || b.x > w + 10) { if (i < (page ? 70 : 26)) bits[i] = bit(); else bits.splice(i, 1); continue; }
        ctx.save(); ctx.translate(b.x, b.y); ctx.rotate(b.a); ctx.fillStyle = b.c; ctx.globalAlpha = 0.85;
        if (season === "winter" || season === "summer") ctx.fillRect(-b.s / 2, -b.s / 2, b.s, b.s); else { ctx.beginPath(); ctx.ellipse(0, 0, b.s, b.s * 0.55, 0, 0, TAU); ctx.fill(); }
        ctx.restore();
      }
      ctx.globalAlpha = 1;
    },
  };
  function cycle(x, y, s, jacket, ang) {
    ctx.save(); ctx.translate(x, y); ctx.scale(s, s); ctx.strokeStyle = "#0a0e0e"; ctx.fillStyle = "#0a0e0e"; ctx.lineWidth = 1.4;
    for (const wx of [-9, 9]) { ctx.beginPath(); ctx.arc(wx, -6, 6, 0, TAU); ctx.stroke(); for (let i = 0; i < 4; i++) { const a = ang + (i * Math.PI) / 4; ctx.beginPath(); ctx.moveTo(wx + Math.cos(a) * 6, -6 + Math.sin(a) * 6); ctx.lineTo(wx - Math.cos(a) * 6, -6 - Math.sin(a) * 6); ctx.stroke(); } }
    ctx.beginPath(); ctx.moveTo(-9, -6); ctx.lineTo(-1, -13); ctx.lineTo(9, -6); ctx.moveTo(-1, -13); ctx.lineTo(-3, -6); ctx.stroke();
    ctx.fillStyle = jacket; ctx.beginPath(); ctx.moveTo(-3, -14); ctx.lineTo(3, -20); ctx.lineTo(6, -17); ctx.lineTo(0, -12); ctx.closePath(); ctx.fill();
    ctx.fillStyle = "#0a0e0e"; ctx.beginPath(); ctx.arc(4, -23, 2.6, 0, TAU); ctx.fill();
    ctx.restore();
  }
});
