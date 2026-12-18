// Deepti site, v3: shared WebGL pieces.
// Everything is drawn as lines of light: each line segment is one instanced quad, widened in screen space
// and anti-aliased in the fragment shader, so widths hold at any pixel ratio and glow without post-processing.
import * as THREE from "three";

export const D = (window.Deepti ||= {});
export const root = document.documentElement;
export const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const ease = (t) => t * t * (3 - 2 * t);
export const ramp = (s, a, b) => ease(clamp((s - a) / (b - a)));
export const out3 = (t) => 1 - Math.pow(1 - clamp(t), 3);
export const still = () => (typeof D.still === "function" ? D.still() : matchMedia("(prefers-reduced-motion: reduce)").matches);
export const col = (hex = "#ffffff") => new THREE.Color(hex);
export const emit = (name, detail) => dispatchEvent(new CustomEvent("deepti:" + name, { detail }));

/* One loop for the whole page: app.js owns requestAnimationFrame and calls every subscriber in order. */
export function onFrame(fn) {
  if (typeof D.onFrame === "function") return D.onFrame(fn);
  let last = performance.now();
  const tick = (now) => { const dt = Math.min(0.05, (now - last) / 1000); last = now; fn(now, dt); requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
}

/* ---------- the five looks, as the WebGL side sees them ----------
   ink: 0 draws light on a dark night (additive, bloom); 1 draws ink on paper (normal blending, no bloom).
   fills: per page part [colour, alpha]: body, header, hero, cart, products, hero image, cards, buttons, layer panes, cart rows. */
export const LOOKS = {
  night: {
    ink: 0, bgMode: 0, bg: "#05070a", bg2: "#12151c", fog: 0.017, bloom: 0.9,
    line: "#8ea0c8", lineA: 0.3, width: 1.2, glow: 0.5, halo: 3,
    lamp: "#7fb0ff", flare: "#ff6a52", pass: "#7fb0ff", fail: "#ff6a52", edit: "#c8dcff",
    fills: [["#7fb0ff", 0.012], ["#7fb0ff", 0.02], ["#7fb0ff", 0.012], ["#7fb0ff", 0.024], ["#7fb0ff", 0.012], ["#7fb0ff", 0.03], ["#7fb0ff", 0.012], ["#7fb0ff", 0.12], ["#7fb0ff", 0.006], ["#7fb0ff", 0.02]],
    dots: -1, fillLit: 1,
    word: "#7fb0ff", wordA: 0.3, wordFillA: 0.0, verdictA: 1, verdictFillA: 0.05,
    dust: ["#7f96c8"], dustA: 0.6, dustW: 2.2,
    mark: "#9aa6c0", core: "#7fb0ff", sheet: 1,
    tLine: "#c9d3ec", tLineA: 0.85, tAcc: "#7fb0ff", tFlare: "#ff7d66", tFill: "#11141b", tFillA: 0.6, tRim: "#7fb0ff", tRimA: 0.6, tFlat: 0, tW: 1.35, tGlow: 0.55, tHalo: 2.5,
    paper: "#f1f3f7", paperInk: "#18203a", paperMeta: "#4c5674", bad: "#c2361f", good: "#2357c4", slot: "#7fb0ff", shadow: "#7fb0ff", shadowA: 0.22,
  },
  glass: {
    ink: 1, bgMode: 1, bg: "#eef1f7", bg2: "#c3cbdb", fog: 0, bloom: 0,
    line: "#1b2230", lineA: 0.5, width: 1.15, glow: 0, halo: 0,
    lamp: "#0a6cff", flare: "#e0393e", pass: "#0a6cff", fail: "#e0393e", edit: "#0a6cff",
    fills: [["#ffffff", 0.22], ["#ffffff", 0.4], ["#ffffff", 0.16], ["#ffffff", 0.34], ["#ffffff", 0.16], ["#dfe7ff", 0.5], ["#ffffff", 0.32], ["#0a6cff", 0.92], ["#ffffff", 0.1], ["#ffffff", 0.3]],
    dots: -1, fillLit: 0.5,
    word: "#0a0d14", wordA: 0.16, wordFillA: 0.5, wordFill: "#ffffff", verdictA: 0.9, verdictFillA: 0.85,
    dust: ["#ffffff"], dustA: 0.9, dustW: 3.2,
    mark: "#0a0d14", core: "#0a6cff", sheet: 1,
    tLine: "#0a0d14", tLineA: 0.6, tAcc: "#0a6cff", tFlare: "#e0393e", tFill: "#ffffff", tFillA: 0.5, tRim: "#ffffff", tRimA: 0.95, tFlat: 0, tW: 1.25, tGlow: 0, tHalo: 0,
    paper: "#ffffff", paperInk: "#0a0d14", paperMeta: "#3a4459", bad: "#e0393e", good: "#0a6cff", slot: "#0a0d14", shadow: "#1b2230", shadowA: 0.18,
  },
  manga: {
    ink: 1, bgMode: 2, bg: "#f1e8d0", bg2: "#e7dcc0", fog: 0, bloom: 0,
    line: "#0d0d0d", lineA: 0.95, width: 1.9, glow: 0, halo: 0,
    lamp: "#d7261e", flare: "#d7261e", pass: "#0d0d0d", fail: "#d7261e", edit: "#d7261e",
    fills: [["#faf5e6", 0.5], ["#faf5e6", 0.0], ["#faf5e6", 0.0], ["#faf5e6", 0.9], ["#faf5e6", 0.0], ["#faf5e6", 0.9], ["#faf5e6", 0.85], ["#d7261e", 1], ["#faf5e6", 0], ["#faf5e6", 0.0]],
    dots: 5, fillLit: 0,
    word: "#0d0d0d", wordA: 0.55, wordFillA: 0.06, wordFill: "#0d0d0d", verdictA: 1, verdictFillA: 1,
    dust: ["#0d0d0d"], dustA: 0.5, dustW: 2.2,
    mark: "#0d0d0d", core: "#d7261e", sheet: 0,
    tLine: "#0d0d0d", tLineA: 1, tAcc: "#d7261e", tFlare: "#d7261e", tFill: "#faf5e6", tFillA: 1, tRim: "#0d0d0d", tRimA: 0, tFlat: 1, tW: 2.3, tGlow: 0, tHalo: 0,
    paper: "#faf5e6", paperInk: "#0d0d0d", paperMeta: "#3a3a3c", bad: "#d7261e", good: "#0d0d0d", slot: "#0d0d0d", shadow: "#0d0d0d", shadowA: 0.9, shadowHard: 1,
  },
  claw: {
    ink: 1, bgMode: 3, bg: "#c7c7c7", bg2: "#e2e2e2", fog: 0, bloom: 0,
    line: "#161616", lineA: 0.88, width: 1.4, glow: 0, halo: 0,
    lamp: "#d8304e", flare: "#d8304e", pass: "#161616", fail: "#d8304e", edit: "#d8304e",
    fills: [["#e2e2e2", 0.55], ["#d2d2d2", 0.9], ["#efefef", 0.0], ["#efefef", 0.75], ["#efefef", 0.0], ["#d2d2d2", 0.9], ["#efefef", 0.75], ["#d8304e", 1], ["#e2e2e2", 0], ["#d2d2d2", 0.6]],
    dots: -1, fillLit: 0,
    word: "#161616", wordA: 0.5, wordFillA: 0.07, wordFill: "#161616", verdictA: 1, verdictFillA: 1,
    dust: ["#161616"], dustA: 0.28, dustW: 2,
    mark: "#161616", core: "#d8304e", sheet: 0,
    tLine: "#161616", tLineA: 1, tAcc: "#d8304e", tFlare: "#d8304e", tFill: "#efefef", tFillA: 1, tRim: "#161616", tRimA: 0, tFlat: 1, tW: 1.7, tGlow: 0, tHalo: 0,
    paper: "#efefef", paperInk: "#161616", paperMeta: "#3b3b3b", bad: "#d8304e", good: "#161616", slot: "#161616", shadow: "#161616", shadowA: 0.3,
  },
  dada: {
    ink: 1, bgMode: 4, bg: "#8458f2", bg2: "#e0e027", fog: 0, bloom: 0,
    line: "#000000", lineA: 1, width: 1.6, glow: 0, halo: 0,
    lamp: "#ffffff", flare: "#fb4947", pass: "#e0e027", fail: "#fb4947", edit: "#ffffff",
    fills: [["#e0e027", 1], ["#ff5aff", 1], ["#3db600", 1], ["#0082df", 1], ["#fb4947", 1], ["#ffffff", 1], ["#e0e027", 1], ["#000000", 1], ["#e0e027", 0], ["#ffffff", 1]],
    dots: -1, fillLit: 0,
    word: "#000000", wordA: 0.9, wordFillA: 0.0, wordFill: "#000000", verdictA: 1, verdictFillA: 1,
    dust: ["#e0e027", "#3db600", "#0082df", "#ff5aff", "#fb4947", "#ffffff"], dustA: 1, dustW: 4,
    mark: "#000000", core: "#e0e027", sheet: 0,
    tLine: "#000000", tLineA: 1, tAcc: "#ffffff", tFlare: "#fb4947", tFill: "#ffffff", tFillA: 1, tRim: "#000000", tRimA: 0, tFlat: 1, tW: 2, tGlow: 0, tHalo: 0,
    paper: "#ffffff", paperInk: "#000000", paperMeta: "#000000", bad: "#fb4947", good: "#000000", slot: "#000000", shadow: "#000000", shadowA: 1, shadowHard: 1,
  },
};
export const look = () => LOOKS[D.look] || LOOKS.night;

/* ---------- GLSL shared by every shader ---------- */
export const COMMON = /* glsl */`
vec3 rotX(vec3 p, float a){ float c = cos(a), s = sin(a); return vec3(p.x, c*p.y - s*p.z, s*p.y + c*p.z); }
vec3 rotY(vec3 p, float a){ float c = cos(a), s = sin(a); return vec3(c*p.x + s*p.z, p.y, -s*p.x + c*p.z); }
vec3 rotZ(vec3 p, float a){ float c = cos(a), s = sin(a); return vec3(c*p.x - s*p.y, s*p.x + c*p.y, p.z); }
float h1(float n){ return fract(sin(n * 12.9898 + 4.1414) * 43758.5453); }
`;

/* ---------- segments ---------- */
const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
export class Segs {
  constructor() { this.a = []; this.b = []; this.d = []; this.e = []; this.c = []; this._d = [0, 0, 0, 0]; this._e = [0, 0, 0, 0]; this._c = [1, 1]; }
  get n() { return this.a.length / 3; }
  D(x = 0, y = 0, z = 0, w = 0) { this._d = [x, y, z, w]; return this; }
  E(x = 0, y = 0, z = 0, w = 0) { this._e = [x, y, z, w]; return this; }
  /* round caps at the start and end of the next segments: off where a line continues straight on, so joints aren't drawn twice */
  C(a = 1, b = 1) { this._c = [a, b]; return this; }
  seg(x1, y1, z1, x2, y2, z2) { this.a.push(x1, y1, z1); this.b.push(x2, y2, z2); this.d.push(...this._d); this.e.push(...this._e); this.c.push(...this._c); return this; }
  v(p, q) { return this.seg(p.x, p.y, p.z, q.x, q.y, q.z); }
  poly(pts, closed = false) {
    const n = pts.length; if (n < 2) return this;
    const m = closed ? n : n - 1, keep = this._c, cos = Math.cos(0.45);
    const sharp = (i) => {
      const a = pts[(i - 1 + n) % n], b = pts[i], c = pts[(i + 1) % n];
      const x1 = b.x - a.x, y1 = b.y - a.y, z1 = b.z - a.z, x2 = c.x - b.x, y2 = c.y - b.y, z2 = c.z - b.z;
      const l = Math.hypot(x1, y1, z1) * Math.hypot(x2, y2, z2);
      return l < 1e-12 || (x1 * x2 + y1 * y2 + z1 * z2) / l < cos;
    };
    for (let i = 0; i < m; i++) {
      const s0 = (!closed && i === 0) || sharp(i), s1 = (!closed && i === m - 1) || sharp((i + 1) % n);
      this._c = [s0 ? 1 : 0, s1 ? 1 : 0];
      this.v(pts[i], pts[(i + 1) % n]);
    }
    this._c = keep;
    return this;
  }
  /* a circle or arc in a plane through (cx,cy,cz): "xy", "xz" or "yz" */
  circle(cx, cy, cz, r, n = 48, plane = "xy", a0 = 0, a1 = Math.PI * 2) {
    const pts = [], full = Math.abs(a1 - a0 - Math.PI * 2) < 1e-6;
    for (let i = 0; i <= (full ? n - 1 : n); i++) {
      const a = a0 + ((a1 - a0) * i) / n, c = Math.cos(a) * r, s = Math.sin(a) * r;
      pts.push(plane === "xy" ? V3(cx + c, cy + s, cz) : plane === "xz" ? V3(cx + c, cy, cz + s) : V3(cx, cy + c, cz + s));
    }
    return this.poly(pts, full);
  }
  /* an axis-aligned rectangle in the xy plane, optionally with rounded corners */
  rect(x, y, z, w, h, r = 0) {
    if (!r) return this.poly([V3(x, y, z), V3(x + w, y, z), V3(x + w, y + h, z), V3(x, y + h, z)], true);
    const pts = [], q = Math.PI / 2;
    const arc = (cx, cy, a0) => { for (let i = 0; i <= 6; i++) { const a = a0 + (q * i) / 6; pts.push(V3(cx + Math.cos(a) * r, cy + Math.sin(a) * r, z)); } };
    arc(x + w - r, y + r, -q); arc(x + w - r, y + h - r, 0); arc(x + r, y + h - r, q); arc(x + r, y + r, 2 * q);
    return this.poly(pts, true);
  }
  /* the sharp edges of any geometry (EdgesGeometry), optionally transformed */
  edges(geometry, deg = 25, m = null) {
    const eg = new THREE.EdgesGeometry(geometry, deg);
    if (m) eg.applyMatrix4(m);
    const p = eg.attributes.position.array;
    for (let i = 0; i < p.length; i += 6) this.seg(p[i], p[i + 1], p[i + 2], p[i + 3], p[i + 4], p[i + 5]);
    eg.dispose();
    return this;
  }
}

/* ---------- the line shader ---------- */
const lineVert = (head, displace, shade) => /* glsl */`
attribute vec3 iA; attribute vec3 iB; attribute vec4 iD; attribute vec4 iE; attribute vec2 iC;
uniform vec2 uRes; uniform float uPR, uTime, uW, uHalo, uGlow, uInk, uFog, uA; uniform vec3 uCol;
varying vec3 vCol; varying float vA; varying vec4 vUL; varying float vDash;
float gW = 1.; float gDash = 0.;
${COMMON}
${head}
vec3 displace(vec3 p, vec4 d, vec4 x, float end){ ${displace} }
void shade(vec3 p, vec4 d, vec4 x, float end){ ${shade} }
void main(){
  float end = position.x;
  vec3 a = displace(iA, iD, iE, 0.);
  if (end < .5) shade(a, iD, iE, 0.);
  vec3 b = displace(iB, iD, iE, 1.);
  if (end > .5) shade(b, iD, iE, 1.);
  vec4 ca = projectionMatrix * modelViewMatrix * vec4(a, 1.);
  vec4 cb = projectionMatrix * modelViewMatrix * vec4(b, 1.);
  vDash = gDash;
  if (ca.w < .05 || cb.w < .05) { gl_Position = vec4(0., 0., 2., 1.); vA = 0.; vUL = vec4(0.); return; }
  vec2 sa = ca.xy / ca.w * .5 * uRes, sb = cb.xy / cb.w * .5 * uRes, dv = sb - sa;
  float len = length(dv);
  vec2 dir = len > .001 ? dv / len : vec2(1., 0.);
  vec2 nrm = vec2(-dir.y, dir.x);
  float hw = max(uW * gW * uPR * .5, .3);
  float w = hw + uHalo * uPR + 1.;
  vec4 c = end < .5 ? ca : cb;
  float wa = iC.x > .5 ? w : 0., wb = iC.y > .5 ? w : 0.;
  c.xy += (nrm * position.y * w + dir * (end < .5 ? -wa : wb)) / (.5 * uRes) * c.w;
  gl_Position = c;
  vUL = vec4(end < .5 ? -wa : len + wb, position.y * w, len, hw);
  vA *= exp(-uFog * uFog * c.w * c.w);
}`;
const LINE_FRAG = /* glsl */`
uniform float uPR, uHalo, uGlow, uInk, uTime, uClearK;
uniform vec4 uClear;
varying vec3 vCol; varying float vA; varying vec4 vUL; varying float vDash;
void main(){
  float du = max(0., max(-vUL.x, vUL.x - vUL.z));
  float d = length(vec2(du, vUL.y)), hw = vUL.w;
  float core = clamp(hw + .5 - d, 0., 1.);
  float halo = uGlow * exp(-max(d - hw, 0.) / max(uHalo * uPR * .4, .01)) * .55;
  float a = (core + halo * (1. - core)) * vA;
  if (vDash > 0.) a *= step(.42, fract(clamp(vUL.x / max(vUL.z, 1.), 0., 1.) * vDash - uTime * 1.7));
  if (uClearK > 0.) {                                   // the copy's column: lines thin out under the words, feathered, never to nothing
    vec2 q = gl_FragCoord.xy, e = max(max(uClear.xy - q, q - uClear.zw), vec2(0.));
    a *= 1. - uClearK * (1. - smoothstep(0., 40. * uPR, length(e)));
  }
  if (uInk > .5) a = min(a, 1.);
  if (a < .003) discard;
  gl_FragColor = vec4(vCol, a);
  #include <colorspace_fragment>
  gl_FragColor.rgb *= gl_FragColor.a;
}`;

/* shared: { uRes, uPR, uTime } of the renderer the material draws with */
export function lineMaterial(shared, o = {}) {
  const uniforms = {
    ...shared,
    uW: { value: o.width ?? 1.2 }, uHalo: { value: o.halo ?? 0 }, uGlow: { value: o.glow ?? 0 }, uInk: { value: o.additive ? 0 : 1 }, uFog: { value: o.fog ?? 0 },
    uCol: { value: col(o.color ?? "#ffffff") }, uA: { value: o.alpha ?? 1 },
    ...(o.uniforms || {}),
  };
  return new THREE.ShaderMaterial({
    uniforms,
    vertexShader: lineVert(o.head || "", o.displace || "return p;", o.shade || "vCol = uCol; vA = uA;"),
    fragmentShader: LINE_FRAG,
    transparent: true, depthWrite: false, depthTest: o.depthTest ?? true,
    blending: o.additive ? THREE.AdditiveBlending : THREE.NormalBlending, premultipliedAlpha: true,
  });
}
export function setInk(mat, ink) {
  mat.blending = ink ? THREE.NormalBlending : THREE.AdditiveBlending;
  if (mat.uniforms.uInk) mat.uniforms.uInk.value = ink ? 1 : 0;
}

export function lineMesh(s, mat) {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute([0, -1, 0, 0, 1, 0, 1, -1, 0, 1, 1, 0], 3));
  g.setIndex([0, 2, 1, 1, 2, 3]);
  const n = Math.max(1, s.n);
  const attr = (arr, k) => new THREE.InstancedBufferAttribute(new Float32Array(arr.length ? arr : n * k), k);
  g.setAttribute("iA", attr(s.a, 3)); g.setAttribute("iB", attr(s.b, 3)); g.setAttribute("iD", attr(s.d, 4)); g.setAttribute("iE", attr(s.e, 4)); g.setAttribute("iC", attr(s.c, 2));
  g.instanceCount = s.n;
  const m = new THREE.Mesh(g, mat);
  m.frustumCulled = false;
  return m;
}

/* ---------- solids: flat or softly lit, with a rim; premultiplied like the lines ---------- */
export function solidMaterial(o = {}) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uCol: { value: col(o.color) }, uA: { value: o.alpha ?? 1 }, uRim: { value: col(o.rim ?? "#ffffff") }, uRimA: { value: o.rimA ?? 0 },
      uFlat: { value: o.flat ?? 0 }, uGlow: { value: o.glow ?? 0 }, ...(o.uniforms || {}),
    },
    vertexShader: /* glsl */`
      varying vec3 vN; varying vec3 vV; varying float vF;
      ${o.head || ""}
      void main(){ vec3 p = position; vec3 nn = normal; vF = 1.; ${o.displace || ""}
        vec4 mv = modelViewMatrix * vec4(p, 1.); vN = normalize(normalMatrix * nn); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }`,
    fragmentShader: /* glsl */`
      uniform vec3 uCol, uRim; uniform float uA, uRimA, uFlat, uGlow;
      varying vec3 vN; varying vec3 vV; varying float vF;
      void main(){
        vec3 n = normalize(vN); if (!gl_FrontFacing) n = -n;
        float f = pow(1. - abs(dot(n, normalize(vV))), 2.2);
        float l = .58 + .42 * max(dot(n, normalize(vec3(.35, .8, .55))), 0.);
        vec3 c = mix(uCol * l, uCol, uFlat) * (1. + uGlow);
        float a = uA;
        c = mix(c, uRim, clamp(f * uRimA, 0., 1.)); a = clamp(a + f * uRimA * (1. - a), 0., 1.) * vF;
        if (a < .003) discard;
        gl_FragColor = vec4(c, a);
        #include <colorspace_fragment>
        gl_FragColor.rgb *= gl_FragColor.a;
      }`,
    transparent: true, depthWrite: o.depthWrite ?? (o.alpha ?? 1) > 0.95, side: o.side ?? THREE.FrontSide, premultipliedAlpha: true,
    blending: o.additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
  });
}
