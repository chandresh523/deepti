// Deepti site, v3: the things in front of the page.
// One transparent canvas lies over the whole page. Its camera is set up so one unit is one CSS pixel at z = 0,
// which lets each object sit on an empty DOM slot and follow it as the page scrolls: the receipt that prints at
// station 4, the seven feature objects and the mark by the download. The slots stay in the DOM for layout,
// pointer events and screen readers; this file only draws, and it draws nothing while no slot is on screen.
import * as THREE from "three";
import { D, root, clamp, lerp, ramp, still, col, onFrame, look, Segs, lineMaterial, setInk, lineMesh, solidMaterial } from "./gl.js";

const Q = new URLSearchParams(location.search);
const $ = (s, el = document) => el.querySelector(s);
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const at = (x, y, z) => new THREE.Matrix4().makeTranslation(x, y, z);
const DADA = ["#e0e027", "#ff5aff", "#3db600", "#0082df", "#fb4947", "#ffffff", "#e0e027"];

/* a spring-damper, x'' = k (target - x) - c x', in small steps so it holds at low frame rates */
function spring(o, key, vkey, target, k, zeta, dt) {
  const c = 2 * Math.sqrt(k) * zeta, n = Math.max(1, Math.ceil(dt * 120)), h = dt / n;
  for (let i = 0; i < n; i++) { o[vkey] += ((target - o[key]) * k - o[vkey] * c) * h; o[key] += o[vkey] * h; }
}
/* a small seeded random, so the stamp's gaps and the paper's grain are the same every time */
function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

function boot() {
  const canvas = $("#things");
  if (!canvas || root.classList.contains("no-webgl")) return;
  let renderer, alive = true;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: !root.classList.contains("safari"), alpha: true, premultipliedAlpha: true, powerPreference: "high-performance" });
  } catch (e) { canvas.style.display = "none"; return; }
  renderer.setClearColor(0x000000, 0);
  root.classList.add("things");
  canvas.addEventListener("webglcontextlost", (e) => { e.preventDefault(); alive = false; root.classList.remove("things", "gl-receipt"); canvas.style.display = "none"; });

  const scene = new THREE.Scene();
  const FOV = 30;
  const camera = new THREE.PerspectiveCamera(FOV, 1, 20, 9000);
  const SH = { uRes: { value: new THREE.Vector2(1, 1) }, uPR: { value: 1 }, uTime: { value: 0 } };
  let vw = 1, vh = 1, pr = 1;
  function resize() {
    vw = innerWidth; vh = innerHeight;
    pr = Math.min(devicePixelRatio || 1, Q.has("pr") ? +Q.get("pr") : root.classList.contains("safari") ? 1.25 : 1.75);
    renderer.setPixelRatio(pr); renderer.setSize(vw, vh, false);
    camera.aspect = vw / vh;
    camera.position.set(0, 0, vh / 2 / Math.tan(THREE.MathUtils.degToRad(FOV / 2)));
    camera.updateProjectionMatrix(); camera.updateMatrixWorld();
    SH.uRes.value.set(vw * pr, vh * pr); SH.uPR.value = pr;
  }
  resize();
  addEventListener("resize", resize);
  const toWorld = (x, y, out) => out.set(x - vw / 2, vh / 2 - y, 0);
  const toScreen = (v, out) => { v.project(camera); out.x = (v.x * 0.5 + 0.5) * vw; out.y = (-v.y * 0.5 + 0.5) * vh; return out; };

  /* ---------- materials: one line shader and one solid shader for every thing, coloured per look ----------
     Segs.D(role, seed, alpha, width): role 0 is the line colour, 1 the accent, 2 the flare. */
  const C = { line: { value: col() }, acc: { value: col() }, flare: { value: col() }, lineA: { value: 1 } };
  const lineMats = [], solidMats = [];
  const HEAD = "uniform vec3 uAcc, uFlr; uniform float uHi, uFade;";
  const SHADE = `
    vCol = d.x < .5 ? uCol : d.x < 1.5 ? uAcc : uFlr;
    vA = uA * (d.z > 0. ? d.z : 1.) * uFade * (1. + uHi * .45);
    gDash = x.x; gW = (d.w > 0. ? d.w : 1.) * (1. + uHi * .18);`;
  function lines(o = {}) {
    const m = lineMaterial(SH, {
      additive: true, head: HEAD + (o.head || ""), displace: o.displace || "return p;", shade: SHADE + (o.shade || ""),
      depthTest: o.depthTest,
      uniforms: { uCol: C.line, uA: C.lineA, uAcc: C.acc, uFlr: C.flare, uHi: { value: 0 }, uFade: { value: 1 }, ...(o.uniforms || {}) },
    });
    lineMats.push(m);
    return m;
  }
  function solid(role, thing) {
    const m = solidMaterial({ color: "#ffffff", alpha: 0.6, side: THREE.DoubleSide, depthWrite: false });
    m.userData = { role, thing };
    solidMats.push(m);
    return m;
  }
  const shadowMaterial = () => new THREE.ShaderMaterial({
    uniforms: { uC: { value: col() }, uA: { value: 0.2 }, uHard: { value: 0 }, uTone: { value: 0 }, uPR: SH.uPR },
    vertexShader: "varying vec2 vU; void main(){ vU = uv * 2. - 1.; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }",
    fragmentShader: `uniform vec3 uC; uniform float uA, uHard, uTone, uPR; varying vec2 vU;
      void main(){
        float r = length(vU);
        float a = uA * mix(pow(1. - smoothstep(0., 1., r), 1.7), step(r, 1.), uHard);
        // manga: the shadow is screentone, dots that grow toward the middle
        vec2 g = mod(gl_FragCoord.xy / uPR, 5.) - 2.5;
        float dotR = 1.1 + 1.1 * (1. - r);
        a = mix(a, step(r, 1.) * (1. - smoothstep(dotR - .5, dotR + .5, length(g))) * .95, uTone);
        if (a < .003) discard;
        gl_FragColor = vec4(uC, a);
        #include <colorspace_fragment>
        gl_FragColor.rgb *= gl_FragColor.a;
      }`,
    transparent: true, depthWrite: false, depthTest: false, premultipliedAlpha: true,
  });
  const shadowMats = [];

  /* ---------- a thing: an object on a slot, with hands-on physics ----------
     Drag spins it about the axis across your stroke and pulls it a little off its slot on a rubber band;
     let go and it keeps the spin, slows, then springs home with a wobble. Press squashes it. It turns to watch
     the pointer, leans in when you hover, and its lines brighten. A click without a drag runs its own action. */
  const things = [], byId = {};
  const qT = new THREE.Quaternion(), axis = V(), eT = new THREE.Euler();
  class Thing {
    constructor(el, id) {
      this.el = el; this.id = id; this.index = things.length;
      this.root = new THREE.Group(); this.pivot = new THREE.Group(); this.body = new THREE.Group();
      this.root.add(this.pivot); this.pivot.add(this.body); scene.add(this.root);
      this.mat = lines(); this.mats = [this.mat]; this.solids = {};
      this.q = new THREE.Quaternion(); this.w = V();
      this.ox = 0; this.oy = 0; this.vx = 0; this.vy = 0; this.px = 0; this.py = 0;
      this.sq = 1; this.sqv = 0; this.hover = 0; this.tx = 0; this.ty = 0; this.grab = false; this.moved = 0;
      this.actK = 0; this.size = 80; this.lift = 0;
      this.shMat = shadowMaterial(); shadowMats.push(this.shMat);
      this.shadow = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.shMat); this.shadow.renderOrder = -2; this.root.add(this.shadow);
      things.push(this); byId[id] = this;
    }
    solidMat(role) { return (this.solids[role] ||= solid(role, this)); }
    /* a group with its own lines; fn(S, add, group) builds it. add(geometry, role, edgeAngle, matrix) adds a solid and its edges. */
    part(parent, fn, mat = this.mat) {
      const g = new THREE.Group(); parent.add(g);
      const S = new Segs();
      const add = (geo, role = "fill", deg = 30, m = null) => {
        if (m) geo.applyMatrix4(m);
        g.add(new THREE.Mesh(geo, this.solidMat(role)));
        if (deg) { const keep = S._d; S.D(role === "acc" || role === "core" ? 1 : role === "flare" ? 2 : 0, 0, keep[2], keep[3]); S.edges(geo, deg); S._d = keep; }
        return g;
      };
      fn(S, add, g);
      if (S.n) g.add(lineMesh(S, mat));
      return g;
    }
    drag(dx, dy) {
      const ang = Math.hypot(dx, dy) * 0.012;
      if (ang > 1e-5) {
        axis.set(dy, dx, 0).normalize();
        qT.setFromAxisAngle(axis, ang); this.q.premultiply(qT);
        this.w.lerp(axis.multiplyScalar(ang * 60), 0.55);
      }
      this.px += dx; this.py -= dy; this.moved += Math.abs(dx) + Math.abs(dy);
    }
    step(dt, st, P, r, t) {
      const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      this.size = Math.min(r.width * 0.34, r.height * 0.42);
      const inside = P.inside && P.x > r.left - 12 && P.x < r.right + 12 && P.y > r.top - 12 && P.y < r.bottom + 12;
      this.hover += ((inside || this.grab ? 1 : 0) - this.hover) * Math.min(1, dt * 7);
      this.actK = Math.max(0, this.actK - dt * 1.4);
      if (st) { this.q.identity(); this.w.set(0, 0, 0); this.ox = this.oy = this.vx = this.vy = 0; this.sq = 1; this.tx = this.ty = 0; }
      else {
        // spin: free while fast, then a spring takes it home
        if (!this.grab) {
          const sp = this.w.length();
          if (sp > 1e-4) { qT.setFromAxisAngle(axis.copy(this.w).divideScalar(sp), sp * dt); this.q.premultiply(qT); }
          if (this.q.w < 0) this.q.set(-this.q.x, -this.q.y, -this.q.z, -this.q.w);
          const home = 1 - clamp((sp - 1.5) / 5);
          const k = 2 * 24 * home * dt;
          this.w.x -= this.q.x * k; this.w.y -= this.q.y * k; this.w.z -= this.q.z * k;
          this.w.multiplyScalar(Math.exp(-dt * (0.6 + 3.4 * home)));
        } else this.w.multiplyScalar(Math.exp(-dt * 9));
        this.q.normalize();
        // the rubber band, the squash, and the lean toward the pointer
        const tx = this.grab ? Math.tanh(this.px / 200) * 64 : 0, ty = this.grab ? Math.tanh(this.py / 200) * 64 : 0;
        spring(this, "ox", "vx", tx, 150, 0.3, dt); spring(this, "oy", "vy", ty, 150, 0.3, dt);
        spring(this, "sq", "sqv", this.grab ? 0.88 : 1, 380, 0.26, dt);
        const att = P.inside ? 0.3 + 0.7 * this.hover : 0;
        const ax = clamp((P.y - cy) / (vh * 0.55), -1, 1) * 0.42 * att, ay = clamp((P.x - cx) / (vw * 0.45), -1, 1) * 0.62 * att;
        this.tx += (ax - this.tx) * Math.min(1, dt * 5); this.ty += (ay - this.ty) * Math.min(1, dt * 5);
      }
      toWorld(cx, cy, this.root.position);
      this.root.position.x += this.ox; this.root.position.y += this.oy;
      this.root.position.z = this.hover * 26 + (1 - this.sq) * -60;
      eT.set(this.tx, this.ty, 0); this.pivot.quaternion.setFromEuler(eT).multiply(this.q);
      const s = this.size, side = 1 / Math.sqrt(Math.max(this.sq, 0.5));
      this.pivot.scale.set(s * side, s * this.sq, s * side);
      const hi = this.hover * 0.75 + (this.grab ? 0.25 : 0) + this.actK * 0.5;
      for (const m of this.mats) m.uniforms.uHi.value = hi;
      if (this.idle) this.idle(t, st ? 0 : dt);
      // the shadow on the slot's floor: smaller and fainter as the thing lifts toward you
      const lift = this.lift + this.hover * 0.25;
      this.shadow.position.set(-this.ox * 0.4, -r.height / 2 + 16 - this.oy * 0.2, -40);
      this.shadow.scale.set(s * (1.25 - lift * 0.3), s * 0.16 * (1.1 - lift * 0.3), 1);
      this.shMat.uniforms.uA.value = this.shadowA * (1 - lift * 0.45);
    }
  }

  /* ---------- the seven feature objects and the mark, in units of about 1 ---------- */
  const BUILD = {
    // the page as an outline with refs the agent can use; a scan reads it top to bottom
    agentview(T) {
      const B = T.body;
      const ROWS = [[0, 0.92], [1, 0.7], [1, 0.5], [2, 0.6], [2, 0.38], [1, 0.8], [0, 0.56], [1, 0.66]];
      const rowY = (i) => 0.74 - i * 0.205, rowX = (i) => -0.6 + ROWS[i][0] * 0.17;
      T.part(B, (S) => {
        S.D(0, 0, 0.3).rect(-0.77, -0.93, -0.62, 1.7, 2.0, 0.05);
        S.D(0, 0, 0.5).rect(-0.81, -0.97, -0.31, 1.7, 2.0, 0.05);
      });
      T.part(B, (S, add) => {
        add(new THREE.BoxGeometry(1.7, 2.0, 0.05), "fill", 30, at(0.0, 0.03, 0));
        ROWS.forEach(([lv, len], i) => {
          const x0 = rowX(i), y = rowY(i);
          S.D(0, 0, 0.95).rect(x0 - 0.035, y - 0.035, 0.03, 0.07, 0.07);
          S.D(0, 0, 0.8).seg(x0 + 0.09, y, 0.03, x0 + 0.09 + len * 0.72, y, 0.03);
          if (lv > 0) S.D(0, 0, 0.4).seg(x0 - 0.135, y, 0.03, x0 - 0.06, y, 0.03);
        });
        S.D(0, 0, 0.4).seg(-0.6, rowY(0) - 0.06, 0.03, -0.6, rowY(7), 0.03);
        S.D(0, 0, 0.4).seg(-0.43, rowY(2) - 0.06, 0.03, -0.43, rowY(4), 0.03);
        [1, 3, 6].forEach((i) => S.D(1, 0, 0.6).E(7).seg(rowX(i) + 0.14 + ROWS[i][1] * 0.72, rowY(i), 0.03, 0.9, rowY(i), 0.3).E(0));
      });
      const refs = [1, 3, 6].map((i, k) => {
        const g = T.part(B, (S, add) => add(new THREE.OctahedronGeometry(0.085), "acc", 1));
        g.position.set(1.0, rowY(i), 0.3); g.userData = { i, k };
        return g;
      });
      const scan = T.part(B, (S) => { S.D(1, 0, 1, 1.25).seg(-0.76, 0, 0.07, 0.84, 0, 0.07); S.D(1, 0, 0.25).seg(-0.76, 0.045, 0.07, 0.84, 0.045, 0.07); });
      let spin = 0;
      T.idle = (t, dt) => {
        const y = 0.9 - ((t / 3.4) % 1) * 1.84;
        scan.position.y = y;
        spin += dt * (1.2 + T.actK * 14);
        for (const g of refs) {
          const near = Math.exp(-Math.pow((y - rowY(g.userData.i)) / 0.11, 2));
          g.rotation.set(0, spin + g.userData.k, 0);
          g.scale.setScalar(1 + near * 0.7 + T.actK * 0.4);
          g.position.y = rowY(g.userData.i) + Math.sin(t * 2 + g.userData.k * 2) * 0.025;
        }
        B.rotation.set(0.12, -0.42 + Math.sin(t * 0.4) * 0.08, 0);
      };
    },
    // code beside the running app, hinged like a book, with checkpoints along a rail
    studio(T) {
      const B = T.body;
      const hl = new THREE.Group(), hr = new THREE.Group(); B.add(hl, hr); hl.position.y = hr.position.y = 0.12;
      T.part(hl, (S, add) => {
        add(new THREE.BoxGeometry(1.12, 1.42, 0.04), "fill", 30, at(-0.6, 0, 0));
        [[0, 0.5, 0], [1, 0.62, 1], [2, 0.4, 0], [2, 0.66, 2], [1, 0.3, 0], [1, 0.55, 1], [2, 0.46, 0], [0, 0.2, 0], [0, 0.58, 1]].forEach(([ind, len, r], i) => {
          const y = 0.56 - i * 0.135, x0 = -1.0 + ind * 0.11;
          S.D(0, 0, 0.28).seg(-1.1, y, 0.03, -1.07, y, 0.03);
          S.D(r === 1 ? 1 : 0, 0, r === 2 ? 0.95 : 0.72).seg(x0, y, 0.03, x0 + len * 0.82, y, 0.03);
        });
      });
      let page;
      T.part(hr, (S, add) => {
        add(new THREE.BoxGeometry(1.12, 1.42, 0.04), "fill", 30, at(0.6, 0, 0));
        S.D(0, 0, 0.8).rect(0.12, 0.5, 0.03, 0.96, 0.12, 0.02);
        add(new THREE.BoxGeometry(0.28, 0.08, 0.03), "acc", 30, at(0.98, 0.56, 0.04));
      });
      page = T.part(hr, (S) => {
        S.D(0, 0, 0.62).rect(0.12, -0.02, 0.03, 0.58, 0.42);
        S.D(0, 0, 0.5).rect(0.76, -0.02, 0.03, 0.32, 0.42);
        S.D(0, 0, 0.5).rect(0.12, -0.6, 0.03, 0.45, 0.48); S.D(0, 0, 0.5).rect(0.63, -0.6, 0.03, 0.45, 0.48);
        S.D(0, 0, 0.7).seg(0.2, 0.24, 0.035, 0.56, 0.24, 0.035); S.D(0, 0, 0.5).seg(0.2, 0.14, 0.035, 0.46, 0.14, 0.035);
      });
      const beads = [-0.75, -0.25, 0.25, 0.75].map((x) => { const g = T.part(B, (S, add) => add(new THREE.IcosahedronGeometry(0.06, 0), "fill", 1)); g.position.set(x, -0.96, 0.36); return g; });
      T.part(B, (S) => S.D(0, 0, 0.45).seg(-1.0, -0.96, 0.36, 1.0, -0.96, 0.36));
      const ring = T.part(B, (S) => S.D(1, 0, 1, 1.2).circle(0, 0, 0, 0.13, 28));
      ring.position.copy(beads[0].position);
      let k = 0, flick = 0;
      T.idle = (t, dt) => {
        const fold = 0.52 + Math.sin(t * 0.7) * 0.05 - T.actK * 0.5;
        hl.rotation.y = fold; hr.rotation.y = -fold;
        const nk = Math.floor(t / 1.8) % 4;
        if (nk !== k) { k = nk; flick = 1; }
        flick = Math.max(0, flick - dt * 3);
        page.visible = flick < 0.5 || Math.floor(flick * 12) % 2 === 0;   // the preview reloads with each checkpoint
        ring.position.lerp(beads[k].position, Math.min(1, dt * 8));
        B.rotation.set(0.16, Math.sin(t * 0.35) * 0.16, 0);
      };
    },
    // the project graph: files, routes and what the browser saw, with data running along some edges
    graph(T) {
      const B = T.body, P = [], n = 12;
      for (let i = 0; i < n; i++) { const y = 1 - (i / (n - 1)) * 2, r = Math.sqrt(1 - y * y), a = i * 2.39996; P.push(V(Math.cos(a) * r * 0.98, y * 0.88, Math.sin(a) * r * 0.98)); }
      P.push(V(0, 0, 0), V(0.34, 0.26, -0.12), V(-0.3, -0.22, 0.22));
      const E = new Set();
      P.forEach((p, i) => P.map((q, j) => [j, p.distanceTo(q)]).filter(([j]) => j !== i).sort((a, b) => a[1] - b[1]).slice(0, 3).forEach(([j]) => E.add(i < j ? i + "," + j : j + "," + i)));
      const spinG = new THREE.Group(); B.add(spinG);
      T.part(spinG, (S, add) => {
        [...E].forEach((key, k) => { const [i, j] = key.split(",").map(Number); const hot = k % 4 === 0; S.D(hot ? 1 : 0, 0, hot ? 0.95 : 0.42).E(hot ? 4 : 0).v(P[i], P[j]); });
        S.E(0);
        P.forEach((p, i) => { const big = i === 12 || i === 3 || i === 8; add(new THREE.IcosahedronGeometry(big ? 0.11 : 0.065, 0), big ? "acc" : "fill", 1, at(p.x, p.y, p.z)); });
      });
      let sp = 0;
      T.idle = (t, dt) => {
        sp += dt * (0.32 + T.actK * 4);
        spinG.rotation.set(0.35 + Math.sin(t * 0.5) * 0.12, sp, 0);
        spring(T, "gs", "gsv", 1 + T.actK * 0.3, 160, 0.25, dt);
        spinG.scale.setScalar(T.gs || 1);
      };
      T.gs = 1; T.gsv = 0;
    },
    // a recorded path replayed by a cursor; the step that held a password is never recorded
    flows(T) {
      const B = T.body;
      const curve = new THREE.CatmullRomCurve3([V(-1.15, -0.55, 0.1), V(-0.62, 0.45, -0.25), V(-0.05, -0.28, 0.3), V(0.52, 0.55, -0.15), V(1.12, -0.35, 0.2)]);
      const pts = curve.getSpacedPoints(90);
      const trail = lines({ head: "uniform float uProg;", shade: "vA *= step(x.y, uProg) * (.3 + .7 * smoothstep(uProg - .45, uProg, x.y));", uniforms: { uProg: { value: 0 } } });
      T.mats.push(trail);
      T.part(B, (S) => S.D(0, 0, 0.32).poly(pts));
      T.part(B, (S) => { S.D(1, 0, 1, 1.5); for (let i = 0; i < pts.length - 1; i++) S.E(0, (i + 1) / (pts.length - 1)).C(i === 0 ? 1 : 0, i === pts.length - 2 ? 1 : 0).v(pts[i], pts[i + 1]); }, trail);
      [0, 0.25, 0.5, 0.75, 1].forEach((u, i) => {
        const g = T.part(B, (S, add) => {
          add(new THREE.BoxGeometry(0.26, 0.17, 0.03), "fill", 30);
          if (i === 3) { S.D(2, 0, 1, 2.2); [-0.06, 0, 0.06].forEach((x) => S.seg(x, 0, 0.02, x, 0, 0.02)); }
          else S.D(0, 0, 0.75).seg(-0.08, 0, 0.02, 0.08, 0, 0.02);
        });
        g.position.copy(curve.getPointAt(u));
      });
      const arrow = new THREE.Shape([[0, 0], [0, -0.3], [0.075, -0.225], [0.135, -0.345], [0.19, -0.318], [0.13, -0.2], [0.235, -0.2]].map(([x, y]) => new THREE.Vector2(x, y)));
      const cur = T.part(B, (S, add) => { add(new THREE.ShapeGeometry(arrow), "acc", false); S.D(0, 0, 1).poly(arrow.getPoints().map((v) => V(v.x, v.y, 0.005)), true); });
      let prog = 0;
      T.idle = (t, dt) => {
        prog += dt * (0.2 + T.actK * 0.9); if (prog > 1.3) prog = 0;
        const u = clamp(prog);
        trail.uniforms.uProg.value = u;
        cur.position.copy(curve.getPointAt(u)); cur.position.z += 0.1;
        cur.rotation.z = Math.sin(t * 6) * 0.06;
        B.rotation.set(0.1, Math.sin(t * 0.4) * 0.26, 0);
      };
      T.onAct = () => { prog = 0; };
    },
    // one bug report packed in a box: the error in flare, a secret blacked out
    bugpack(T) {
      const B = T.body, w = 1.32, h = 0.66, d = 0.92, y0 = -0.78;
      T.part(B, (S, add) => {
        add(new THREE.PlaneGeometry(w, d), "fill", 30, new THREE.Matrix4().makeRotationX(-Math.PI / 2).setPosition(0, y0, 0));
        add(new THREE.PlaneGeometry(w, h), "fill", 30, at(0, y0 + h / 2, -d / 2));
        add(new THREE.PlaneGeometry(d, h), "fill", 30, new THREE.Matrix4().makeRotationY(Math.PI / 2).setPosition(-w / 2, y0 + h / 2, 0));
        add(new THREE.PlaneGeometry(d, h), "fill", 30, new THREE.Matrix4().makeRotationY(Math.PI / 2).setPosition(w / 2, y0 + h / 2, 0));
        add(new THREE.PlaneGeometry(w, h * 0.55), "fill", 30, at(0, y0 + h * 0.275, d / 2));
        // the flaps, folded open
        const flap = (fw, fh, m) => add(new THREE.PlaneGeometry(fw, fh).translate(0, fh / 2, 0), "fill", 30, m);
        flap(w, 0.34, new THREE.Matrix4().makeRotationX(-0.55).setPosition(0, y0 + h, -d / 2));
        flap(d, 0.3, new THREE.Matrix4().makeRotationY(Math.PI / 2).multiply(new THREE.Matrix4().makeRotationX(0.6)).setPosition(-w / 2, y0 + h, 0));
        flap(d, 0.3, new THREE.Matrix4().makeRotationY(-Math.PI / 2).multiply(new THREE.Matrix4().makeRotationX(0.6)).setPosition(w / 2, y0 + h, 0));
      });
      const cards = [0, 1, 2].map((k) => {
        const g = T.part(B, (S, add) => {
          add(new THREE.PlaneGeometry(0.86, 0.6), "fill", 30);
          [0.6, 0.46, 0.54, 0.3].forEach((len, i) => S.D(0, 0, 0.75).seg(-0.33, 0.18 - i * 0.12, 0.006, -0.33 + len, 0.18 - i * 0.12, 0.006));
          if (k === 0) S.D(2, 0, 1, 1.6).seg(-0.33, 0.18, 0.008, 0.14, 0.18, 0.008);
          if (k === 1) add(new THREE.PlaneGeometry(0.32, 0.075), "ink", false, at(-0.1, -0.06, 0.008));
        });
        g.userData.base = V((k - 1) * 0.12, -0.5 + 0.05 * k, -0.22 + k * 0.2);
        g.position.copy(g.userData.base);
        return g;
      });
      T.idle = (t) => {
        cards.forEach((g, k) => {
          const up = Math.max(0, Math.sin(t * 1.5 - k * 1.3)) * 0.2 + T.actK * (0.7 - k * 0.12);
          g.position.y = g.userData.base.y + up;
          g.rotation.z = (k - 1) * 0.06 + Math.sin(t * 1.5 - k) * 0.03;
        });
        T.lift = T.actK * 0.5;
        B.rotation.set(0.38, -0.5 + Math.sin(t * 0.33) * 0.1, 0);
      };
    },
    // a big button under a hinged cover: the cover lifts only while you're here to approve
    approvals(T) {
      const B = T.body;
      T.part(B, (S, add) => {
        add(new THREE.BoxGeometry(1.7, 0.16, 1.2), "fill", 30, at(0, -0.5, 0));
        for (let i = 0; i < 9; i++) { const x = -0.78 + i * 0.19; S.D(1, 0, 0.85).seg(x, -0.565, 0.605, x + 0.085, -0.435, 0.605); }
        add(new THREE.CylinderGeometry(0.035, 0.035, 1.1, 12), "fill", 40, new THREE.Matrix4().makeRotationZ(Math.PI / 2).setPosition(0, -0.4, -0.55));
      });
      const btn = T.part(B, (S, add) => { add(new THREE.CylinderGeometry(0.33, 0.36, 0.14, 40), "flare", 40); S.D(2, 0, 0.9).circle(0, 0.072, 0, 0.25, 40, "xz"); });
      btn.position.set(0, -0.35, 0.06);
      const cover = new THREE.Group(); cover.position.set(0, -0.4, -0.55); B.add(cover);
      T.part(cover, (S, add) => add(new THREE.BoxGeometry(0.98, 0.38, 0.98), "glass", 30, at(0, 0.19, 0.5)));
      const st = { a: -0.06, v: 0, p: 0, pv: 0 };
      T.idle = (t, dt) => {
        const target = T.hover > 0.5 ? -1.3 : -0.04 - 0.05 * Math.max(0, Math.sin(t * 2.4)) * Math.max(0, Math.sin(t * 0.9));
        spring(st, "a", "v", target, 70, 0.32, dt);
        cover.rotation.x = st.a;
        spring(st, "p", "pv", 0, 260, 0.3, dt);
        btn.scale.y = 1 - clamp(st.p) * 0.55; btn.position.y = -0.35 - clamp(st.p) * 0.04;
        B.rotation.set(0.45, -0.5 + Math.sin(t * 0.3) * 0.08, 0);
      };
      T.onAct = () => { if (T.hover > 0.5) { st.pv += 9; } else st.v -= 7; };
    },
    // a shield that trackers fly into and bounce off
    shield(T) {
      const B = T.body;
      const sh = new THREE.Shape(); sh.moveTo(-0.76, 0.92); sh.lineTo(0.76, 0.92); sh.quadraticCurveTo(0.86, -0.25, 0, -1.02); sh.quadraticCurveTo(-0.86, -0.25, -0.76, 0.92);
      const geo = new THREE.ExtrudeGeometry(sh, { depth: 0.14, bevelEnabled: true, bevelThickness: 0.035, bevelSize: 0.035, bevelSegments: 2, curveSegments: 20 });
      geo.translate(0, 0, -0.07);
      const face = T.part(B, (S, add) => {
        add(geo, "fill", 40);
        S.D(1, 0, 0.9).poly(sh.getPoints(40).map((v) => V(v.x * 0.74, v.y * 0.74 + 0.02, 0.115)), true);
        S.D(0, 0, 0.95).circle(0, -0.08, 0.12, 0.38, 32, "xy", 0.62, Math.PI - 0.62);
        S.D(0, 0, 0.95).circle(0, 0.22, 0.12, 0.38, 32, "xy", Math.PI + 0.62, 2 * Math.PI - 0.62);
        S.D(0, 0, 0.95).circle(0, 0.07, 0.12, 0.075, 20);
        S.D(2, 0, 1, 1.3).seg(-0.34, -0.16, 0.125, 0.34, 0.3, 0.125);
      });
      const trackers = lines({
        head: "float gHit = 0., gOn = 1.;",
        displace: `
          float ph = fract(uTime * .36 + d.y);
          float a = d.y * 37.7;
          vec3 st = vec3(cos(a) * 1.95, sin(a) * 1.45, 1.7);
          vec3 hit = vec3(cos(a) * .36, sin(a) * .44 + .02, .16);
          vec3 dir = reflect(normalize(hit - st), vec3(0., 0., 1.));
          gHit = exp(-abs(ph - .5) * 26.);
          gOn = smoothstep(0., .1, ph) * (1. - smoothstep(.76, 1., ph));
          return ph < .5 ? mix(st, hit, ph / .5) : hit + dir * (ph - .5) * 2.6;`,
        shade: "vCol = mix(uCol, uFlr, max(gHit, step(.5, fract(uTime * .36 + d.y)) * .85)); vA *= gOn * (.7 + gHit); gW = 1.8 + gHit * 2.4;",
      });
      T.mats.push(trackers);
      T.part(B, (S) => { for (let i = 0; i < 16; i++) S.D(0, i / 16 + 0.011 * i, 1).seg(0, 0, 0, 0, 0, 0); }, trackers);
      const waveMat = lines(); T.mats.push(waveMat);
      const wave = T.part(B, (S) => S.D(1, 0, 1, 1.4).circle(0, 0, 0.2, 1, 64), waveMat);
      T.idle = (t) => {
        B.rotation.set(0.08, Math.sin(t * 0.5) * 0.28, 0);
        face.position.y = Math.sin(t * 1.2) * 0.03;
        const k = 1 - T.actK;
        wave.visible = T.actK > 0.02; wave.scale.setScalar(0.6 + k * 1.6); waveMat.uniforms.uFade.value = T.actK;
      };
    },
    // the Deepti mark: a ring with a lit centre and two orbits
    ring(T) {
      const B = T.body;
      T.part(B, (S, add) => {
        add(new THREE.TorusGeometry(1, 0.17, 24, 120), "fill", false);
        S.D(0, 0, 0.95).circle(0, 0, 0, 1.17, 120); S.D(0, 0, 0.8).circle(0, 0, 0, 0.83, 96);
        S.D(0, 0, 0.32).circle(0, 0, 0.17, 1, 120); S.D(0, 0, 0.32).circle(0, 0, -0.17, 1, 120);
      });
      const core = T.part(B, (S, add) => { add(new THREE.IcosahedronGeometry(0.3, 3), "core", false); S.D(1, 0, 0.9, 1.2).circle(0, 0, 0, 0.42, 64); });
      const orbits = [[1.1, 0.45, 0.2], [-0.95, -0.4, 2.4]].map(([rx, rz, ph]) => {
        const g = new THREE.Group(); g.rotation.set(rx, 0, rz); B.add(g);
        T.part(g, (S) => S.D(0, 0, 0.4).circle(0, 0, 0, 1.55, 140));
        const bead = lines({ head: "uniform float uOrb;", displace: "float a = d.y + uOrb; return vec3(cos(a) * 1.55, sin(a) * 1.55, 0.);", uniforms: { uOrb: { value: ph } } });
        T.mats.push(bead);
        T.part(g, (S) => { S.D(1, 0, 1, 2.8).seg(0, 0, 0, 0, 0, 0); S.D(1, 3.14, 0.7, 1.9).seg(0, 0, 0, 0, 0, 0); }, bead);
        return { g, bead, ph, a: ph };
      });
      T.boost = 0; T.boostT = 0;
      T.idle = (t, dt) => {
        T.boost += (T.boostT - T.boost) * Math.min(1, dt * 4);
        for (const o of orbits) { o.a += dt * (0.7 + T.boost * 3.2 + T.actK * 6); o.bead.uniforms.uOrb.value = o.a; o.g.rotation.y += dt * (0.12 + T.boost * 0.5); }
        core.scale.setScalar(1 + Math.sin(t * 3) * 0.05 + T.boost * 0.22 + T.actK * 0.35);
        B.rotation.set(0.22 + Math.sin(t * 0.31) * 0.1, Math.sin(t * 0.45) * 0.34, 0);
      };
      T.onAct = () => { T.w.y += 10; };
    },
  };

  for (const el of document.querySelectorAll(".obj[data-obj]")) { const b = BUILD[el.dataset.obj]; if (b) b(new Thing(el, el.dataset.obj)); }
  const ringEl = $("#ring-slot");
  if (ringEl) BUILD.ring(new Thing(ringEl, "ring"));
  const RING = byId.ring;
  // the mark answers the download buttons: it speeds up while you're on one, and spins off when you click it
  for (const a of document.querySelectorAll("#download .go a, #download .pill")) {
    a.addEventListener("pointerenter", () => { if (RING) RING.boostT = 1; });
    a.addEventListener("pointerleave", () => { if (RING) RING.boostT = 0; });
    a.addEventListener("click", () => { if (RING) { RING.w.y += 16; RING.actK = 1; } });
  }

  addEventListener("deepti:drag", (e) => {
    const { id, phase, dx = 0, dy = 0 } = e.detail || {};
    const T = byId[id]; if (!T || still()) return;
    if (phase === "start") { T.grab = true; T.moved = 0; T.px = T.py = 0; T.sqv -= 2.5; }
    else if (phase === "move") T.drag(dx, dy);
    else {
      T.grab = false;
      if (T.moved < 5) { T.actK = 1; T.sqv += 3; if (T.onAct) T.onAct(); }
    }
  });

  /* ---------------- the receipt ----------------
     Thermal paper rises out of a printer's mouth one line at a time. The strip is a chain of joints: it
     remembers the roll and curls back as it grows, the pointer blows on it (harder the faster you move),
     sideways gusts twist it, the verdict stamp jolts it, and "Print it again" tears it off and throws it. */
  const stage = $("#stage"), cap = stage && $(".cap", stage);
  const N = 34;
  const R = {
    ok: false, len: 0, target: 16, total: 300, first: 16, bottoms: [], pw: 0, H: 300, building: false,
    phi: new Float32Array(N), dphi: new Float32Array(N), tw: new Float32Array(N), dtw: new Float32Array(N), Fz: new Float32Array(N), Fx: new Float32Array(N),
    bob: 0, bobV: 0, led: 0, ledC: "acc", yaw: 0, n: 0, verdict: "",
  };
  const PAPER_VERT = /* glsl */`
    #define N ${N}
    uniform vec3 uP[N]; uniform vec3 uS[N];
    uniform float uLen, uLc, uW, uMode; uniform vec2 uShOff;
    varying vec2 vUv; varying float vS; varying vec3 vN; varying vec2 vE;
    void main(){
      float c = (1. - uv.y) * uLc;
      float s = uLen - c;
      float fi = clamp(s / max(uLen, 1.), 0., 1.) * float(N - 1);
      int i0 = int(min(floor(fi), float(N - 2)));
      float f = fi - float(i0);
      vec3 P = mix(uP[i0], uP[i0 + 1], f);
      vec3 S = normalize(mix(uS[i0], uS[i0 + 1], f));
      vec3 T = normalize(uP[i0 + 1] - uP[i0] + vec3(0., 1e-4, 0.));
      vec3 p = P + S * (uv.x - .5) * uW;
      if (s < 0.) p = vec3((uv.x - .5) * uW, s, 0.);
      vN = normalize(normalMatrix * cross(S, T));
      vUv = uv; vS = s; vE = vec2(min(uv.x, 1. - uv.x) * uW, c);
      if (uMode > .5) p.xy += uShOff + vec2(-p.z * .32, p.z * .14);
      gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.);
    }`;
  const PAPER_FRAG = /* glsl */`
    uniform sampler2D uTex; uniform vec3 uPaper, uOutC, uShC; uniform float uShade, uOutline, uFade, uMode, uShA, uHard;
    varying vec2 vUv; varying float vS; varying vec3 vN; varying vec2 vE;
    void main(){
      if (vS < 0.) discard;
      vec4 t = texture2D(uTex, vUv);
      if (t.a < .5) discard;
      if (uMode > .5) {
        float e = min(vE.x, min(vS, vE.y));
        float a = uShA * mix(smoothstep(0., 18., e), 1., uHard) * uFade;
        if (a < .003) discard;
        gl_FragColor = vec4(uShC, a);
        #include <colorspace_fragment>
        gl_FragColor.rgb *= gl_FragColor.a;
        return;
      }
      vec3 n = normalize(vN); if (!gl_FrontFacing) n = -n;
      float l = mix(1., .74 + .3 * max(dot(n, normalize(vec3(-.35, .55, .76))), 0.), uShade);
      vec3 c = gl_FrontFacing ? t.rgb : uPaper * .88;
      c *= l * mix(.58, 1., smoothstep(0., 24., vS));
      float o = (1. - smoothstep(uOutline - .6, uOutline + .6, vE.x)) * step(.01, uOutline);
      c = mix(c, uOutC, o);
      gl_FragColor = vec4(c, uFade);
      #include <colorspace_fragment>
      gl_FragColor.rgb *= gl_FragColor.a;
    }`;
  const tex = { value: null };
  const PS = { uPaper: { value: col() }, uOutC: { value: col() }, uShC: { value: col() }, uShade: { value: 1 }, uOutline: { value: 0 }, uShA: { value: 0.2 }, uHard: { value: 0 }, uShOff: { value: new THREE.Vector2(10, -14) } };
  function paperMaterial(mode, P, S) {
    return new THREE.ShaderMaterial({
      uniforms: { ...PS, uTex: tex, uP: { value: P }, uS: { value: S }, uLen: { value: 0 }, uLc: { value: 300 }, uW: { value: 400 }, uMode: { value: mode }, uFade: { value: 1 } },
      vertexShader: PAPER_VERT, fragmentShader: PAPER_FRAG, side: THREE.DoubleSide,
      transparent: true, premultipliedAlpha: true, depthWrite: mode < 0.5, depthTest: mode < 0.5,
    });
  }
  const RP = Array.from({ length: N }, (_, i) => V(0, i, 0)), RS = Array.from({ length: N }, () => V(1, 0, 0));
  const paperGeo = new THREE.PlaneGeometry(1, 1, 8, 140);
  R.group = new THREE.Group(); R.group.visible = false; scene.add(R.group);
  R.mat = paperMaterial(0, RP, RS); R.shMat = paperMaterial(1, RP, RS);
  R.mesh = new THREE.Mesh(paperGeo, R.mat); R.mesh.frustumCulled = false;
  R.shadow = new THREE.Mesh(paperGeo, R.shMat); R.shadow.frustumCulled = false; R.shadow.renderOrder = -1;
  R.group.add(R.shadow, R.mesh);
  R.slotMat = lines({ depthTest: false }); R.ledMat = lines({ depthTest: false });
  R.slot = null; R.ledMesh = null;

  function buildSlot(pw) {
    if (R.slot) { R.group.remove(R.slot); R.slot.geometry.dispose(); }
    if (R.ledMesh) { R.group.remove(R.ledMesh); R.ledMesh.geometry.dispose(); }
    const S = new Segs(), w = pw / 2 + 18;
    S.D(0, 0, 0.95).rect(-w, -8, 0, w * 2, 13, 6);
    S.D(0, 0, 0.4).rect(-w + 6, -4, -30, w * 2 - 12, 7, 3);
    S.D(0, 0, 0.35).seg(-w, -8, 0, -w + 6, -4, -30).seg(w, -8, 0, w - 6, -4, -30);
    S.D(1, 0, 0.9, 1.5).seg(-pw / 2 - 4, -1.5, -8, pw / 2 + 4, -1.5, -8);
    R.slot = lineMesh(S, R.slotMat); R.slot.renderOrder = 3; R.group.add(R.slot);
    const L = new Segs(); L.D(1, 0, 1, 2.6).seg(w - 13, -1.5, 2, w - 13, -1.5, 2);
    R.ledMesh = lineMesh(L, R.ledMat); R.ledMesh.renderOrder = 4; R.group.add(R.ledMesh);
  }

  // lays the receipt out the way the DOM slip is set, and draws it on paper with the look's mono face
  function drawReceipt(pw) {
    const css = getComputedStyle(root), L = look();
    const fam = css.getPropertyValue("--f-m").trim() || "ui-monospace, monospace";
    const stretch = parseFloat(css.getPropertyValue("--m-st")) < 95 ? "semi-condensed" : "normal";
    const fs = 11.5, lh = 18.6, padX = 20, padT = 24, padB = 40, K = Math.min(3, Math.max(2, pr * 1.5));
    const cv = document.createElement("canvas"), x = cv.getContext("2d");
    const font = (w, size = fs, it = "") => { x.font = `${it}${w} ${size}px ${fam}`; try { x.fontStretch = stretch; } catch (e) { /* older canvas */ } };
    const wrap = (text, ind) => {
      const out = []; let cur = "";
      for (const wd of text.split(" ")) {
        const next = cur ? cur + " " + wd : wd;
        if (cur && x.measureText(next).width > pw - padX * 2 - (out.length ? ind : 0)) { out.push(cur); cur = wd; } else cur = next;
      }
      if (cur) out.push(cur);
      return out;
    };
    const items = [], bottoms = [];
    let y = padT;
    for (const ln of D.receipt || []) {
      const k = ln.kind;
      if (k === "cut") { y += 9; items.push({ k, y }); y += 7; }
      else if (k === "bad" || k === "good") {
        const size = fs * 1.55; font(780, size);
        const w = x.measureText(ln.text).width + 22, h = size + 10;
        y += 5; items.push({ k: "stamp", y, w, h, size, text: ln.text, bad: k === "bad" }); y += h + 7;
      } else if (k === "row") { items.push({ k, y, cells: ln.cells || [ln.text, ""] }); y += lh; }
      else {
        const ind = k === "why" || k === "note" ? fs * 1.2 : 0;
        font(k === "tool" ? 600 : 400, fs, k === "note" ? "italic " : "");
        const rows = wrap(k === "note" ? "› " + ln.text : ln.text, ind);
        items.push({ k, y, rows, ind }); y += rows.length * lh;
      }
      bottoms.push(y);
    }
    const H = Math.ceil(y + padB);
    cv.width = Math.round(pw * K); cv.height = Math.round(H * K);
    x.scale(K, K);
    // the paper; its top is the torn end of the roll
    x.beginPath(); x.moveTo(0, 6);
    for (let xx = 0; xx < pw; xx += 8) { x.lineTo(Math.min(pw, xx + 4), 0.5); x.lineTo(Math.min(pw, xx + 8), 6); }
    x.lineTo(pw, H); x.lineTo(0, H); x.closePath();
    x.fillStyle = L.paper; x.fill();
    const r = rng(7);
    x.fillStyle = L.paperInk;
    for (let i = 0; i < 900; i++) { x.globalAlpha = 0.018 + r() * 0.03; x.fillRect(r() * pw, 6 + r() * (H - 6), 1, 1); }
    x.globalAlpha = 1;
    const base = (yy) => yy + lh * 0.7;
    for (const it of items) {
      if (it.k === "cut") {
        x.strokeStyle = L.paperMeta; x.globalAlpha = 0.55; x.setLineDash([3, 3]); x.lineWidth = 1;
        x.beginPath(); x.moveTo(padX, it.y + 0.5); x.lineTo(pw - padX, it.y + 0.5); x.stroke(); x.setLineDash([]); x.globalAlpha = 1;
      } else if (it.k === "stamp") {
        const c = it.bad ? L.bad : L.good;
        x.save(); x.translate(padX + it.w / 2, it.y + it.h / 2); x.rotate(it.bad ? -0.045 : 0.03);
        x.strokeStyle = c; x.lineWidth = 2.2; x.beginPath();
        if (x.roundRect) x.roundRect(-it.w / 2, -it.h / 2, it.w, it.h, 3); else x.rect(-it.w / 2, -it.h / 2, it.w, it.h);
        x.stroke();
        font(780, it.size); x.fillStyle = c; x.textAlign = "center"; x.fillText(it.text, 0, it.size * 0.36); x.textAlign = "left";
        x.fillStyle = L.paper;   // the rubber leaves gaps
        for (let i = 0; i < 90; i++) { x.globalAlpha = 0.3 + r() * 0.55; x.fillRect(-it.w / 2 + r() * it.w, -it.h / 2 + r() * it.h, 0.8 + r() * 1.8, 0.8 + r() * 1.1); }
        x.globalAlpha = 1; x.restore();
      } else if (it.k === "row") {
        font(400); x.fillStyle = L.paperInk;
        x.fillText(it.cells[0], padX, base(it.y)); x.textAlign = "right"; x.fillText(it.cells[1] || "", pw - padX, base(it.y)); x.textAlign = "left";
      } else {
        font(it.k === "tool" ? 600 : 400, fs, it.k === "note" ? "italic " : "");
        x.fillStyle = it.k === "meta" || it.k === "note" ? L.paperMeta : L.paperInk;
        it.rows.forEach((row, i) => x.fillText(row, padX + (i ? it.ind : 0), base(it.y + i * lh)));
      }
    }
    return { cv, H, bottoms, first: padT - 6 };
  }
  async function buildReceipt() {
    if (!stage || !cap || !(D.receipt && D.receipt.length)) return;
    R.building = true;
    const fam = getComputedStyle(root).getPropertyValue("--f-m").trim();
    try { await Promise.all([document.fonts.load(`400 12px ${fam}`), document.fonts.load(`600 12px ${fam}`), document.fonts.load(`italic 400 12px ${fam}`)]); } catch (e) { /* draw with whatever loaded */ }
    const sr = stage.getBoundingClientRect();
    const pw = Math.round(clamp(sr.width - 12, 260, 400));
    const out = drawReceipt(pw);
    const t = new THREE.CanvasTexture(out.cv);
    t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    const old = tex.value; tex.value = t; if (old) old.dispose();
    R.pw = pw; R.H = out.H; R.bottoms = out.bottoms; R.first = out.first; R.total = out.H;
    for (const m of [R.mat, R.shMat]) { m.uniforms.uLc.value = out.H; m.uniforms.uW.value = pw; }
    buildSlot(pw);
    R.target = targetFor(R.n);
    R.ok = true; R.building = false;
    root.classList.add("gl-receipt");
  }
  const targetFor = (n) => (!n ? R.first : n >= R.bottoms.length ? R.total : R.bottoms[n - 1] + 8);

  addEventListener("deepti:print", (e) => {
    const d = e.detail || {};
    if (d.restart) { tear(); R.len = 0; R.verdict = ""; R.ledC = "acc"; }
    R.n = d.n || 0;
    R.target = targetFor(R.n);
    const ln = D.receipt && D.receipt[R.n - 1];
    if (ln && (ln.kind === "bad" || ln.kind === "good") && !still()) {
      // the stamp lands: a jolt through the strip, a hop, and the light changes
      for (let i = 0; i < N; i++) R.dphi[i] += ((i / N) * 0.5 + 0.1) * (ln.kind === "bad" ? 1.25 : -0.9) / N * 6;
      R.bobV -= 260; R.ledC = ln.kind === "bad" ? "flare" : "acc"; R.verdict = ln.kind;
    }
  });

  // the old receipt comes off in one piece and is thrown up and away
  const torn = [];
  function tear() {
    if (!R.ok || R.len < 30 || !R.group.visible) return;
    const P = RP.map((v) => v.clone()), S = RS.map((v) => v.clone());
    const m = paperMaterial(0, P, S); m.uniforms.uLen.value = R.len; m.uniforms.uLc.value = R.H; m.uniforms.uW.value = R.pw;
    m.depthWrite = false;
    const g = new THREE.Group(); g.position.copy(R.group.position); g.rotation.copy(R.group.rotation);
    g.add(new THREE.Mesh(paperGeo, m)); g.children[0].frustumCulled = false;
    scene.add(g);
    torn.push({ g, m, age: 0, v: V(-60 + Math.random() * 40, 520, 160), w: V(1.4 + Math.random(), 0.6 - Math.random() * 1.2, 1.2 + Math.random()) });
  }

  // the strip: base curl from the roll, plus joints that bend and twist under the forces on them
  const tA = V(), xA = V(), sV = V(), sP = { x: 0, y: 0 };
  function stepReceipt(dt, st, P, PV, t) {
    if (!R.ok || !alive) return false;
    const sr = stage.getBoundingClientRect(), cr = cap.getBoundingClientRect();
    const on = root.classList.contains("wide") && sr.width > 0 && sr.bottom > -80 && sr.top < vh + 80;
    R.group.visible = on;
    if (!on) return false;
    const want = Math.round(clamp(sr.width - 12, 260, 400));
    if (Math.abs(want - R.pw) > 3 && !R.building) buildReceipt();
    toWorld(sr.left + R.pw / 2 + 6, cr.top - 20, R.group.position);
    // feed
    const target = st ? R.total : R.target;
    const feeding = !st && R.len < target - 0.5;
    R.len = st ? target : R.len < target ? Math.min(target, R.len + dt * 360) : Math.max(target, R.len - dt * 900);
    const L = Math.max(R.len, 1), seg = L / (N - 1);
    // forces: the pointer blows on the paper; a slow breeze keeps it alive
    R.group.updateMatrixWorld(true);
    const sp = Math.hypot(PV.x, PV.y);
    for (let i = 0; i < N; i++) {
      let fz = 0, fx = 0;
      if (!st && P.inside) {
        sV.copy(RP[i]).applyMatrix4(R.group.matrixWorld); toScreen(sV, sP);
        const dx = sP.x - P.x, dy = sP.y - P.y, w = Math.exp(-(dx * dx + dy * dy) / (2 * 150 * 150));
        fz = w * (0.22 + Math.min(1.1, sp / 1400));
        fx = w * clamp(PV.x / 1200, -1.4, 1.4);
      }
      if (!st) fz += 0.05 * Math.sin(t * 1.1 + i * 0.17) + 0.03 * Math.sin(t * 2.3 + i * 0.05);
      R.Fz[i] = fz; R.Fx[i] = fx;
    }
    if (!st) {
      const n = Math.max(1, Math.ceil(dt * 120)), h = dt / n;
      for (let it = 0; it < n; it++) {
        let A = 0, B = 0, AX = 0;
        for (let i = N - 1; i >= 0; i--) {
          const si = i * seg, u = i / (N - 1);
          const torque = ((B - si * A) / L) * 60 / N, torqueT = (AX * 2.4) / N;
          A += R.Fz[i]; B += R.Fz[i] * si; AX += R.Fx[i] * u;
          const k = 48 + 440 * (1 - u) * (1 - u), c = 2 * Math.sqrt(k) * 0.2;
          R.dphi[i] += (torque - k * R.phi[i] - c * R.dphi[i]) * h; R.phi[i] = clamp(R.phi[i] + R.dphi[i] * h, -0.05, 0.07);
          const kt = 90 + 320 * (1 - u) * (1 - u), ct = 2 * Math.sqrt(kt) * 0.25;
          R.dtw[i] += (torqueT - kt * R.tw[i] - ct * R.dtw[i]) * h; R.tw[i] = clamp(R.tw[i] + R.dtw[i] * h, -0.035, 0.035);
        }
      }
      if (feeding) for (let i = 2; i < N; i++) R.dtw[i] += (Math.random() - 0.5) * 0.9 * dt;   // the feed chatters
      R.phi[0] = R.dphi[0] = 0;
    } else { R.phi.fill(0); R.dphi.fill(0); R.tw.fill(0); R.dtw.fill(0); }
    // walk the chain
    const sag = 0.55 + 0.45 * ramp(L, 160, 560);
    tA.set(0, 1, 0); xA.set(1, 0, 0);
    let px = 0, py = 0, pz = 0;
    for (let i = 0; i < N; i++) {
      RP[i].set(px, py, pz); RS[i].copy(xA);
      if (i === N - 1) break;
      const sm = (i + 0.5) * seg;
      const bend = 0.0036 * ramp(sm, 70, 430) * sag * seg + R.phi[i];
      tA.applyAxisAngle(xA, -bend);
      xA.applyAxisAngle(tA, R.tw[i]);
      px += tA.x * seg; py += tA.y * seg; pz += tA.z * seg;
    }
    R.mat.uniforms.uLen.value = R.shMat.uniforms.uLen.value = R.len;
    // the whole printer turns a little toward the pointer, and hops when the stamp lands
    const yawT = st ? -0.26 : -0.26 + (P.inside ? clamp((P.x - (sr.left + R.pw / 2)) / 700, -1, 1) * 0.16 : 0);
    R.yaw += (yawT - R.yaw) * Math.min(1, dt * 3);
    spring(R, "bob", "bobV", 0, 300, 0.32, st ? 0 : dt);
    R.group.rotation.set(-0.05, R.yaw, 0);
    R.group.position.y += R.bob * 0.04;
    // the light on the printer: blinks while it prints, then holds the verdict's colour
    R.led += ((feeding ? (Math.sin(t * 24) > 0 ? 1 : 0.25) : R.verdict ? 1 : 0.45) - R.led) * Math.min(1, dt * 20);
    R.ledMat.uniforms.uFade.value = R.led;
    return true;
  }
  function stepTorn(dt) {
    for (let i = torn.length - 1; i >= 0; i--) {
      const o = torn[i];
      o.age += dt;
      if (o.age > 0.12) o.v.y -= 1500 * dt;
      o.g.position.addScaledVector(o.v, dt);
      o.g.rotation.x += o.w.x * dt; o.g.rotation.y += o.w.y * dt; o.g.rotation.z += o.w.z * dt;
      o.m.uniforms.uFade.value = 1 - clamp((o.age - 0.35) / 0.8);
      if (o.age > 1.2) { scene.remove(o.g); o.m.dispose(); torn.splice(i, 1); }
    }
    return torn.length > 0;
  }

  /* ---------- the look ---------- */
  function applyLook() {
    const L = look(), ink = !!L.ink;
    C.line.value.set(L.tLine); C.acc.value.set(L.tAcc); C.flare.value.set(L.tFlare); C.lineA.value = L.tLineA;
    for (const m of lineMats) { setInk(m, ink); m.uniforms.uW.value = L.tW; m.uniforms.uGlow.value = L.tGlow; m.uniforms.uHalo.value = L.tHalo; }
    R.slotMat.uniforms.uW.value = L.tW * 0.9;
    for (const m of solidMats) {
      const u = m.uniforms, role = m.userData.role, T = m.userData.thing;
      u.uFlat.value = L.tFlat; u.uRim.value.set(L.tRim); u.uRimA.value = L.tRimA; u.uGlow.value = 0;
      const fill = D.look === "dada" && T ? DADA[T.index % DADA.length] : L.tFill;
      if (role === "fill") { u.uCol.value.set(fill); u.uA.value = L.tFillA; }
      else if (role === "glass") { u.uCol.value.set(ink ? L.tFill : L.tAcc); u.uA.value = ink ? 0.32 : 0.08; u.uRimA.value = ink ? 0 : 0.5; }
      else if (role === "acc") { u.uCol.value.set(D.look === "dada" ? "#000000" : L.tAcc); u.uA.value = 0.96; }
      else if (role === "flare") { u.uCol.value.set(L.tFlare); u.uA.value = 0.96; }
      else if (role === "ink") { u.uCol.value.set(L.tLine); u.uA.value = 0.96; }
      else if (role === "core") { u.uCol.value.set(L.tAcc); u.uA.value = 0.98; u.uGlow.value = ink ? 0 : 0.55; u.uRimA.value = ink ? 0 : 0.9; u.uRim.value.set("#ffffff"); }
      m.depthWrite = u.uA.value > 0.95;
    }
    for (const m of shadowMats) { m.uniforms.uC.value.set(L.shadow); m.uniforms.uHard.value = L.shadowHard ? 1 : 0; m.uniforms.uTone.value = D.look === "manga" ? 1 : 0; }
    for (const T of things) T.shadowA = L.shadowA * (L.shadowHard ? 0.5 : 1);
    PS.uPaper.value.set(L.paper); PS.uOutC.value.set(L.paperInk); PS.uShC.value.set(L.shadow);
    PS.uShA.value = L.shadowA * (ink ? 1 : 1.2); PS.uHard.value = L.shadowHard ? 1 : 0;
    PS.uShade.value = L.tFlat ? 0.35 : 1;
    PS.uOutline.value = D.look === "manga" || D.look === "dada" ? 2.2 : D.look === "claw" ? 1.2 : 0;
    PS.uShOff.value.set(L.shadowHard ? 9 : 12, L.shadowHard ? -9 : -16);
    if (D.receipt) buildReceipt();
  }
  applyLook();
  addEventListener("deepti:look", applyLook);
  addEventListener("resize", () => { if (R.ok && !R.building) buildReceipt(); });

  /* ---------- every frame ---------- */
  const PV = { x: 0, y: 0 };
  let lastX = null, lastY = null, t = 0, drew = false;
  onFrame((now, dt) => {
    if (!alive) return;
    const st = still(), P = D.pointer || { x: -1e4, y: -1e4, inside: false };
    if (!st) t += dt;
    SH.uTime.value = t;
    // the pointer's velocity, smoothed, for the wind
    if (lastX !== null && dt > 0) {
      PV.x += ((P.x - lastX) / dt - PV.x) * Math.min(1, dt * 12);
      PV.y += ((P.y - lastY) / dt - PV.y) * Math.min(1, dt * 12);
    }
    lastX = P.x; lastY = P.y;
    let any = false;
    for (const T of things) {
      const r = T.el.getBoundingClientRect();
      const vis = r.width > 0 && r.bottom > -60 && r.top < vh + 60 && r.right > -60 && r.left < vw + 60;
      T.root.visible = vis;
      if (!vis) { T.grab = false; continue; }
      any = true;
      T.step(dt, st, P, r, t);
    }
    if (stepReceipt(dt, st, P, PV, t)) any = true;
    if (stepTorn(dt)) any = true;
    if (D.skipDraw) return;
    if (any) { renderer.render(scene, camera); drew = true; }
    else if (drew) { renderer.clear(); drew = false; }
  });
  if (Q.has("test")) D.__things = { things, byId, R, camera, scene };
}
boot();
