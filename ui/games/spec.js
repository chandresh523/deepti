// REDLINE / SNAP (Spec): an inspector overlay. A ruler of boxes drifts in; click to snap a redline to the box edge nearest the cursor, matching the spec'd size. Tight snaps score more; sloppy ones cost a revision.
import { TAU, clamp, txt, pops, pips } from "./kit.js";

const BLUE = "#2457ff", RED = "#ff2d55", FONT = '"AB IBM Plex Mono","SF Mono",ui-monospace,monospace';

function create({ rng, w, h, sfx }) {
  let W = w, H = h, t = 0, score = 0, over = false, lives = 3, combo = 0, cx = W / 2, cy = H / 2, flash = null;
  const boxes = [], p = pops();
  let next = 0.4;
  const keys = { left: 0, right: 0, up: 0, down: 0 };

  function spawn() {
    const bw = 60 + Math.round(rng() * 120), bh = 40 + Math.round(rng() * 80), spec = Math.round(bw / 8) * 8;
    boxes.push({ x: W + 10, y: 60 + rng() * (H - 200), w: bw, h: bh, spec, life: 0 });
  }
  function snap() {
    if (over) return;
    let hit = null;
    for (const b of boxes) if (cx >= b.x - 14 && cx <= b.x + b.w + 14 && cy >= b.y - 14 && cy <= b.y + b.h + 14) { hit = b; break; }
    if (!hit) { combo = 0; flash = { t, c: RED, x: cx, y: cy }; sfx("hit"); return; }
    const edges = [hit.x, hit.x + hit.w], err = Math.min(...edges.map((e) => Math.abs(cx - e)));
    const q = Math.max(0, 1 - err / 14);
    if (q > 0.25) { const pts = Math.round(10 + q * 30) * Math.min(combo + 1, 6); score += pts; combo++; p.add(err < 3 ? `PIXEL PERFECT +${pts}` : `+${pts}`, hit.x + hit.w / 2, hit.y - 8, BLUE, 13); sfx(err < 3 ? "chain" : "good"); boxes.splice(boxes.indexOf(hit), 1); flash = { t, c: BLUE, x: cx, y: cy }; }
    else { combo = 0; lives--; flash = { t, c: RED, x: cx, y: cy }; sfx("hit"); if (lives <= 0) over = true; }
  }
  function update(dt) {
    t += dt;
    cx = clamp(cx + (keys.right - keys.left) * 420 * dt, 0, W); cy = clamp(cy + (keys.down - keys.up) * 420 * dt, 0, H);
    next -= dt; if (next <= 0 && boxes.length < 8) { next = Math.max(0.5, 1.2 - t / 120); spawn(); }
    const v = 70 + Math.min(110, t * 1.6);
    for (let i = boxes.length - 1; i >= 0; i--) { const b = boxes[i]; b.x -= v * dt; if (b.x + b.w < -10) { boxes.splice(i, 1); lives--; combo = 0; sfx("hit"); if (lives <= 0) over = true; } }
    p.update(dt);
  }
  function draw(c, now, dpr = 1) { c.setTransform(dpr, 0, 0, dpr, 0, 0); scene(c, W, H, { t, boxes, cx, cy, lives, combo, flash }); p.draw(c, FONT); }
  return {
    get score() { return score; }, get over() { return over; },
    status: () => `REVISIONS ${lives}  ·  CHAIN x${Math.max(1, combo)}`,
    resize(nw, nh) { W = nw; H = nh; },
    key(name, down) { if (name in keys) keys[name] = down ? 1 : 0; else if (name === "action" && down) snap(); },
    pointer(type, x, y) { if (type === "move" || type === "down") { cx = x; cy = y; } if (type === "down") snap(); },
    update, draw,
  };
}

function scene(c, W, H, s) {
  c.fillStyle = "#edeeef"; c.fillRect(0, 0, W, H);
  c.fillStyle = "rgba(0,0,0,.16)"; for (let y = 8; y < H; y += 16) for (let x = 8; x < W; x += 16) c.fillRect(x, y, 1, 1);
  for (const b of s.boxes) {
    c.strokeStyle = BLUE; c.lineWidth = 1; c.setLineDash([4, 3]); c.strokeRect(b.x + 0.5, b.y + 0.5, b.w, b.h); c.setLineDash([]);
    c.fillStyle = "rgba(36,87,255,.07)"; c.fillRect(b.x, b.y, b.w, b.h);
    c.fillStyle = BLUE; c.fillRect(b.x, b.y - 16, 70, 14); txt(c, `${Math.round(b.w)}×${Math.round(b.h)}`, b.x + 4, b.y - 5, { size: 10, color: "#fff", font: FONT, weight: 600 });
    for (const x of [b.x, b.x + b.w]) { c.strokeStyle = "rgba(255,45,85,.45)"; c.beginPath(); c.moveTo(x + 0.5, b.y - 4); c.lineTo(x + 0.5, b.y + b.h + 4); c.stroke(); }
  }
  c.strokeStyle = RED; c.lineWidth = 1; c.beginPath(); c.moveTo(0, s.cy + 0.5); c.lineTo(W, s.cy + 0.5); c.moveTo(s.cx + 0.5, 0); c.lineTo(s.cx + 0.5, H); c.stroke();
  c.fillStyle = RED; c.fillRect(s.cx + 8, s.cy + 8, 74, 14); txt(c, `${Math.round(s.cx)}, ${Math.round(s.cy)}`, s.cx + 12, s.cy + 19, { size: 10, color: "#fff", font: FONT, weight: 600 });
  if (s.flash && s.t - s.flash.t < 0.3) { c.strokeStyle = s.flash.c; c.lineWidth = 2; c.beginPath(); c.arc(s.flash.x, s.flash.y, 6 + (s.t - s.flash.t) * 120, 0, TAU); c.stroke(); }
  pips(c, s.lives, 3, 20, 20, RED, "rgba(0,0,0,.15)");
}

export default {
  id: "redline-snap", themeId: "spec", title: "REDLINE / SNAP", sfx: "px · px · px",
  sub: "Boxes scroll by. Snap the redline to a box edge, as close to the edge as you can. Let one escape and you lose a revision.",
  help: "MOUSE aim, CLICK snap  ·  or ARROWS move, SPACE snap  ·  P pauses",
  create,
  preview(c, W, H, t) {
    const boxes = [{ x: W - ((t * 60) % (W + 80)), y: H * 0.3, w: 90, h: 50 }, { x: W * 0.3 - ((t * 40) % 40), y: H * 0.6, w: 70, h: 40 }];
    scene(c, W, H, { t, boxes, cx: W * 0.5 + Math.sin(t) * W * 0.2, cy: H * 0.5 + Math.cos(t * 0.8) * H * 0.2, lives: 3, combo: 1, flash: null });
  },
};
