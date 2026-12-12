// ASCII / SURGE (Glyph): a character grid. Glyphs rain down in columns; type the arrow of the lane (or click the lane) when a glyph reaches the baseline bar. Surges chain multiplier; a miss floods a column.
import { clamp, txt, pops, pips } from "./kit.js";

const FONT = '"AB JetBrains Mono","AB Geist Mono",ui-monospace,monospace';
const LANES = ["left", "down", "up", "right"], GLYPH = { left: "◄", down: "▼", up: "▲", right: "►" }, CH = "01░▒▓#%&*+=<>/\\";
const COL = ["#ff571a", "#f4f2ec", "#f4f2ec", "#3fd8c6"];

function create({ rng, w, h, sfx }) {
  let W = w, H = h, t = 0, score = 0, over = false, lives = 4, combo = 0, surge = 0, next = 0.5, flash = [0, 0, 0, 0];
  const notes = [], p = pops(), rain = Array.from({ length: 48 }, () => ({ x: rng(), y: rng(), s: 0.1 + rng() * 0.3, c: CH[Math.floor(rng() * CH.length)] }));
  const bar = () => H * 0.8, speed = () => 190 + Math.min(260, t * 3.2);
  const laneX = (i) => W / 2 + (i - 1.5) * Math.min(110, W / 5.5);

  function hit(i) {
    if (over) return;
    let best = null, bd = 1e9;
    for (const n of notes) if (n.lane === i && !n.dead) { const d = Math.abs(n.y - bar()); if (d < bd) { bd = d; best = n; } }
    flash[i] = 1;
    if (best && bd < 46) {
      best.dead = true; combo++; surge = Math.min(1, surge + 0.08);
      const mult = 1 + Math.floor(combo / 8) + (surge > 0.99 ? 1 : 0), pts = (bd < 14 ? 30 : 15) * mult; score += pts;
      p.add(bd < 14 ? `SYNC +${pts}` : `+${pts}`, laneX(i), bar() - 30, COL[i], 14); sfx(bd < 14 ? "chain" : "good");
    } else { combo = 0; surge = Math.max(0, surge - 0.25); sfx("hit"); lives--; if (lives <= 0) over = true; }
  }
  function update(dt) {
    t += dt; next -= dt;
    if (next <= 0) { next = Math.max(0.28, 0.7 - t / 140) * (0.7 + rng() * 0.6); notes.push({ lane: Math.floor(rng() * 4), y: -20, c: CH[Math.floor(rng() * CH.length)], dead: false }); }
    const v = speed();
    for (let i = notes.length - 1; i >= 0; i--) { const n = notes[i]; n.y += v * dt; if (n.dead) { n.fade = (n.fade ?? 1) - dt * 6; if (n.fade <= 0) notes.splice(i, 1); continue; } if (n.y > bar() + 56) { notes.splice(i, 1); combo = 0; surge = Math.max(0, surge - 0.2); lives--; sfx("hit"); if (lives <= 0) over = true; } }
    for (const r of rain) { r.y += r.s * dt; if (r.y > 1) { r.y = 0; r.x = rng(); } }
    for (let i = 0; i < 4; i++) flash[i] = Math.max(0, flash[i] - dt * 5);
    surge = Math.max(0, surge - dt * 0.02); p.update(dt);
  }
  function draw(c, now, dpr = 1) { c.setTransform(dpr, 0, 0, dpr, 0, 0); scene(c, W, H, { t, notes, rain, flash, lives, combo, surge, bar: bar(), laneX }); p.draw(c, FONT); }
  return {
    get score() { return score; }, get over() { return over; },
    status: () => `LIVES ${lives}  ·  CHAIN ${combo}  ·  SURGE ${Math.round(surge * 100)}%`,
    resize(nw, nh) { W = nw; H = nh; },
    key(name, down) { const i = LANES.indexOf(name); if (down && i >= 0) hit(i); },
    pointer(type, x) { if (type !== "down") return; let bi = 0, bd = 1e9; for (let i = 0; i < 4; i++) { const d = Math.abs(x - laneX(i)); if (d < bd) { bd = d; bi = i; } } hit(bi); },
    update, draw,
  };
}

function scene(c, W, H, s) {
  c.fillStyle = "#03040c"; c.fillRect(0, 0, W, H);
  for (const r of s.rain) txt(c, r.c, r.x * W, r.y * H, { size: 14, color: "#3fd8c6", alpha: 0.12, font: FONT });
  for (let i = 0; i < 4; i++) {
    const x = s.laneX(i); c.fillStyle = `rgba(244,242,236,${0.03 + s.flash[i] * 0.12})`; c.fillRect(x - 40, 0, 80, H);
    c.strokeStyle = "rgba(244,242,236,.12)"; c.setLineDash([2, 6]); c.beginPath(); c.moveTo(x, 0); c.lineTo(x, H); c.stroke(); c.setLineDash([]);
  }
  c.fillStyle = "rgba(244,242,236,.5)"; c.fillRect(s.laneX(0) - 46, s.bar, s.laneX(3) - s.laneX(0) + 92, 2);
  for (let i = 0; i < 4; i++) txt(c, GLYPH[LANES[i]], s.laneX(i), s.bar + 30, { size: 22, color: COL[i], align: "center", font: FONT, weight: 700, alpha: 0.5 + s.flash[i] * 0.5 });
  for (const n of s.notes) txt(c, n.dead ? "*" : n.c, s.laneX(n.lane), n.y, { size: n.dead ? 34 : 26, color: COL[n.lane], align: "center", font: FONT, weight: 800, alpha: n.dead ? Math.max(0, n.fade ?? 0) : 1 });
  pips(c, s.lives, 4, 20, 20, "#ff571a", "rgba(244,242,236,.15)");
  c.fillStyle = "rgba(244,242,236,.15)"; c.fillRect(20, 40, 120, 4); c.fillStyle = "#3fd8c6"; c.fillRect(20, 40, 120 * clamp(s.surge, 0, 1), 4);
  txt(c, `x${1 + Math.floor(s.combo / 8)}`, W - 20, 30, { size: 16, color: "#f4f2ec", align: "right", font: FONT, weight: 800 });
}

export default {
  id: "ascii-surge", themeId: "glyph", title: "ASCII / SURGE", sfx: "01 ░▒▓ 10",
  sub: "Glyphs fall down four lanes. Hit the lane's arrow as each reaches the bar. Keep the chain to surge.",
  help: "← ↓ ↑ → hit lanes  ·  or click a lane  ·  P pauses",
  create,
  preview(c, W, H, t) {
    const lx = (i) => W / 2 + (i - 1.5) * Math.min(90, W / 5.5);
    scene(c, W, H, { t, notes: [0, 1, 2, 3].map((i) => ({ lane: i, y: ((t * 90 + i * 40) % (H * 0.9)), c: CH[(i + Math.floor(t)) % CH.length], dead: false })), rain: [], flash: [0, 0, 0, 0], lives: 4, combo: 3, surge: 0.4, bar: H * 0.8, laneX: lx });
  },
};
