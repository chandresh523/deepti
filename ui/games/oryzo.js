// THERMAL / DRIFT (oryzo.ai): a heat dial drifts across a dark desk. Dwell on cork coasters to ignite them, chain ignitions for a combo, stay out of the cold voids.
import { TAU, clamp, dist, txt, pops } from "./kit.js";

const PAL = { bg: "#100904", cork: "#c9985a", corkD: "#8f6a37", ember: "#dc5000", hot: "#ffb36b", cold: "#0b1a2e", coldEdge: "#4d8dff", ink: "#ffedd7" };
const FONT = '"AB Jost","Futura","Helvetica Neue",sans-serif';

function create({ rng, w, h, sfx }) {
  let W = w, H = h, t = 0, score = 0, over = false, heat = 1, combo = 0, comboT = 0, hurtAt = 0;
  const me = { x: W / 2, y: H / 2, vx: 0, vy: 0, tx: null, ty: null, down: false };
  const keys = { up: 0, down: 0, left: 0, right: 0 };
  const coasters = [], voids = [], p = pops();
  let spawnC = 0.2, spawnV = 5;

  function update(dt) {
    t += dt; heat -= dt * 0.045;
    const ax = (keys.right - keys.left) * 1100, ay = (keys.down - keys.up) * 1100;
    me.vx += ax * dt; me.vy += ay * dt;
    if (me.tx !== null) { const d = dist(me.tx, me.ty, me.x, me.y); if (d > 6) { me.vx += ((me.tx - me.x) / d) * 900 * dt; me.vy += ((me.ty - me.y) / d) * 900 * dt; } }
    const drag = Math.pow(0.06, dt); me.vx *= drag; me.vy *= drag;
    me.x = clamp(me.x + me.vx * dt, 18, W - 18); me.y = clamp(me.y + me.vy * dt, 18, H - 18);
    spawnC -= dt;
    if (spawnC <= 0 && coasters.length < 9) { spawnC = Math.max(0.55, 1.15 - t / 150); coasters.push({ x: 50 + rng() * (W - 100), y: 50 + rng() * (H - 100), r: 24 + rng() * 8, heat: 0, lit: false, life: 7 }); }
    spawnV -= dt;
    if (spawnV <= 0 && voids.length < 5) { spawnV = Math.max(2.4, 5.2 - t / 35); const a = rng() * TAU; voids.push({ x: 40 + rng() * (W - 80), y: 40 + rng() * (H - 80), vx: Math.cos(a) * 18, vy: Math.sin(a) * 18, max: 56 + rng() * 40, age: 0 }); }
    comboT -= dt; if (comboT <= 0) combo = 0;
    for (let i = coasters.length - 1; i >= 0; i--) {
      const c = coasters[i]; c.life -= dt;
      if (!c.lit && dist(me.x, me.y, c.x, c.y) < c.r + 14) {
        c.heat += dt * 1.7;
        if (c.heat >= 1) {
          c.lit = true; c.life = 1.4; combo = comboT > 0 ? combo + 1 : 1; comboT = 2.2;
          const pts = 10 * Math.min(combo, 8); score += pts; heat = Math.min(1, heat + 0.16);
          p.add(combo > 1 ? `+${pts}  x${combo}` : `+${pts}`, c.x, c.y - c.r, PAL.hot, 14 + Math.min(combo, 8)); sfx(combo >= 4 ? "chain" : "good");
        }
      } else if (!c.lit) c.heat = Math.max(0, c.heat - dt * 0.5);
      if (c.life <= 0) coasters.splice(i, 1);
    }
    for (let i = voids.length - 1; i >= 0; i--) {
      const v = voids[i]; v.age += dt; v.x += v.vx * dt; v.y += v.vy * dt;
      v.r = v.max * Math.min(1, v.age / 3) * (v.age > 7 ? Math.max(0, 1 - (v.age - 7) / 2) : 1);
      if (v.age > 9) { voids.splice(i, 1); continue; }
      if (dist(me.x, me.y, v.x, v.y) < v.r * 0.9 + 10) { heat -= dt * 0.6; combo = 0; if (t - hurtAt > 0.4) { hurtAt = t; sfx("hit"); } }
    }
    p.update(dt);
    if (heat <= 0) { heat = 0; over = true; }
  }

  function draw(c, now, dpr = 1) {
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    scene(c, W, H, { t, now, me, coasters, voids, heat, combo, score });
    p.draw(c, FONT);
  }
  return {
    get score() { return score; }, get over() { return over; },
    status: () => `HEAT ${Math.round(heat * 100)}%  ·  COMBO x${combo || 1}`,
    resize(nw, nh) { W = nw; H = nh; },
    key(name, down) { if (name in keys) keys[name] = down ? 1 : 0; },
    pointer(type, x, y) { if (type === "down") { me.down = true; me.tx = x; me.ty = y; } else if (type === "up") { me.down = false; } else if (me.down) { me.tx = x; me.ty = y; } },
    update, draw,
  };
}

function scene(c, W, H, s) {
  c.fillStyle = PAL.bg; c.fillRect(0, 0, W, H);
  c.fillStyle = "rgba(255,237,215,.05)";
  for (let y = 14; y < H; y += 28) for (let x = 14; x < W; x += 28) c.fillRect(x, y, 2, 2);
  for (const v of s.voids) {
    if (v.r <= 1) continue;
    const g = c.createRadialGradient(v.x, v.y, 0, v.x, v.y, v.r); g.addColorStop(0, "#050c16"); g.addColorStop(0.8, PAL.cold); g.addColorStop(1, "rgba(77,141,255,.35)");
    c.fillStyle = g; c.beginPath(); c.arc(v.x, v.y, v.r, 0, TAU); c.fill();
    c.strokeStyle = PAL.coldEdge; c.globalAlpha = 0.5; c.lineWidth = 1; c.stroke(); c.globalAlpha = 1;
  }
  for (const k of s.coasters) {
    if (k.lit) { const g = c.createRadialGradient(k.x, k.y, 2, k.x, k.y, k.r * 2.8); g.addColorStop(0, "rgba(255,179,107,.85)"); g.addColorStop(1, "rgba(220,80,0,0)"); c.fillStyle = g; c.beginPath(); c.arc(k.x, k.y, k.r * 2.8, 0, TAU); c.fill(); }
    c.fillStyle = k.lit ? PAL.hot : PAL.cork; c.beginPath(); c.arc(k.x, k.y, k.r, 0, TAU); c.fill();
    c.strokeStyle = PAL.corkD; c.lineWidth = 2; c.stroke();
    c.strokeStyle = PAL.ember; c.lineWidth = 3; c.beginPath(); c.arc(k.x, k.y, k.r + 5, -Math.PI / 2, -Math.PI / 2 + TAU * k.heat); c.stroke();
  }
  const m = s.me, g = c.createRadialGradient(m.x, m.y, 2, m.x, m.y, 40); g.addColorStop(0, `rgba(255,179,107,${0.3 + s.heat * 0.5})`); g.addColorStop(1, "rgba(220,80,0,0)");
  c.fillStyle = g; c.beginPath(); c.arc(m.x, m.y, 40, 0, TAU); c.fill();
  c.strokeStyle = PAL.ink; c.lineWidth = 2; c.beginPath(); c.arc(m.x, m.y, 14, 0, TAU); c.stroke();
  c.strokeStyle = PAL.ember; c.lineWidth = 4; c.beginPath(); c.arc(m.x, m.y, 14, -Math.PI / 2, -Math.PI / 2 + TAU * clamp(s.heat, 0, 1)); c.stroke();
  c.fillStyle = PAL.ember; c.fillRect(20, 18, (W - 40) * clamp(s.heat, 0, 1), 4); c.fillStyle = "rgba(255,237,215,.15)"; c.fillRect(20 + (W - 40) * clamp(s.heat, 0, 1), 18, (W - 40) * (1 - clamp(s.heat, 0, 1)), 4);
  txt(c, `COMBO x${s.combo || 1}`, 20, 44, { size: 12, color: PAL.hot, font: FONT, weight: 700 });
}

export default {
  id: "thermal-drift", themeId: "oryzo", title: "THERMAL / DRIFT", sfx: "0° → 212°",
  sub: "Steer the heat dial over cork coasters to ignite them. Chain ignitions. Avoid the cold voids.",
  help: "ARROWS / WASD drift  ·  or click and hold to steer  ·  P pauses",
  create,
  preview(c, W, H, t) {
    const me = { x: W / 2 + Math.cos(t * 0.9) * W * 0.3, y: H / 2 + Math.sin(t * 1.3) * H * 0.25 };
    scene(c, W, H, { t, me, heat: 0.7 + Math.sin(t) * 0.2, combo: 1 + Math.floor(t) % 4, score: 0,
      coasters: [{ x: W * 0.25, y: H * 0.3, r: 14, heat: (t % 2) / 2, lit: false }, { x: W * 0.72, y: H * 0.65, r: 14, heat: 1, lit: true }, { x: W * 0.5, y: H * 0.78, r: 14, heat: 0.3, lit: false }],
      voids: [{ x: W * 0.8, y: H * 0.25, r: 22 + Math.sin(t) * 4 }] });
  },
};
