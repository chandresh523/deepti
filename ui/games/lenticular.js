// MOIRÉ / FLIP (Lenticular): a lenticular card with two images. Tilt the card to line the stripes up with the target pattern; hold the alignment to flip the card. Overshoot and the moiré breaks.
import { TAU, clamp, txt, pops, pips } from "./kit.js";

const FONT = '"AB Inter Tight","Helvetica Neue",sans-serif';

function create({ rng, w, h, sfx }) {
  let W = w, H = h, t = 0, score = 0, over = false, lives = 3, hold = 0, flips = 0, pull = 0, tilt = 0.5, vel = 0, target = 0.5, retarget = 3, tx = null, hurt = -9;
  const keys = { left: 0, right: 0 }, p = pops();
  const tol = () => Math.max(0.035, 0.09 - flips * 0.006);
  function update(dt) {
    t += dt;
    const push = (keys.right - keys.left) * 1.5 + (tx !== null ? clamp((tx - tilt) * 6, -1.6, 1.6) : 0);
    vel += (push - pull) * dt * 3.4; vel *= Math.pow(0.15, dt);
    // the card drifts towards one side: you have to keep correcting it
    pull = Math.sin(t * (0.9 + flips * 0.05)) * 0.35 * (1 + flips * 0.12);
    tilt += vel * dt;
    if (tilt < 0 || tilt > 1) { tilt = clamp(tilt, 0, 1); vel *= -0.4; lives--; hurt = t; sfx("hit"); if (lives <= 0) over = true; }
    retarget -= dt;
    if (retarget <= 0) { retarget = 3; target = 0.15 + rng() * 0.7; }
    const aligned = Math.abs(tilt - target) < tol();
    if (aligned) {
      hold += dt; score += Math.round(dt * 40 * (1 + flips * 0.2) * 100) / 100;
      if (hold >= 1.1) { hold = 0; flips++; const pts = 50 + flips * 10; score += pts; p.add(`FLIP +${pts}`, W / 2, H * 0.22, "#000", 22); sfx("chain"); target = 0.15 + rng() * 0.7; retarget = 3; }
    } else hold = Math.max(0, hold - dt * 1.5);
    score = Math.floor(score);
    p.update(dt);
  }
  function draw(c, now, dpr = 1) { c.setTransform(dpr, 0, 0, dpr, 0, 0); scene(c, W, H, { t, tilt, target, tol: tol(), hold: hold / 1.1, flips, lives, hurt: t - hurt < 0.3 }); p.draw(c, FONT); }
  return {
    get score() { return Math.floor(score); }, get over() { return over; },
    status: () => `FLIPS ${flips}  ·  HOLD ${Math.round((hold / 1.1) * 100)}%`,
    resize(nw, nh) { W = nw; H = nh; },
    key(name, down) { if (name in keys) keys[name] = down ? 1 : 0; },
    pointer(type, x) { if (type === "down" || type === "move") { if (type === "move" && tx === null) return; tx = clamp((x - W * 0.15) / (W * 0.7), 0, 1); } else if (type === "up") tx = null; },
    update, draw,
  };
}

function scene(c, W, H, s) {
  c.fillStyle = "#f4f4f4"; c.fillRect(0, 0, W, H);
  const cw = Math.min(W * 0.7, 520), ch = Math.min(H * 0.55, 300), x0 = (W - cw) / 2, y0 = (H - ch) / 2 + 10;
  c.save(); c.beginPath(); c.rect(x0, y0, cw, ch); c.clip();
  // two interleaved images, offset by tilt
  const gap = 8, off = (s.tilt - 0.5) * 60;
  c.fillStyle = "#000"; c.fillRect(x0, y0, cw, ch);
  for (let x = x0 - 80; x < x0 + cw + 80; x += gap) { c.fillStyle = "#fff"; c.fillRect(x + off, y0, gap * 0.45, ch); }
  // the card's picture reveals as it aligns with the target
  const tOff = (s.target - 0.5) * 60, d = Math.abs(off - tOff);
  c.globalAlpha = clamp(1 - d / 24, 0, 1);
  c.fillStyle = "#e5252a"; c.beginPath(); c.arc(x0 + cw / 2, y0 + ch / 2, ch * 0.28, 0, TAU); c.fill();
  c.fillStyle = "#fff"; for (let x = x0; x < x0 + cw; x += gap) c.fillRect(x + tOff, y0 + ch * 0.45, gap * 0.4, ch * 0.1);
  c.globalAlpha = 1; c.restore();
  c.strokeStyle = s.hurt ? "#e5252a" : "#000"; c.lineWidth = 3; c.strokeRect(x0, y0, cw, ch);
  // tilt gauge with target band
  const gx = x0, gw = cw, gy = y0 + ch + 34;
  c.fillStyle = "#000"; c.fillRect(gx, gy, gw, 2);
  c.fillStyle = "rgba(229,37,42,.35)"; c.fillRect(gx + gw * (s.target - s.tol), gy - 10, gw * s.tol * 2, 22);
  c.fillStyle = "#000"; c.beginPath(); c.moveTo(gx + gw * s.tilt, gy - 14); c.lineTo(gx + gw * s.tilt - 8, gy - 28); c.lineTo(gx + gw * s.tilt + 8, gy - 28); c.fill();
  c.fillStyle = "#000"; c.fillRect(x0, y0 - 26, cw * clamp(s.hold, 0, 1), 6); c.fillStyle = "rgba(0,0,0,.12)"; c.fillRect(x0 + cw * clamp(s.hold, 0, 1), y0 - 26, cw * (1 - clamp(s.hold, 0, 1)), 6);
  pips(c, s.lives, 3, 20, 20, "#000", "rgba(0,0,0,.15)");
}

export default {
  id: "moire-flip", themeId: "lenticular", title: "MOIRÉ / FLIP", sfx: "▌▌▌▌▌▌",
  sub: "Tilt the card until the stripes line up with the red band and hold it. Don't hit the edges.",
  help: "← → tilt  ·  or click and drag across the card  ·  P pauses",
  create,
  preview(c, W, H, t) { scene(c, W, H, { t, tilt: 0.5 + Math.sin(t * 1.2) * 0.3, target: 0.5, tol: 0.09, hold: (t % 2) / 2, flips: 0, lives: 3, hurt: false }); },
};
