// BEAM / SWEEP (exp-abduction.lusion.co): fly the saucer over a greyscale valley and sweep the tractor beam across the crowd. Dodge the flares.
import { TAU, clamp, txt, pops, pips } from "./kit.js";

const PAL = { bg: "#1b1a1a", far: "#262424", near: "#1f1d1d", beam: "#dfeddf", fig: "#c9c9c9", flare: "#ffffff", ink: "#efefef" };
const FONT = '"AB Hanken Grotesk","Helvetica Neue",sans-serif';

function create({ rng, w, h, sfx }) {
  let W = w, H = h, t = 0, score = 0, over = false, shield = 3, energy = 1, beamOn = false, hold = false, ptrDown = false, lastGrab = -9, batch = 0, hurtAt = -9, tx = null;
  const ufo = { x: W / 2, vx: 0 };
  const keys = { left: 0, right: 0 };
  const figs = [], flares = [], p = pops();
  let spawnF = 0.3, spawnX = 2;
  const ground = () => H * 0.84, ufoY = () => H * 0.17;

  function update(dt) {
    t += dt;
    ufo.vx += (keys.right - keys.left) * 1500 * dt;
    if (tx !== null) ufo.vx += clamp((tx - ufo.x) * 9, -900, 900) * dt * 4;
    ufo.vx *= Math.pow(0.02, dt); ufo.x = clamp(ufo.x + ufo.vx * dt, 40, W - 40);
    beamOn = (hold || ptrDown) && energy > 0.02;
    energy = clamp(energy + (beamOn ? -0.32 : 0.22) * dt, 0, 1);
    if (energy <= 0.02 && (hold || ptrDown)) beamOn = false;
    spawnF -= dt;
    if (spawnF <= 0 && figs.length < 16) { spawnF = 0.8 + rng() * 0.6; const dir = rng() < 0.5 ? -1 : 1; figs.push({ x: dir > 0 ? -10 : W + 10, y: ground(), vx: dir * (22 + rng() * 26), lift: 0, up: false }); }
    spawnX -= dt;
    if (spawnX <= 0) { spawnX = Math.max(0.7, 2.4 - t / 45); flares.push({ x: clamp(ufo.x + (rng() - 0.5) * 220, 20, W - 20), y: -10, vy: 190 + rng() * 80 + t * 1.2 }); }
    const half = 58 + 0.0 * W;
    for (let i = figs.length - 1; i >= 0; i--) {
      const f = figs[i];
      const inBeam = beamOn && Math.abs(f.x - ufo.x) < half * (0.35 + 0.65 * ((f.y - ufoY()) / (ground() - ufoY())));
      if (inBeam) { f.up = true; f.y -= 150 * dt; f.x += (ufo.x - f.x) * 1.6 * dt; }
      else if (f.up) { f.y += 220 * dt; if (f.y >= ground()) { f.y = ground(); f.up = false; } }
      else f.x += f.vx * dt;
      if (f.y <= ufoY() + 14) {
        batch = t - lastGrab < 0.8 ? batch + 1 : 1; lastGrab = t;
        const pts = 10 * Math.min(batch, 6); score += pts; p.add(batch > 1 ? `+${pts} x${batch}` : `+${pts}`, f.x, f.y - 6, PAL.beam, 13 + Math.min(batch, 6)); sfx(batch >= 3 ? "chain" : "good");
        figs.splice(i, 1); continue;
      }
      if (f.x < -20 || f.x > W + 20) figs.splice(i, 1);
    }
    for (let i = flares.length - 1; i >= 0; i--) {
      const f = flares[i]; f.y += f.vy * dt;
      if (Math.abs(f.x - ufo.x) < 34 && Math.abs(f.y - ufoY()) < 16) { flares.splice(i, 1); shield--; hurtAt = t; sfx("hit"); if (shield <= 0) over = true; continue; }
      if (f.y > H) flares.splice(i, 1);
    }
    p.update(dt);
  }
  function draw(c, now, dpr = 1) { c.setTransform(dpr, 0, 0, dpr, 0, 0); scene(c, W, H, { t, ufo, figs, flares, beamOn, energy, shield, hurt: t - hurtAt < 0.3, gy: ground(), uy: ufoY() }); p.draw(c, FONT); }
  return {
    get score() { return score; }, get over() { return over; },
    status: () => `SHIELD ${shield}  ·  BEAM ${Math.round(energy * 100)}%`,
    resize(nw, nh) { W = nw; H = nh; },
    key(name, down) { if (name === "left" || name === "right") keys[name] = down ? 1 : 0; else if (name === "action" || name === "down") hold = down; },
    pointer(type, x) { if (type === "down") { ptrDown = true; tx = x; } else if (type === "up") ptrDown = false; else tx = x; },
    update, draw,
  };
}

function scene(c, W, H, s) {
  const g = c.createLinearGradient(0, 0, 0, H); g.addColorStop(0, "#2a2828"); g.addColorStop(1, PAL.bg); c.fillStyle = g; c.fillRect(0, 0, W, H);
  c.fillStyle = PAL.far; c.beginPath(); c.moveTo(0, H);
  for (let x = 0; x <= W; x += 40) c.lineTo(x, s.gy - 40 - Math.abs(Math.sin(x * 0.011)) * 60 - Math.sin(x * 0.03) * 12);
  c.lineTo(W, H); c.fill();
  c.fillStyle = PAL.near; c.fillRect(0, s.gy, W, H - s.gy);
  if (s.beamOn) {
    const bg = c.createLinearGradient(0, s.uy, 0, s.gy); bg.addColorStop(0, "rgba(223,237,223,.6)"); bg.addColorStop(1, "rgba(223,237,223,.08)");
    c.fillStyle = bg; c.beginPath(); c.moveTo(s.ufo.x - 18, s.uy + 6); c.lineTo(s.ufo.x + 18, s.uy + 6); c.lineTo(s.ufo.x + 62, s.gy); c.lineTo(s.ufo.x - 62, s.gy); c.fill();
  }
  for (const f of s.figs) {
    c.fillStyle = f.up ? PAL.beam : PAL.fig; c.beginPath(); c.arc(f.x, f.y - 14, 3, 0, TAU); c.fill();
    c.fillRect(f.x - 3, f.y - 11, 6, 8); c.fillRect(f.x - 3, f.y - 3, 2, 4); c.fillRect(f.x + 1, f.y - 3, 2, 4);
  }
  for (const f of s.flares) { const fg = c.createLinearGradient(f.x, f.y - 40, f.x, f.y); fg.addColorStop(0, "rgba(255,255,255,0)"); fg.addColorStop(1, "#fff"); c.strokeStyle = fg; c.lineWidth = 4; c.beginPath(); c.moveTo(f.x, f.y - 40); c.lineTo(f.x, f.y); c.stroke(); }
  const x = s.ufo.x, y = s.uy;
  c.fillStyle = s.hurt ? "#fff" : "#8e978e"; c.beginPath(); c.ellipse(x, y, 40, 11, 0, 0, TAU); c.fill();
  c.fillStyle = PAL.beam; c.beginPath(); c.ellipse(x, y - 6, 18, 11, 0, Math.PI, TAU); c.fill();
  pips(c, s.shield, 3, 16, 16, PAL.beam);
  c.fillStyle = "rgba(255,255,255,.15)"; c.fillRect(16, 36, 120, 4); c.fillStyle = PAL.beam; c.fillRect(16, 36, 120 * clamp(s.energy, 0, 1), 4);
}

export default {
  id: "beam-sweep", themeId: "abduction", title: "BEAM / SWEEP", sfx: "▲ ░░░ ▲",
  sub: "Hold the tractor beam and sweep it across the crowd. Several at once multiplies. Flares cost shield.",
  help: "← → move  ·  HOLD SPACE for the beam  ·  or click and drag  ·  P pauses",
  create,
  preview(c, W, H, t) {
    const ufo = { x: W / 2 + Math.sin(t * 0.8) * W * 0.3 };
    scene(c, W, H, { t, ufo, beamOn: true, energy: 0.8, shield: 3, hurt: false, gy: H * 0.84, uy: H * 0.2,
      figs: Array.from({ length: 6 }, (_, i) => ({ x: W * (0.1 + i * 0.16), y: H * 0.84 - (Math.abs(W * (0.1 + i * 0.16) - ufo.x) < 40 ? 20 : 0), up: Math.abs(W * (0.1 + i * 0.16) - ufo.x) < 40 })),
      flares: [{ x: W * 0.3, y: ((t * 90) % H) }] });
  },
};
