// ROTOR / TORQUE (Atlas): a brushless motor in wireframe. Hold to spool the rotor up into the green torque band; release to coast. Magnets pass the stator: pulse at the right moment to couple, overrev and the windings burn.
import { TAU, clamp, txt, pops, pips } from "./kit.js";

const INK = "#eee8e8", PINK = "#f65893", BG = "#121010", FONT = '"AB DM Mono","AB Geist Mono",ui-monospace,monospace';

function create({ rng, w, h, sfx }) {
  let W = w, H = h, t = 0, score = 0, over = false, rpm = 0.2, ang = 0, heat = 0, spool = false, cool = 0, combo = 0, pulseAt = -9, band = [0.45, 0.62], bandT = 8;
  const p = pops(), mags = Array.from({ length: 6 }, (_, i) => ({ a: (i / 6) * TAU, hit: false }));
  const keys = { up: 0, action: 0 };
  let lastCoupleIdx = -1;

  function pulse() {
    if (over) return;
    const near = mags.findIndex((m) => { const d = Math.abs((((ang - m.a) % TAU) + TAU * 1.5) % TAU - Math.PI); return d < 0.3; });
    pulseAt = t;
    if (near >= 0 && lastCoupleIdx !== near) {
      lastCoupleIdx = near; combo++; const inBand = rpm >= band[0] && rpm <= band[1];
      const pts = (inBand ? 30 : 10) * Math.min(combo, 8); score += pts; rpm = clamp(rpm + 0.05, 0, 1);
      p.add(inBand ? `TORQUE +${pts}` : `+${pts}`, W / 2, H / 2 - 120, inBand ? PINK : INK, inBand ? 17 : 13); sfx(inBand ? "chain" : "good");
    } else { combo = 0; heat += 0.08; sfx("hit"); }
  }
  function update(dt) {
    t += dt;
    const hold = spool || keys.up || keys.action;
    rpm = clamp(rpm + (hold ? 0.34 : -0.22) * dt * (1 - rpm * 0.4), 0, 1.1);
    ang += rpm * 9 * dt; if (ang > TAU * 4) ang -= TAU * 4;
    // overrev cooks the windings; so does a stalled rotor holding current at standstill; anything in between cools them
    if (rpm > band[1] + 0.12) heat += (rpm - band[1] - 0.1) * 0.9 * dt; else if (rpm < 0.15 && t > 2) heat += 0.06 * dt; else heat -= 0.1 * dt;
    heat = clamp(heat, 0, 1); if (heat >= 1) { over = true; sfx("hit"); }
    if (rpm >= band[0] && rpm <= band[1]) { score += dt * 6; }
    bandT -= dt; if (bandT <= 0) { bandT = 8; const lo = 0.3 + rng() * 0.4; band = [lo, lo + Math.max(0.1, 0.2 - t / 600)]; }
    score = Math.round(score * 100) / 100;
    p.update(dt);
  }
  function draw(c, now, dpr = 1) { c.setTransform(dpr, 0, 0, dpr, 0, 0); scene(c, W, H, { t, ang, rpm, heat, band, mags, pulse: t - pulseAt < 0.12, combo }); p.draw(c, FONT); }
  return {
    get score() { return Math.floor(score); }, get over() { return over; },
    status: () => `RPM ${Math.round(rpm * 6000)}  ·  HEAT ${Math.round(heat * 100)}%`,
    resize(nw, nh) { W = nw; H = nh; },
    key(name, down) { if (name === "up") keys.up = down ? 1 : 0; else if (name === "action") keys.action = down ? 1 : 0; else if (name === "right" && down) pulse(); else if (name === "alt" && down) pulse(); },
    pointer(type) { if (type === "down") { spool = true; pulse(); } else if (type === "up") spool = false; },
    update, draw,
  };
}

function scene(c, W, H, s) {
  c.fillStyle = BG; c.fillRect(0, 0, W, H);
  c.fillStyle = "rgba(238,232,232,.07)"; for (let i = 0; i <= 24; i++) c.fillRect(Math.round((W / 24) * i), 0, 1, H);
  const cx = W / 2, cy = H / 2 + 10, R = Math.min(W, H) * 0.3;
  c.strokeStyle = INK; c.lineWidth = 1;
  for (const r of [R * 1.25, R * 1.1, R * 0.35]) { c.beginPath(); c.arc(cx, cy, r, 0, TAU); c.stroke(); }
  for (let i = 0; i < 12; i++) { const a = (i / 12) * TAU; c.strokeStyle = `rgba(238,232,232,${s.heat > 0.6 ? 0.9 : 0.5})`; c.beginPath(); c.moveTo(cx + Math.cos(a) * R * 1.1, cy + Math.sin(a) * R * 1.1); c.lineTo(cx + Math.cos(a) * R * 1.25, cy + Math.sin(a) * R * 1.25); c.stroke(); }
  c.save(); c.translate(cx, cy); c.rotate(s.ang);
  c.strokeStyle = s.pulse ? PINK : INK; c.lineWidth = 1.5; c.beginPath(); c.arc(0, 0, R * 0.95, 0, TAU); c.stroke();
  for (const m of s.mags) { c.save(); c.rotate(m.a); c.fillStyle = PINK; c.globalAlpha = 0.75; c.fillRect(R * 0.78, -9, R * 0.17, 18); c.restore(); }
  c.globalAlpha = 1; c.beginPath(); c.moveTo(-R * 0.35, 0); c.lineTo(R * 0.35, 0); c.moveTo(0, -R * 0.35); c.lineTo(0, R * 0.35); c.stroke();
  c.restore();
  // coupling marker at 3 o'clock
  c.strokeStyle = PINK; c.lineWidth = 2; c.beginPath(); c.moveTo(cx + R * 1.28, cy); c.lineTo(cx + R * 1.5, cy); c.stroke(); txt(c, "COUPLE", cx + R * 1.52, cy + 4, { size: 10, color: PINK, font: FONT, weight: 600 });
  // tachometer with torque band
  const bx = W * 0.15, bw = W * 0.7, by = H - 44;
  c.fillStyle = "rgba(238,232,232,.15)"; c.fillRect(bx, by, bw, 8);
  c.fillStyle = "rgba(246,88,147,.45)"; c.fillRect(bx + bw * s.band[0], by - 4, bw * (s.band[1] - s.band[0]), 16);
  c.fillStyle = INK; c.fillRect(bx + bw * clamp(s.rpm, 0, 1.1) / 1.1 - 2, by - 8, 4, 24);
  c.fillStyle = "rgba(238,232,232,.15)"; c.fillRect(20, 20, 140, 6); c.fillStyle = s.heat > 0.7 ? PINK : INK; c.fillRect(20, 20, 140 * s.heat, 6);
  txt(c, "WINDING TEMP", 20, 42, { size: 10, color: INK, font: FONT });
}

export default {
  id: "rotor-torque", themeId: "atlas", title: "ROTOR / TORQUE", sfx: "Ø 42  ·  6000 rpm",
  sub: "Hold to spool the rotor into the pink torque band. Pulse as a magnet passes the stator. Overrev and it burns.",
  help: "HOLD SPACE / ↑ or mouse spools  ·  → / X / CLICK pulse  ·  P pauses",
  create,
  preview(c, W, H, t) { scene(c, W, H, { t, ang: t * 4, rpm: 0.5 + Math.sin(t) * 0.1, heat: 0.2, band: [0.45, 0.62], mags: Array.from({ length: 6 }, (_, i) => ({ a: (i / 6) * TAU })), pulse: false, combo: 0 }); },
};
