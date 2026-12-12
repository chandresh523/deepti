// COASTLINE / RUN (A Day): a cyclist rides an endless coast road. Jump the rocks, duck the gulls, collect sun tokens; the sky moves from dawn to dusk as you go.
import { TAU, clamp, lerp, txt, pops } from "./kit.js";

const FONT = '"AB Figtree","Helvetica Neue",sans-serif';
const SKY = [["#ffd9b0", "#ffb38a"], ["#9fd8f0", "#e8f6ff"], ["#ffcf8a", "#ff8a5c"], ["#2b2f6b", "#8a5c9c"]];

function create({ rng, w, h, sfx }) {
  let W = w, H = h, t = 0, score = 0, over = false, dist = 0, tok = 0, jumpBuf = 0, duck = false;
  const me = { y: 0, vy: 0, air: false }, obs = [], toks = [], p = pops();
  let next = 1.2;
  const gy = () => H * 0.76, speed = () => 260 + Math.min(260, t * 4.5);

  const jump = () => { if (!me.air) { me.vy = -620; me.air = true; sfx("jump"); } else jumpBuf = 0.12; };
  function update(dt) {
    t += dt; const v = speed(); dist += v * dt; score = Math.floor(dist / 12) + tok * 25;
    me.vy += 1750 * dt; me.y += me.vy * dt;
    if (me.y >= 0) { me.y = 0; me.vy = 0; if (me.air) { me.air = false; if (jumpBuf > 0) jump(); } }
    jumpBuf -= dt;
    next -= dt;
    if (next <= 0) {
      next = Math.max(0.65, 1.5 - t / 70) + rng() * 0.7;
      const r = rng();
      if (r < 0.45) obs.push({ k: "rock", x: W + 40, w: 34, h: 30 });
      else if (r < 0.75) obs.push({ k: "gull", x: W + 40, w: 40, h: 16, y: 54 });
      else toks.push({ x: W + 40, y: 40 + rng() * 90 });
      if (rng() < 0.4) toks.push({ x: W + 160, y: 30 + rng() * 100 });
    }
    for (let i = obs.length - 1; i >= 0; i--) {
      const o = obs[i]; o.x -= v * dt;
      const mx = W * 0.2, my = me.y - (duck && !me.air ? 0 : 0), bodyH = duck && !me.air ? 26 : 46;
      const hitX = Math.abs(o.x - mx) < o.w / 2 + 12;
      const oy = o.k === "rock" ? -o.h / 2 : -(o.y) - 8;
      const hitY = o.k === "rock" ? my > -o.h + 6 : (duck && !me.air ? false : my - bodyH < oy + 10 && my > oy - 20);
      if (hitX && hitY) { over = true; sfx("hit"); return; }
      if (o.x < -60) obs.splice(i, 1);
    }
    for (let i = toks.length - 1; i >= 0; i--) {
      const k = toks[i]; k.x -= v * dt;
      if (Math.abs(k.x - W * 0.2) < 26 && Math.abs(-k.y - (me.y - 26)) < 34) { toks.splice(i, 1); tok++; p.add("+25", k.x, gy() - k.y - 14, "#ff8a2a", 15); sfx("good"); continue; }
      if (k.x < -30) toks.splice(i, 1);
    }
    p.update(dt);
  }
  function draw(c, now, dpr = 1) { c.setTransform(dpr, 0, 0, dpr, 0, 0); scene(c, W, H, { t, dist, me, obs, toks, duck, gy: gy(), tok }); p.draw(c, FONT); }
  return {
    get score() { return score; }, get over() { return over; },
    status: () => `SUN ${tok}  ·  ${Math.floor(dist / 100)} m`,
    resize(nw, nh) { W = nw; H = nh; },
    key(name, down) { if ((name === "up" || name === "action") && down) jump(); if (name === "down") duck = down; },
    pointer(type, x, y) { if (type === "down") { if (y > H * 0.62) duck = true, setTimeout(() => (duck = false), 380); else jump(); } },
    update, draw,
  };
}

function scene(c, W, H, s) {
  const phase = ((s.dist / 6000) % 1) * SKY.length, a = SKY[Math.floor(phase) % SKY.length], b = SKY[(Math.floor(phase) + 1) % SKY.length], f = phase % 1;
  const mix = (x, y) => { const p = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)); const A = p(x), B = p(y); return `rgb(${A.map((v, i) => Math.round(lerp(v, B[i], f))).join(",")})`; };
  const g = c.createLinearGradient(0, 0, 0, s.gy); g.addColorStop(0, mix(a[0], b[0])); g.addColorStop(1, mix(a[1], b[1])); c.fillStyle = g; c.fillRect(0, 0, W, H);
  const sx = W * (0.85 - 0.6 * f), sy = s.gy * (0.55 - Math.sin(f * Math.PI) * 0.3);
  c.fillStyle = "#fff6d6"; c.beginPath(); c.arc(sx, sy, 34, 0, TAU); c.fill();
  c.fillStyle = "rgba(60,90,120,.35)"; c.beginPath(); c.moveTo(0, s.gy);
  for (let x = 0; x <= W; x += 30) c.lineTo(x, s.gy - 60 - Math.sin((x + s.dist * 0.05) * 0.012) * 36 - Math.sin((x + s.dist * 0.05) * 0.03) * 10);
  c.lineTo(W, s.gy); c.fill();
  c.fillStyle = "#4a90b8"; c.fillRect(0, s.gy - 8, W, 8);
  c.fillStyle = "#3a3a42"; c.fillRect(0, s.gy, W, H - s.gy);
  c.fillStyle = "rgba(255,246,214,.8)"; for (let x = -((s.dist) % 80); x < W; x += 80) c.fillRect(x, s.gy + 26, 40, 3);
  for (const k of s.toks) { c.fillStyle = "#ffb02a"; c.beginPath(); c.arc(k.x, s.gy - k.y, 9, 0, TAU); c.fill(); c.strokeStyle = "#ffb02a"; c.lineWidth = 2; for (let i = 0; i < 8; i++) { const an = (i / 8) * TAU + s.t; c.beginPath(); c.moveTo(k.x + Math.cos(an) * 12, s.gy - k.y + Math.sin(an) * 12); c.lineTo(k.x + Math.cos(an) * 16, s.gy - k.y + Math.sin(an) * 16); c.stroke(); } }
  for (const o of s.obs) {
    if (o.k === "rock") { c.fillStyle = "#6b6b74"; c.beginPath(); c.moveTo(o.x - o.w / 2, s.gy); c.lineTo(o.x - 8, s.gy - o.h); c.lineTo(o.x + 10, s.gy - o.h + 6); c.lineTo(o.x + o.w / 2, s.gy); c.fill(); }
    else { const fl = Math.sin(s.t * 14) * 8; c.strokeStyle = "#fff"; c.lineWidth = 4; c.beginPath(); c.moveTo(o.x - 20, s.gy - o.y + fl); c.quadraticCurveTo(o.x - 8, s.gy - o.y - 10, o.x, s.gy - o.y); c.quadraticCurveTo(o.x + 8, s.gy - o.y - 10, o.x + 20, s.gy - o.y + fl); c.stroke(); }
  }
  const x = W * 0.2, y = s.gy + s.me.y, sc = s.duck && !s.me.air ? 0.75 : 1;
  c.save(); c.translate(x, y); c.scale(1, sc);
  c.strokeStyle = "#b3272a"; c.lineWidth = 3;
  for (const dx of [-18, 18]) { c.beginPath(); c.arc(dx, -12, 12, 0, TAU); c.stroke(); }
  c.beginPath(); c.moveTo(-18, -12); c.lineTo(-4, -28); c.lineTo(14, -28); c.lineTo(18, -12); c.moveTo(-4, -28); c.lineTo(2, -12); c.stroke();
  c.fillStyle = "#24231f"; c.fillRect(-4, -52, 10, 22); c.beginPath(); c.arc(3, -58, 6, 0, TAU); c.fill();
  c.restore();
  txt(c, `${Math.floor(s.dist / 100)} m`, W - 18, 28, { size: 14, color: "#24231f", align: "right", font: FONT, weight: 700 });
}

export default {
  id: "coastline-run", themeId: "aday", title: "COASTLINE / RUN", sfx: "☀ → ☾",
  sub: "Ride the coast road from dawn to dusk. Jump rocks, duck gulls, collect the sun.",
  help: "SPACE / ↑ jump  ·  ↓ duck  ·  click above the road to jump, below to duck",
  create,
  preview(c, W, H, t) {
    scene(c, W, H, { t, dist: t * 700, me: { y: -Math.max(0, Math.sin(t * 2.2)) * 50 }, duck: false, gy: H * 0.76, tok: 0,
      obs: [{ k: "rock", x: ((W * 1.2 - t * 180) % (W + 60)) + 20, w: 34, h: 30 }], toks: [{ x: W * 0.55, y: 70 }, { x: W * 0.68, y: 90 }] });
  },
};
