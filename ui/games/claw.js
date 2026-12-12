// GANTRY DROP — a crane on a rail. The cable really swings (pendulum driven by the trolley); time the drop, catch packets, don't let five reach the floor.
const PAL = {
  claw: { bg: "#c7c7c7", floor: "#b3b3b3", ink: "#161616", ledBg: "#2a0d0b", led: "#ff6f5a", bad: "#d8304e", box: "#efefef" },
};
// Supporter themes borrow the page's CSS tokens (--paper, --ink, --red, --surface) so the game follows the theme, incl. its dark room.
const token = (name, fallback) => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
/** Claw keeps its fixed palette; other themes read the live CSS tokens (--paper bg, --ink, --red alarms, --surface crates). */
function palette(theme) {
  if (theme === "claw" || !PAL[theme]) return PAL.claw;
  const fb = PAL[theme], ink = token("--ink", fb.ink);
  return {
    bg: token("--paper", fb.bg), floor: token("--paper-2", fb.floor), ink,
    ledBg: token("--ground", fb.ledBg), led: ink, bad: token("--red", fb.bad), box: token("--surface", fb.box),
  };
}

function create({ rng, w, h, sfx, theme }) {
  const pal = palette(theme);
  let W = w, H = h, u = H / 600;
  const rail = () => H * 0.1, floorY = () => H * 0.9;
  let t = 0, phase = 0, tx = W / 2, prevTx = tx, prevVx = 0;
  let th = 0.4, thv = 0;                       // cable angle, rad/s
  let len = 168, mode = "idle", lock = 0, held = null; // idle | drop | up
  let score = 0, streak = 0, jam = 0, over = false, nextPkg = 0.8, flash = 0, msg = "", msgT = 0;
  const pk = [];
  const mult = () => Math.min(4, 1 + Math.floor(streak / 2));
  const say = (m) => { msg = m; msgT = 0.9; };
  const tip = (l, a, x) => ({ x: x + Math.sin(a) * l * u, y: rail() + 14 * u + Math.cos(a) * l * u });

  function drop() { if (mode === "idle") { mode = "drop"; lock = th; sfx("jump"); } }

  return {
    get score() { return score; },
    get over() { return over; },
    status: () => `JAM ${jam}/5  ×${mult()}`,
    resize(nw, nh) { W = nw; H = nh; u = H / 600; },
    key(name, down) { if (down && (name === "action" || name === "down")) drop(); },
    pointer(type) { if (type === "down") drop(); },
    update(dt) {
      t += dt;
      phase += dt * Math.min(2.3, 0.9 + t * 0.012);
      tx = W / 2 + Math.sin(phase) * W * 0.4;
      const vx = (tx - prevTx) / dt, ax = (vx - prevVx) / dt;
      prevTx = tx; prevVx = vx;
      const L = 168 * u;
      thv += (-(1900 * u / L) * Math.sin(th) - (ax / L) * Math.cos(th) - 0.7 * thv) * dt;
      th = Math.max(-1.05, Math.min(1.05, th + thv * dt));
      flash = Math.max(0, flash - dt); msgT = Math.max(0, msgT - dt);

      nextPkg -= dt;
      if (nextPkg <= 0) {
        pk.push({ x: 40 * u + rng() * (W - 80 * u), y: rail() + 30 * u, vy: Math.min(330, 150 + t * 3.2) * u * (0.85 + rng() * 0.3), bad: rng() < 0.22, held: false });
        nextPkg = Math.max(0.7, 1.15 - t * 0.008) + rng() * 0.35;
      }
      const a = mode === "idle" ? th : lock;
      if (mode === "drop") {
        len += 900 * dt;
        const q = tip(len, a, tx);
        for (const k of pk) if (!k.held && Math.abs(k.x - q.x) < 26 * u && Math.abs(k.y - q.y) < 26 * u) { k.held = true; held = k; mode = "up"; sfx("good"); break; }
        if (len >= 560 && mode === "drop") mode = "up";
      } else if (mode === "up") {
        len -= 700 * dt;
        if (len <= 168) {
          len = 168; mode = "idle"; th = lock; thv = 0;
          if (held) {
            if (held.bad) { jam++; streak = 0; flash = 0.25; say("ERR! +JAM"); sfx("hit"); }
            else { score += 25 * mult(); streak++; say(`+${25 * mult()}`); sfx("chain"); }
            pk.splice(pk.indexOf(held), 1); held = null;
          } else streak = 0;
        }
      }
      if (held) { const q = tip(len, lock, tx); held.x = q.x; held.y = q.y + 24 * u; }
      for (const k of pk) if (!k.held) k.y += k.vy * dt;
      for (let i = pk.length - 1; i >= 0; i--) {
        const k = pk[i];
        if (!k.held && k.y > floorY()) {
          if (!k.bad) { jam++; streak = 0; flash = 0.25; say("JAM!"); sfx("hit"); }
          pk.splice(i, 1);
        }
      }
      if (jam >= 5) over = true;
    },
    draw(c, now) { drawScene(c, W, H, u, pal, { tx, th, len, mode, lock, pk, score, jam, flash, msg, msgT, t, rail: rail(), floor: floorY(), now }); },
  };
}

let grain = null, grainAt = 0;
function noise(c, W, H, now) {
  if (!grain) { grain = document.createElement("canvas"); grain.width = grain.height = 128; }
  if (now - grainAt > 1000 / 12) {            // 12 fps film grain
    grainAt = now;
    const g = grain.getContext("2d"), d = g.createImageData(128, 128);
    for (let i = 0; i < d.data.length; i += 4) { const v = Math.random() * 255; d.data[i] = d.data[i + 1] = d.data[i + 2] = v; d.data[i + 3] = 26; }
    g.putImageData(d, 0, 0);
  }
  c.fillStyle = c.createPattern(grain, "repeat"); c.fillRect(0, 0, W, H);
}

function drawScene(c, W, H, u, pal, s) {
  c.fillStyle = pal.bg; c.fillRect(0, 0, W, H);
  c.fillStyle = pal.floor; c.fillRect(0, s.floor, W, H - s.floor);
  c.fillStyle = pal.ink; c.fillRect(0, s.rail - 18 * u, W, 16 * u);
  c.fillRect(0, s.floor, W, 4 * u);
  for (let x = 0; x < W; x += 24 * u) c.fillRect(x, s.rail - 2 * u, 2 * u, 6 * u);
  c.fillRect(s.tx - 26 * u, s.rail - 10 * u, 52 * u, 24 * u);
  const a = s.mode === "idle" ? s.th : s.lock;
  const tipx = s.tx + Math.sin(a) * s.len * u, tipy = s.rail + 14 * u + Math.cos(a) * s.len * u;
  c.strokeStyle = pal.ink; c.lineWidth = 2.5 * u;
  c.beginPath(); c.moveTo(s.tx, s.rail + 14 * u); c.lineTo(tipx, tipy); c.stroke();
  c.save(); c.translate(tipx, tipy); c.rotate(-a); c.lineWidth = 5 * u; c.lineCap = "round";
  const open = s.mode === "drop" ? 20 : s.mode === "up" ? 8 : 14;
  for (const side of [-1, 0, 1]) { c.beginPath(); c.moveTo(0, 0); c.lineTo(side * open * u, 24 * u); c.stroke(); }
  c.fillStyle = pal.ink; c.fillRect(-8 * u, -8 * u, 16 * u, 12 * u);
  c.restore();
  for (const k of s.pk) {
    const z = 34 * u;
    c.fillStyle = k.bad ? pal.bad : pal.box; c.fillRect(k.x - z / 2, k.y - z / 2, z, z);
    c.strokeStyle = pal.ink; c.lineWidth = 2 * u; c.strokeRect(k.x - z / 2, k.y - z / 2, z, z);
    c.fillStyle = k.bad ? pal.box : pal.ink; c.font = `700 ${11 * u}px ui-monospace,Menlo,monospace`; c.textAlign = "center";
    c.fillText(k.bad ? "ERR" : "PKT", k.x, k.y + 4 * u);
  }
  // LCD readout
  const lw = 230 * u, lh = 64 * u, lx = W - lw - 24 * u, ly = 22 * u;
  c.fillStyle = pal.ledBg; c.fillRect(lx, ly, lw, lh);
  c.shadowColor = pal.led; c.shadowBlur = 10 * u; c.fillStyle = pal.led; c.textAlign = "right";
  c.font = `500 ${40 * u}px ui-monospace,Menlo,monospace`; c.fillText(String(s.score).padStart(6, "0"), lx + lw - 14 * u, ly + 44 * u);
  c.font = `500 ${11 * u}px ui-monospace,Menlo,monospace`; c.textAlign = "left";
  c.fillText(`JAM ${"■".repeat(s.jam)}${"□".repeat(5 - s.jam)}`, lx + 14 * u, ly + 58 * u);
  c.shadowBlur = 0;
  if (s.msgT > 0) { c.globalAlpha = Math.min(1, s.msgT * 2); c.fillStyle = pal.ink; c.font = `700 ${26 * u}px ui-monospace,Menlo,monospace`; c.textAlign = "center"; c.fillText(s.msg, tipx, tipy - 30 * u); c.globalAlpha = 1; }
  if (s.flash > 0) { c.fillStyle = pal.bad; c.globalAlpha = s.flash * 0.7; c.fillRect(0, 0, W, H); c.globalAlpha = 1; }
  noise(c, W, H, s.now);
}

export default {
  id: "gantry-drop", themeId: "claw", title: "GANTRY DROP", sfx: "▮▮ 000000",
  sub: "Time the drop. Catch the packets. Five on the floor and the rail jams.",
  help: "SPACE / click: drop the claw   ·   avoid the red ERR crates",
  create,
  preview(c, W, H, t, theme) {
    const pal = palette(theme), u = H / 600, ph = t * 1.2;
    const drop = (Math.sin(t * 1.6) > 0.7) ? 1 : 0;
    drawScene(c, W, H, u, pal, {
      tx: W / 2 + Math.sin(ph) * W * 0.3, th: Math.sin(ph - 1.2) * 0.5, len: 168 + drop * 150, mode: "idle", lock: 0,
      pk: [{ x: W * 0.3, y: H * 0.5, bad: false }, { x: W * 0.7, y: H * 0.64, bad: true }], score: 1280, jam: 1, flash: 0, msg: "", msgT: 0, rail: H * 0.1, floor: H * 0.9, now: t * 1000,
    });
  },
};
