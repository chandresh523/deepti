// KAGE SLASH — cream-and-ink ninja runner. Jump the 500 spikes, slash through CORS walls, stay low under while(true).
const PAL = {
  manga: { paper: "#f1e8d0", paper2: "#e7dcc0", ink: "#0d0d0d", red: "#d7261e", dot: "#0d0d0d22" },
};
// Supporter themes borrow the page's CSS tokens (--paper, --ink, --red, --surface) so the game follows the theme, incl. its dark room.
const token = (name, fallback) => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
/** Manga keeps its fixed palette; every other theme reads the live CSS tokens. */
function palette(theme) {
  if (theme === "manga" || !PAL[theme]) return PAL.manga;
  const fb = PAL[theme], ink = token("--ink", fb.ink);
  return {
    paper: token("--surface", token("--paper", fb.paper)), paper2: token("--paper-2", fb.paper2), ink,
    red: token("--red", fb.red), dot: `color-mix(in srgb, ${ink} 11%, transparent)`,
  };
}
const KINDS = [
  { id: "spike", label: "500", w: 70, h: 64, y: 0, need: "jump" },
  { id: "wall", label: "CORS", w: 56, h: 250, y: 0, need: "slash" },
  { id: "loop", label: "while(true)", w: 150, h: 70, y: 150, need: "stay" },
];

function create({ rng, w, h, sfx, theme }) {
  const pal = palette(theme);
  let W = w, H = h, u = H / 600;
  const g = { x: 0, y: 0, vy: 0, air: false, slashT: 0, cool: 0, dead: false };
  let t = 0, score = 0, combo = 0, shake = 0, nextSpawn = 1.1, over = false, flash = 0;
  const obs = [], pops = [], lines = [];
  const groundY = () => H * 0.78;
  const speed = () => Math.min(900, 360 + 14 * t) * u;
  const mult = () => Math.min(3, 1 + Math.floor(combo / 8));
  const pop = (text, x, y, big) => pops.push({ text, x, y, age: 0, big });

  function jump() { if (!g.air) { g.vy = -980 * u; g.air = true; sfx("jump"); } }
  function slash() { if (g.cool <= 0) { g.slashT = 0.26; g.cool = 0.5; sfx("slash"); } }
  function award(n, o, label) {
    score += n * mult();
    combo++;
    if (combo % 5 === 0) { pop("ゴゴゴ", o.x, groundY() - o.h * u - 30 * u, true); sfx("chain"); } else pop(label, o.x, groundY() - o.h * u - 10 * u);
  }

  return {
    get score() { return Math.floor(score); },
    get over() { return over; },
    status: () => `${combo} combo  ×${mult()}`,
    resize(nw, nh) { W = nw; H = nh; u = H / 600; },
    key(name, down) { if (!down) return; if (name === "action" || name === "up") jump(); else if (name === "alt" || name === "right") slash(); },
    pointer(type, x, y, button) { if (type !== "down") return; if (button === 2 || x > W * 0.6) slash(); else jump(); },
    update(dt) {
      t += dt;
      score += (speed() * dt) / (40 * u);
      g.vy += 2600 * u * dt;
      g.y += g.vy * dt;
      if (g.y >= 0) { g.y = 0; g.vy = 0; g.air = false; }
      g.slashT = Math.max(0, g.slashT - dt); g.cool = Math.max(0, g.cool - dt);
      shake = Math.max(0, shake - dt * 3); flash = Math.max(0, flash - dt);
      nextSpawn -= dt;
      if (nextSpawn <= 0) {
        const k = KINDS[Math.floor(rng() * KINDS.length)];
        obs.push({ ...k, x: W + 40, done: false });
        nextSpawn = Math.max(0.75, 1.5 - t * 0.012) + rng() * 0.5;
      }
      const px = W * 0.2, sp = speed();
      for (const o of obs) {
        o.x -= sp * dt;
        const ox = o.x, ow = o.w * u;
        if (!o.done && g.slashT > 0 && ox < px + 120 * u && ox + ow > px) { o.done = true; o.cut = 0.4; award(20, o, "SLASH!"); shake = 0.25; continue; }
        if (o.done) { o.cut -= dt; continue; }
        const oy = o.y * u, oh = o.h * u;
        const nx = px - 16 * u, nr = px + 16 * u, nb = g.y, nt = g.y - 56 * u; // ninja box, y up is negative
        const top = -(oy + oh), bottom = -oy;                                   // obstacle band above ground
        if (nr > ox + 6 * u && nx < ox + ow - 6 * u && nb > top && nt < bottom) { over = true; flash = 0.3; shake = 1; sfx("hit"); }
        else if (!o.passed && ox + ow < nx) { o.passed = true; award(10, o, "+10"); }
      }
      for (let i = obs.length - 1; i >= 0; i--) if (obs[i].x < -300 || (obs[i].done && obs[i].cut <= 0)) obs.splice(i, 1);
      for (const p of pops) p.age += dt;
      while (pops.length && pops[0].age > 0.9) pops.shift();
      if (lines.length < 18) lines.push({ x: W + rng() * W, y: rng() * H * 0.75, len: (60 + rng() * 160) * u });
      for (const l of lines) { l.x -= sp * 1.6 * dt; if (l.x < -300) { l.x = W + rng() * 200; l.y = rng() * H * 0.75; } }
    },
    draw(c, now) {
      const s = shake > 0 ? (Math.sin(now / 17) * 8 * shake) : 0;
      c.save(); c.translate(s, s * 0.6);
      scene(c, W, H, pal, u);
      c.strokeStyle = pal.ink; c.lineWidth = 2 * u;
      const sp = speed() / u;
      for (const l of lines) { c.globalAlpha = Math.min(0.5, sp / 1600); c.beginPath(); c.moveTo(l.x, l.y); c.lineTo(l.x + l.len, l.y); c.stroke(); }
      c.globalAlpha = 1;
      for (const o of obs) drawObstacle(c, o, groundY(), u, pal);
      drawNinja(c, W * 0.2, groundY() + g.y, g, u, pal, t);
      for (const p of pops) {
        c.save(); c.globalAlpha = 1 - p.age / 0.9; c.font = `${p.big ? 900 : 800} italic ${(p.big ? 54 : 24) * u}px "Hiragino Sans","Arial Black",sans-serif`;
        c.lineWidth = 6 * u; c.strokeStyle = pal.ink; c.fillStyle = pal.red; c.lineJoin = "round";
        const y = p.y - p.age * 60 * u; c.strokeText(p.text, p.x, y); c.fillText(p.text, p.x, y); c.restore();
      }
      if (flash > 0) { c.fillStyle = pal.red; c.globalAlpha = flash; c.fillRect(0, 0, W, H); c.globalAlpha = 1; }
      c.restore();
    },
  };
}

function scene(c, W, H, pal, u) {
  c.fillStyle = pal.paper; c.fillRect(0, 0, W, H);
  c.fillStyle = pal.dot;
  for (let y = 6; y < H * 0.78; y += 12 * u + 2) for (let x = ((y / 12) & 1 ? 6 : 0); x < W; x += 12 * u + 2) { c.beginPath(); c.arc(x, y, 1.6 * u, 0, 6.3); c.fill(); }
  const gy = H * 0.78;
  c.fillStyle = pal.ink; c.fillRect(0, gy, W, 6 * u);
  c.fillStyle = pal.paper2; c.fillRect(0, gy + 6 * u, W, H - gy);
  c.strokeStyle = pal.ink; c.lineWidth = 1.5 * u;
  for (let x = 0; x < W; x += 22 * u) { c.beginPath(); c.moveTo(x, gy + 10 * u); c.lineTo(x - 14 * u, H); c.stroke(); }
}

function drawObstacle(c, o, gy, u, pal) {
  const x = o.x, w = o.w * u, hh = o.h * u, y = gy - o.y * u - hh;
  c.save();
  if (o.done) { c.globalAlpha = Math.max(0, o.cut / 0.4); c.translate(0, (0.4 - o.cut) * 120 * u); c.rotate((0.4 - o.cut) * 0.9); }
  c.fillStyle = pal.ink; c.strokeStyle = pal.ink;
  if (o.id === "spike") { c.beginPath(); c.moveTo(x, gy); c.lineTo(x + w / 2, y); c.lineTo(x + w, gy); c.closePath(); c.fill(); }
  else if (o.id === "wall") { c.fillRect(x, y, w, hh); c.fillStyle = pal.red; c.fillRect(x, y, w, 10 * u); }
  else { c.fillRect(x, y, w, hh); c.fillStyle = pal.red; c.fillRect(x + 10 * u, y + hh, 6 * u, 40 * u); c.fillRect(x + w - 16 * u, y + hh, 6 * u, 40 * u); }
  c.fillStyle = pal.paper; c.font = `900 ${(o.id === "loop" ? 17 : 20) * u}px ui-monospace,Menlo,monospace`; c.textAlign = "center";
  c.fillText(o.label, x + w / 2, o.id === "spike" ? gy - 10 * u : y + (o.id === "wall" ? 60 * u : 42 * u));
  c.restore();
}

function drawNinja(c, x, y, g, u, pal, t) {
  c.save(); c.translate(x, y);
  c.strokeStyle = pal.red; c.lineWidth = 7 * u; c.lineCap = "round";
  c.beginPath(); c.moveTo(-8 * u, -46 * u); c.quadraticCurveTo(-46 * u, -40 * u - Math.sin(t * 18) * 8 * u, -80 * u, -30 * u + Math.sin(t * 14) * 10 * u); c.stroke();
  c.fillStyle = pal.ink; c.strokeStyle = pal.ink; c.lineWidth = 9 * u;
  c.beginPath(); c.arc(0, -48 * u, 11 * u, 0, 6.3); c.fill();
  c.beginPath(); c.moveTo(0, -38 * u); c.lineTo(0, -16 * u); c.stroke();
  const run = g.air ? 0.9 : Math.sin(t * 22);
  c.beginPath(); c.moveTo(0, -16 * u); c.lineTo(14 * u * run, 0); c.moveTo(0, -16 * u); c.lineTo(-14 * u * run, 0); c.stroke();
  if (g.slashT > 0) {
    const k = 1 - g.slashT / 0.26;
    c.strokeStyle = pal.red; c.lineWidth = 12 * u; c.beginPath(); c.arc(8 * u, -30 * u, 80 * u, -1.2 + k * 0.6, 0.9 + k * 0.9); c.stroke();
    c.strokeStyle = pal.paper; c.lineWidth = 4 * u; c.beginPath(); c.arc(8 * u, -30 * u, 80 * u, -1.2 + k * 0.6, 0.9 + k * 0.9); c.stroke();
  }
  c.restore();
}

export default {
  id: "kage-slash", themeId: "manga", title: "KAGE SLASH", sfx: "ゴゴゴ",
  sub: "Jump the 500s. Slash the CORS wall. Stay low under while(true).",
  help: "SPACE / click: jump   ·   X / right side: slash",
  create,
  preview(c, W, H, t, theme) {
    const pal = palette(theme), u = H / 600;
    scene(c, W, H, pal, u);
    const gy = H * 0.78, k = (t * 260 * u) % (W + 200);
    drawObstacle(c, { ...KINDS[0], x: W - k, done: false }, gy, u, pal);
    const hop = Math.max(0, Math.sin(t * 3.2)) * 120 * u;
    drawNinja(c, W * 0.25, gy - hop, { air: hop > 4, slashT: 0 }, u, pal, t);
  },
};
