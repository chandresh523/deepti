// FACET / CRACK (Geode): a crystal turns slowly. Strike the glowing fault lines in rhythm to split it into facets; a miss dulls the stone. Finish a crystal for a bonus and a harder one.
import { TAU, clamp, txt, pops, pips } from "./kit.js";

const FONT = '"AB Funnel Display","AB Figtree",sans-serif';
const HUES = [[255, 138, 92], [181, 120, 255], [255, 120, 190], [110, 190, 255]];

function create({ rng, w, h, sfx }) {
  let W = w, H = h, t = 0, score = 0, over = false, lives = 4, combo = 0, level = 0, hitAt = -9, missAt = -9, ang = 0, idle = 0;
  const p = pops();
  let faults = [], sweep = 0;
  function crystal() {
    const n = 5 + Math.min(5, level);
    faults = Array.from({ length: n }, (_, i) => ({ a: (i / n) * TAU + rng() * 0.4, done: false }));
    sweep = 0;
  }
  crystal();
  const R = () => Math.min(W, H) * 0.3;

  function strike() {
    if (over) return;
    const cur = (sweep % TAU + TAU) % TAU; let best = null, bd = 9;
    for (const f of faults) { if (f.done) continue; const d = Math.abs(((cur - f.a + Math.PI * 3) % TAU) - Math.PI); if (d < bd) { bd = d; best = f; } }
    if (best && bd < 0.24) {
      best.done = true; idle = 0; combo++; hitAt = t; const pts = (bd < 0.08 ? 30 : 15) * Math.min(combo, 8); score += pts;
      p.add(bd < 0.08 ? `PERFECT +${pts}` : `+${pts}`, W / 2 + Math.cos(best.a) * R() * 1.1, H / 2 + Math.sin(best.a) * R() * 1.1, "#fff", 15); sfx(bd < 0.08 ? "chain" : "good");
      if (faults.every((f) => f.done)) { level++; score += 150; p.add("CRYSTAL SPLIT +150", W / 2, H / 2, "#fff", 22); sfx("chain"); crystal(); }
    } else { lives--; combo = 0; missAt = t; sfx("hit"); if (lives <= 0) over = true; }
  }
  function update(dt) {
    t += dt; idle += dt; // the stone dulls if it is never struck
    if (idle > 9) { idle = 0; lives--; missAt = t; sfx("hit"); if (lives <= 0) over = true; }
    sweep += dt * (1.5 + Math.min(2.2, level * 0.28 + t / 120)); ang += dt * 0.12; p.update(dt); }
  function draw(c, now, dpr = 1) { c.setTransform(dpr, 0, 0, dpr, 0, 0); scene(c, W, H, { t, faults, sweep, ang, hitAt, missAt, lives, level, R: R() }); p.draw(c, FONT); }
  return {
    get score() { return score; }, get over() { return over; },
    status: () => `CRYSTAL ${level + 1}  ·  COMBO x${Math.max(1, combo)}  ·  ${"◆".repeat(lives)}`,
    resize(nw, nh) { W = nw; H = nh; },
    key(name, down) { if (down && (name === "action" || name === "up" || name === "down")) strike(); },
    pointer(type) { if (type === "down") strike(); },
    update, draw,
  };
}

function scene(c, W, H, s) {
  const g = c.createLinearGradient(0, 0, W, H); g.addColorStop(0, "#fbf3f4"); g.addColorStop(0.5, "#e6dcf6"); g.addColorStop(1, "#f8d4de"); c.fillStyle = g; c.fillRect(0, 0, W, H);
  const cx = W / 2, cy = H / 2, R = s.R, n = 8, [r, gg, b] = HUES[s.level % HUES.length];
  const miss = s.t - s.missAt < 0.25, hit = s.t - s.hitAt < 0.18;
  for (let i = 0; i < n; i++) {
    const a0 = s.ang + (i / n) * TAU, a1 = s.ang + ((i + 1) / n) * TAU, am = (a0 + a1) / 2;
    const done = s.faults.filter((f) => f.done).length / s.faults.length;
    const spread = done * 8;
    const ox = Math.cos(am) * spread, oy = Math.sin(am) * spread;
    const fg = c.createLinearGradient(cx - R, cy - R, cx + R, cy + R); const k = i % 2 ? 0.8 : 1.1;
    fg.addColorStop(0, `rgba(${Math.min(255, r * k)},${Math.min(255, gg * k)},${Math.min(255, b * k)},.95)`); const [r2, g2, b2] = HUES[(s.level + 1) % HUES.length]; fg.addColorStop(1, `rgba(${Math.min(255, r2 * k)},${Math.min(255, g2 * k)},${Math.min(255, b2 * k)},.88)`);
    c.fillStyle = miss ? "#aaa" : fg; c.beginPath(); c.moveTo(cx + ox, cy + oy); c.lineTo(cx + ox + Math.cos(a0) * R, cy + oy + Math.sin(a0) * R); c.lineTo(cx + ox + Math.cos(am) * R * 1.12, cy + oy + Math.sin(am) * R * 1.12); c.lineTo(cx + ox + Math.cos(a1) * R, cy + oy + Math.sin(a1) * R); c.closePath(); c.fill();
    c.strokeStyle = "rgba(255,255,255,.55)"; c.lineWidth = 1; c.stroke();
  }
  for (const f of s.faults) {
    const a = f.a + s.ang * 0; c.strokeStyle = f.done ? "rgba(255,255,255,.95)" : "rgba(30,20,50,.55)"; c.lineWidth = f.done ? 3 : 2; c.setLineDash(f.done ? [] : [5, 4]);
    c.beginPath(); c.moveTo(cx + Math.cos(a) * R * 0.2, cy + Math.sin(a) * R * 0.2); c.lineTo(cx + Math.cos(a) * R * 1.2, cy + Math.sin(a) * R * 1.2); c.stroke(); c.setLineDash([]);
    if (!f.done) { c.fillStyle = "#fff"; c.beginPath(); c.arc(cx + Math.cos(a) * R * 1.2, cy + Math.sin(a) * R * 1.2, 5, 0, TAU); c.fill(); }
  }
  const sx = cx + Math.cos(s.sweep) * R * 1.38, sy = cy + Math.sin(s.sweep) * R * 1.38;
  c.strokeStyle = "#17161a"; c.lineWidth = 3; c.beginPath(); c.arc(cx, cy, R * 1.38, s.sweep - 0.5, s.sweep); c.stroke();
  c.fillStyle = hit ? "#fff" : "#17161a"; c.beginPath(); c.arc(sx, sy, hit ? 12 : 8, 0, TAU); c.fill();
  c.strokeStyle = "rgba(23,22,26,.5)"; c.lineWidth = 1; c.beginPath(); c.moveTo(cx, cy); c.lineTo(sx, sy); c.stroke();
}

export default {
  id: "facet-crack", themeId: "geode", title: "FACET / CRACK", sfx: "◆ ◇ ◆",
  sub: "Time your strike as the pointer passes a fault line. Perfect hits split the crystal. Misses cost a gem.",
  help: "SPACE / CLICK strike  ·  P pauses",
  create,
  preview(c, W, H, t) {
    const faults = Array.from({ length: 6 }, (_, i) => ({ a: (i / 6) * TAU + 0.2, done: i < Math.floor(t % 6) }));
    scene(c, W, H, { t, faults, sweep: t * 1.8, ang: t * 0.12, hitAt: -9, missAt: -9, lives: 4, level: Math.floor(t / 6), R: Math.min(W, H) * 0.3 });
  },
};
