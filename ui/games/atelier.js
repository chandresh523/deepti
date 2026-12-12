// SECTION / CUT (Atelier): a drafting sheet. A swinging section line sweeps the plan; click to cut and the line snaps to the nearest hatch. Cut through the marked pieces, never the datum.
import { TAU, clamp, txt, pops, pips } from "./kit.js";

const INK = "#141414", PAPER = "#f4f4f2", RED = "#d8341e";
const FONT = '"AB Instrument Sans","Helvetica Neue",sans-serif';

function create({ rng, w, h, sfx }) {
  let W = w, H = h, t = 0, score = 0, over = false, lives = 3, combo = 0, idle = 0, phase = 0, cutAt = -9, cutX = 0, cutHit = 0, level = 0;
  const parts = [], p = pops();
  const area = () => ({ x0: 40, x1: W - 40, y0: 60, y1: H - 50 });
  function layout() {
    parts.length = 0; const a = area(), n = 5 + Math.min(4, level);
    for (let i = 0; i < n; i++) {
      const wd = 36 + rng() * 40, x = a.x0 + 30 + ((a.x1 - a.x0 - 60 - wd) * (i + rng() * 0.6)) / n;
      parts.push({ x, w: wd, y: a.y0 + 20 + rng() * (a.y1 - a.y0 - 120), h: 60 + rng() * 80, datum: rng() < 0.22 + level * 0.03, cut: false });
    }
    if (!parts.some((q) => !q.datum)) parts[0].datum = false;
  }
  layout();
  const lineX = () => { const a = area(), s = 0.5 + 0.5 * Math.sin(phase); return a.x0 + (a.x1 - a.x0) * s; };

  function cut() {
    if (over || t - cutAt < 0.22) return;
    cutAt = t; cutX = lineX(); let any = false, bad = false, n = 0;
    for (const q of parts) { if (cutX >= q.x && cutX <= q.x + q.w) { if (q.datum) bad = true; else if (!q.cut) { q.cut = true; n++; any = true; } } }
    if (bad) { lives--; combo = 0; sfx("hit"); p.add("DATUM!", cutX, 90, RED, 18); if (lives <= 0) over = true; }
    else if (any) { idle = 0; combo++; const pts = 20 * n * Math.min(combo, 6); score += pts; p.add(`+${pts}`, cutX, 90, INK, 16); sfx(combo > 2 ? "chain" : "good"); }
    else { combo = 0; sfx("hit"); score = Math.max(0, score - 5); }
    if (parts.every((q) => q.cut || q.datum)) { level++; score += 100; p.add("SHEET COMPLETE +100", W / 2, H / 2, RED, 22); sfx("chain"); layout(); }
  }
  function update(dt) {
    t += dt; idle += dt; // a drafter who never cuts loses the sheet
    if (idle > 10) { idle = 0; lives--; sfx("hit"); if (lives <= 0) over = true; }
    phase += dt * (1.6 + Math.min(2.8, level * 0.35 + t / 90)); p.update(dt); }
  function draw(c, now, dpr = 1) { c.setTransform(dpr, 0, 0, dpr, 0, 0); scene(c, W, H, { t, parts, lx: lineX(), cutAt, cutX, lives, combo, level, a: area() }); p.draw(c, FONT); }
  return {
    get score() { return score; }, get over() { return over; },
    status: () => `SHEET ${String(level + 1).padStart(2, "0")}  ·  COMBO x${Math.max(1, combo)}`,
    resize(nw, nh) { W = nw; H = nh; layout(); },
    key(name, down) { if (down && (name === "action" || name === "down" || name === "up")) cut(); },
    pointer(type) { if (type === "down") cut(); },
    update, draw,
  };
}

function scene(c, W, H, s) {
  c.fillStyle = PAPER; c.fillRect(0, 0, W, H);
  c.strokeStyle = "rgba(20,20,20,.08)"; c.lineWidth = 1; c.beginPath();
  for (let x = 0; x < W; x += 20) { c.moveTo(x + 0.5, 0); c.lineTo(x + 0.5, H); } for (let y = 0; y < H; y += 20) { c.moveTo(0, y + 0.5); c.lineTo(W, y + 0.5); } c.stroke();
  c.strokeStyle = INK; c.lineWidth = 2; c.strokeRect(s.a.x0 - 14, s.a.y0 - 14, s.a.x1 - s.a.x0 + 28, s.a.y1 - s.a.y0 + 28);
  for (const q of s.parts) {
    c.save(); c.beginPath(); c.rect(q.x, q.y, q.w, q.h); c.clip();
    if (q.cut) { c.fillStyle = "rgba(20,20,20,.12)"; c.fillRect(q.x, q.y, q.w, q.h); c.strokeStyle = INK; c.lineWidth = 1; c.beginPath(); for (let i = -q.h; i < q.w; i += 7) { c.moveTo(q.x + i, q.y + q.h); c.lineTo(q.x + i + q.h, q.y); } c.stroke(); }
    c.restore();
    c.strokeStyle = q.datum ? RED : INK; c.lineWidth = q.datum ? 2.5 : 1.5; c.setLineDash(q.datum ? [6, 4] : []); c.strokeRect(q.x, q.y, q.w, q.h); c.setLineDash([]);
    if (q.datum) txt(c, "DATUM", q.x + q.w / 2, q.y - 6, { size: 9, color: RED, align: "center", font: FONT, weight: 700 });
  }
  const recent = s.t - s.cutAt < 0.25;
  c.strokeStyle = RED; c.lineWidth = 2; c.setLineDash([14, 4, 3, 4]); c.beginPath(); c.moveTo(s.lx, s.a.y0 - 24); c.lineTo(s.lx, s.a.y1 + 24); c.stroke(); c.setLineDash([]);
  for (const y of [s.a.y0 - 28, s.a.y1 + 28]) { c.fillStyle = RED; c.beginPath(); c.arc(s.lx, y, 9, 0, TAU); c.fill(); txt(c, "A", s.lx, y + 4, { size: 11, color: PAPER, align: "center", weight: 800, font: FONT }); }
  if (recent) { c.fillStyle = "rgba(216,52,30,.25)"; c.fillRect(s.cutX - 3, s.a.y0 - 14, 6, s.a.y1 - s.a.y0 + 28); }
  pips(c, s.lives, 3, 20, 20, INK, "rgba(20,20,20,.18)");
  txt(c, `SECTION A–A  ·  SHEET ${String(s.level + 1).padStart(2, "0")}`, W - 20, 30, { size: 11, color: INK, align: "right", font: FONT, weight: 700 });
}

export default {
  id: "section-cut", themeId: "atelier", title: "SECTION / CUT", sfx: "A — A",
  sub: "A section line swings across the plan. Cut to hatch every part. Never cut a datum.",
  help: "SPACE / CLICK cut  ·  P pauses",
  create,
  preview(c, W, H, t) {
    const a = { x0: 30, x1: W - 30, y0: 40, y1: H - 30 };
    scene(c, W, H, { t, a, lx: a.x0 + (a.x1 - a.x0) * (0.5 + 0.5 * Math.sin(t * 1.8)), cutAt: -9, cutX: 0, lives: 3, combo: 1, level: 0,
      parts: [{ x: W * 0.12, y: H * 0.3, w: 34, h: 60, cut: true }, { x: W * 0.34, y: H * 0.4, w: 40, h: 50 }, { x: W * 0.58, y: H * 0.25, w: 30, h: 70, datum: true }, { x: W * 0.78, y: H * 0.45, w: 36, h: 44 }] });
  },
};
