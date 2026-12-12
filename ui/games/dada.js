// DADA RUSH — hard-cut Bauhaus grid. Chase D-A-D-A in order; wrong letters break the chain; never touch your own trail.
const COLS = 26, ROWS = 16, WORD = ["D", "A", "D", "A"];
const PAL = { bg: "#8458f2", alt: "#e0e027", red: "#fb4947", green: "#3db600", blue: "#0082df", ink: "#000000", paper: "#ffffff" };
const DIRS = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };

function create({ rng, w, h, sfx }) {
  let W = w, H = h;
  const snake = [{ x: 6, y: 8 }, { x: 5, y: 8 }, { x: 4, y: 8 }];
  let dir = "right", queue = [], grow = 0, ci = 0, score = 0, t = 0, acc = 0, over = false, cuts = 0, popup = null;
  let tiles = [];
  const wrap = (v, n) => (v + n) % n;
  const free = (x, y) => !snake.some((s) => s.x === x && s.y === y) && !tiles.some((k) => k.x === x && k.y === y);
  const dist = (a, b) => { const dx = Math.abs(a.x - b.x), dy = Math.abs(a.y - b.y); return Math.min(dx, COLS - dx) + Math.min(dy, ROWS - dy); };
  const interval = () => Math.max(0.075, 0.14 - 0.0006 * t);

  function place(letter) {
    for (let i = 0; i < 200; i++) {
      const p = { x: Math.floor(rng() * COLS), y: Math.floor(rng() * ROWS) };
      if (free(p.x, p.y) && dist(p, snake[0]) >= 4) return { ...p, letter };
    }
    return null;
  }
  function respawn() {
    tiles = [];
    const need = WORD[ci], other = need === "D" ? "A" : "D";
    for (const l of [need, other, other]) { const k = place(l); if (k) { k.target = l === need && !tiles.some((q) => q.target); tiles.push(k); } }
  }
  respawn();

  function turn(name) {
    const last = queue.length ? queue[queue.length - 1] : dir;
    const [lx, ly] = DIRS[last], [nx, ny] = DIRS[name];
    if (lx + nx === 0 && ly + ny === 0) return;           // no reversing into yourself
    if (name !== last && queue.length < 2) queue.push(name);
  }
  function step() {
    if (queue.length) dir = queue.shift();
    const head = snake[0], [dx, dy] = DIRS[dir];
    const nh = { x: wrap(head.x + dx, COLS), y: wrap(head.y + dy, ROWS) };
    if (snake.slice(0, snake.length - (grow > 0 ? 0 : 1)).some((s) => s.x === nh.x && s.y === nh.y)) { over = true; cuts = 6; sfx("hit"); return; }
    snake.unshift(nh);
    if (grow > 0) grow--; else snake.pop();
    const hit = tiles.findIndex((k) => k.x === nh.x && k.y === nh.y);
    if (hit < 0) return;
    const k = tiles[hit];
    if (k.target) {
      score += 10 * (ci + 1); grow++; ci++; sfx("good"); cuts = 2;
      popup = { text: WORD.slice(0, ci).join("-"), at: t };
      if (ci === WORD.length) { score += 40; ci = 0; popup = { text: "D-A-D-A!", at: t, big: true }; sfx("chain"); cuts = 4; }
    } else { score += 2; ci = 0; popup = { text: "BROKEN", at: t }; sfx("hit"); cuts = 2; }
    respawn();
  }

  return {
    get score() { return score; },
    get over() { return over; },
    status: () => `CHAIN ${WORD.map((l, i) => (i < ci ? l : "·")).join("-")}`,
    resize(nw, nh) { W = nw; H = nh; },
    key(name, down) { if (down && DIRS[name]) turn(name); },
    pointer(type, x, y) {
      if (type !== "down") return;
      const { cell, ox, oy } = geom(W, H), head = snake[0];
      const dx = x - (ox + (head.x + 0.5) * cell), dy = y - (oy + (head.y + 0.5) * cell);
      turn(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? "right" : "left") : (dy > 0 ? "down" : "up"));
    },
    update(dt) {
      t += dt; acc += dt;
      if (cuts > 0) cuts -= dt * 60;                       // measured in frames: hard cuts, never eased
      while (acc >= interval() && !over) { acc -= interval(); step(); }
    },
    draw(c, now) { draw(c, W, H, { snake, tiles, ci, score, over, cuts, popup, t, now }); },
  };
}

function geom(W, H) {
  const cell = Math.floor(Math.min(W / COLS, (H - 70) / ROWS));
  return { cell, ox: Math.floor((W - cell * COLS) / 2), oy: Math.floor((H - cell * ROWS) / 2) + 24 };
}

function draw(c, W, H, s) {
  const inv = s.cuts > 0 && Math.floor(s.cuts) % 2 === 0;                 // 2-frame colour inversion on events
  c.fillStyle = inv ? PAL.alt : PAL.bg; c.fillRect(0, 0, W, H);
  const { cell, ox, oy } = geom(W, H);
  c.fillStyle = inv ? PAL.bg : PAL.alt; c.fillRect(ox, oy, cell * COLS, cell * ROWS);
  c.strokeStyle = PAL.ink; c.lineWidth = 1;
  c.beginPath();
  for (let x = 0; x <= COLS; x++) { c.moveTo(ox + x * cell + 0.5, oy); c.lineTo(ox + x * cell + 0.5, oy + ROWS * cell); }
  for (let y = 0; y <= ROWS; y++) { c.moveTo(ox, oy + y * cell + 0.5); c.lineTo(ox + COLS * cell, oy + y * cell + 0.5); }
  c.globalAlpha = 0.3; c.stroke(); c.globalAlpha = 1;
  c.strokeStyle = PAL.ink; c.lineWidth = 3; c.strokeRect(ox, oy, cell * COLS, cell * ROWS);
  const blink = Math.floor(s.now / 250) % 2 === 0;                          // 4 Hz hard on/off
  const colors = [PAL.green, PAL.blue, PAL.red];
  s.tiles.forEach((k, i) => {
    c.fillStyle = k.target ? PAL.red : colors[i % 2]; c.fillRect(ox + k.x * cell + 2, oy + k.y * cell + 2, cell - 4, cell - 4);
    c.strokeStyle = PAL.ink; c.lineWidth = 2; c.strokeRect(ox + k.x * cell + 2, oy + k.y * cell + 2, cell - 4, cell - 4);
    if (k.target && !blink) return;
    c.fillStyle = k.target ? PAL.paper : PAL.ink; c.font = `400 ${cell * 0.78}px "Nimbus Roman No9 L","Times New Roman",serif`; c.textAlign = "center";
    c.fillText(k.letter, ox + (k.x + 0.5) * cell, oy + (k.y + 0.5) * cell + cell * 0.27);
  });
  s.snake.forEach((p, i) => {
    c.fillStyle = i === 0 ? PAL.paper : PAL.ink; c.fillRect(ox + p.x * cell + 1, oy + p.y * cell + 1, cell - 2, cell - 2);
    c.strokeStyle = i === 0 ? PAL.ink : PAL.paper; c.lineWidth = 1; c.strokeRect(ox + p.x * cell + 3, oy + p.y * cell + 3, cell - 6, cell - 6);
  });
  // chain tracker: D-A-D-A tiles fill in, hard cut
  const z = 34;
  WORD.forEach((l, i) => {
    const x = ox + i * (z + 6), y = oy - z - 10, done = i < s.ci;
    c.fillStyle = done ? PAL.red : PAL.paper; c.fillRect(x, y, z, z); c.strokeStyle = PAL.ink; c.lineWidth = 2; c.strokeRect(x, y, z, z);
    c.fillStyle = done ? PAL.paper : PAL.ink; c.font = `400 ${z * 0.8}px "Nimbus Roman No9 L","Times New Roman",serif`; c.textAlign = "center"; c.fillText(l, x + z / 2, y + z * 0.78);
  });
  c.textAlign = "right"; c.fillStyle = PAL.paper; c.font = `400 ${z * 0.9}px "Nimbus Roman No9 L","Times New Roman",serif`;
  c.fillText(String(s.score), ox + cell * COLS, oy - 14);
  if (s.popup && s.t - s.popup.at < 0.6 && Math.floor((s.t - s.popup.at) * 12) % 2 === 0) {
    c.textAlign = "center"; c.fillStyle = PAL.ink; c.font = `400 ${s.popup.big ? 96 : 56}px "Nimbus Roman No9 L","Times New Roman",serif`;
    c.fillText(s.popup.text, W / 2, oy + (cell * ROWS) / 2);
  }
}

export default {
  id: "dada-rush", themeId: "dada", title: "DADA RUSH", sfx: "D-A-D-A",
  sub: "Eat D, A, D, A in order. Wrong letter breaks the chain. Don't bite your own trail.",
  help: "ARROWS / WASD or click to steer   ·   edges wrap around",
  create,
  preview(c, W, H, t) {
    const n = Math.floor(t * 6) % 12;
    const snake = Array.from({ length: 6 }, (_, i) => ({ x: 8 + n - i, y: 8 }));
    draw(c, W, H, { snake, tiles: [{ x: 8 + 5, y: 8, letter: "D", target: true }, { x: 4, y: 3, letter: "A" }, { x: 19, y: 12, letter: "A" }], ci: Math.floor(t / 2) % 4, score: 140, over: false, cuts: 0, popup: null, t, now: t * 1000 });
  },
};
