// Deepti site, v3: the world behind the scroll journey.
// A web page exploded into its five DOM layers: lines of light at night, lines of ink in the app's themes.
// Scroll flies the camera through the verify loop on all three axes. The page answers the pointer with a lens,
// clicks send ripples down the stack, and the verdicts arrive as 3D type built from the theme's own font.
import * as THREE from "three";
import { EffectComposer } from "./vendor/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "./vendor/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "./vendor/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "./vendor/jsm/postprocessing/OutputPass.js";
import { FontLoader } from "./vendor/jsm/loaders/FontLoader.js";
import { D, root, clamp, lerp, ease, ramp, still, col, emit, onFrame, look, COMMON, Segs, lineMaterial, setInk, lineMesh, solidMaterial } from "./gl.js";

const Q = new URLSearchParams(location.search);
const $ = (s) => document.querySelector(s);

function boot() {
  const canvas = $("#world");
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: !root.classList.contains("safari"), alpha: false, powerPreference: "high-performance" });
  } catch (e) {
    root.classList.add("no-webgl"); emit("nowebgl"); return;
  }
  root.classList.add("webgl");
  emit("progress", 0.3);
  let alive = true;
  canvas.addEventListener("webglcontextlost", (e) => { e.preventDefault(); alive = false; root.classList.add("no-webgl"); root.classList.remove("webgl"); });

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(38, innerWidth / innerHeight, 0.1, 260);
  const SH = { uRes: { value: new THREE.Vector2(1, 1) }, uPR: { value: 1 }, uTime: { value: 0 }, uClear: { value: new THREE.Vector4() }, uClearK: { value: 0 }, uInkFill: { value: 0 } };

  /* ======================= the page ======================= */
  const W = 16, H = 10, GAP = 1.15;
  const X = (x) => x - W / 2, Y = (y) => H / 2 - y;
  let rng = 7;
  const rand = () => (rng = (rng * 16807) % 2147483647) / 2147483647;
  const LS = [0, 1, 2, 3, 4].map(() => new Segs());
  const FL = [0, 1, 2, 3, 4].map(() => ({ p: [], d: [], e: [] }));

  // iD = (layer, flag, seed, ref); iE = (dashes, ref centre x, ref centre y, lifts with the edited component)
  // flags: 0 plain, 1 breaks (the TypeError, the failed request), 2 shifts (layout shift), 3 the edited component, 5 requests
  function seg3(ax, ay, az, bx, by, bz, l, f = 0, o = {}) {
    const S = LS[Math.floor(l)], sd = rand();
    S.D(l, f, sd, o.ref ?? -1).E(o.dash || 0, o.cx || 0, o.cy || 0, o.lift ? 1 : 0);
    const n = o.dash || o.ref != null ? 1 : Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay, bz - az) / 0.38));
    for (let i = 0; i < n; i++) {
      const t0 = i / n, t1 = (i + 1) / n;
      S.C(i === 0 ? 1 : 0, i === n - 1 ? 1 : 0).seg(lerp(ax, bx, t0), lerp(ay, by, t0), lerp(az, bz, t0), lerp(ax, bx, t1), lerp(ay, by, t1), lerp(az, bz, t1));
    }
    S.C(1, 1);
  }
  const seg = (x1, y1, x2, y2, l, f = 0, o = {}) => seg3(X(x1), Y(y1), 0, X(x2), Y(y2), 0, l, f, o);
  function area(x, y, w, h, l, f, idx, lift = 0) {
    const F = FL[Math.floor(l)], sd = rand();
    const nx = Math.max(1, Math.ceil(w / 0.5)), ny = Math.max(1, Math.ceil(h / 0.5));
    for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) {
      const x0 = X(x + (w * i) / nx), x1 = X(x + (w * (i + 1)) / nx), y0 = Y(y + (h * j) / ny), y1 = Y(y + (h * (j + 1)) / ny);
      F.p.push(x0, y0, 0, x1, y0, 0, x1, y1, 0, x0, y0, 0, x1, y1, 0, x0, y1, 0);
      for (let k = 0; k < 6; k++) { F.d.push(l, f, sd, -1); F.e.push(idx, 0, 0, lift); }
    }
  }
  function rect(x, y, w, h, l, f = 0, o = {}) {
    seg(x, y, x + w, y, l, f, o); seg(x + w, y, x + w, y + h, l, f, o); seg(x + w, y + h, x, y + h, l, f, o); seg(x, y + h, x, y, l, f, o);
    if (o.fill != null) area(x, y, w, h, l, f, o.fill, o.lift ? 1 : 0);
  }
  const text = (x, y, w, n, l, f = 0, gap = 0.32, o = {}) => { for (let i = 0; i < n; i++) seg(x, y + i * gap, x + w * (0.55 + rand() * 0.45), y + i * gap, l, f, o); };

  // what the agent can act on: refs, drawn as small octahedra that spin
  const REFS = [
    [7.4, 4.78, '@e4 button "Buy now"'], [13.0, 5.5, '@e7 button "Checkout"'], [9.0, 0.8, '@e1 link "Shop"'], [10.6, 0.8, '@e2 link "Journal"'],
    [12.2, 0.8, '@e3 link "About"'], [13.8, 0.8, '@e5 button "Cart (3)"'], [2.4, 7.5, '@e8 link "Linen shirt"'], [6.1, 7.5, '@e9 link "Canvas tote"'],
    [9.9, 7.5, '@e10 link "Wool beanie"'], [13.6, 7.5, '@e11 link "Field jacket"'],
  ];
  // the page as the browser sees it, most specific first (for the pointer readout)
  const REGIONS = [[10.7, 5.25, 4.6, 0.5, "button.checkout"]];
  [0, 1, 2].forEach((r) => REGIONS.push([10.7, 2.0 + r * 1.05, 4.6, 0.85, `li.cart-row:nth-child(${r + 1})`]));
  REGIONS.push([10.4, 1.6, 5.2, 4.3, "aside.cart"], [6.6, 4.5, 1.6, 0.55, "button.buy"], [0.8, 2.0, 5.2, 3.5, "img.hero"], [6.4, 2.0, 3.3, 1.2, "h1"], [0.4, 1.6, 9.6, 4.3, "section.hero"]);
  [0, 1, 2, 3].forEach((c) => REGIONS.push([0.7 + c * 3.75, 6.6, 3.4, 2.8, `li.card:nth-child(${c + 1})`]));
  REGIONS.push([0.4, 6.3, 15.2, 3.4, "ul.products"], [0.7, 0.55, 1.6, 0.5, "a.logo"]);
  [0, 1, 2, 3].forEach((i) => REGIONS.push([8.2 + i * 1.6, 0.6, 1.3, 0.4, `nav a:nth-child(${i + 1})`]));
  REGIONS.push([0.4, 0.3, 15.2, 1.0, "header"], [0, 0, W, H, "body"]);

  rect(0, 0, W, H, 0, 0, { fill: 0 });                               // body
  for (let gx = 1; gx < W; gx++) seg(gx, 0, gx, 0.12, 0);              // ruler ticks
  for (let gy = 1; gy < H; gy++) seg(0, gy, 0.12, gy, 0);
  for (let l = 1; l < 5; l++) area(0, 0, W, H, l, 0, 8);              // the layer panes
  rect(0.4, 0.3, 15.2, 1.0, 1, 0, { fill: 1 });                       // header
  rect(0.4, 1.6, 9.6, 4.3, 1, 0, { fill: 2 });                        // hero
  rect(10.4, 1.6, 5.2, 4.3, 1, 3, { fill: 3, lift: 1 });              // cart: the edited component
  rect(0.4, 6.3, 15.2, 3.4, 1, 2, { fill: 4 });                       // products: they shift
  rect(0.7, 0.55, 1.6, 0.5, 2);                                       // logo
  for (let i = 0; i < 4; i++) rect(8.2 + i * 1.6, 0.6, 1.3, 0.4, 2);  // nav
  rect(0.8, 2.0, 5.2, 3.5, 2, 0, { fill: 5 });                        // hero image
  for (let i = 1; i < 6; i++) seg(0.8, 2.0 + i * 0.58, 6.0, 2.0 + i * 0.58, 3);
  seg(0.8, 2.0, 6.0, 5.5, 3); seg(6.0, 2.0, 0.8, 5.5, 3);
  rect(6.4, 2.0, 3.3, 1.2, 2); text(6.6, 2.35, 2.9, 3, 3);
  rect(6.4, 3.5, 3.3, 0.6, 2); rect(6.6, 4.5, 1.6, 0.55, 2, 0, { fill: 7 });
  for (let r = 0; r < 3; r++) {                                       // cart rows
    const y = 2.0 + r * 1.05, L = { lift: 1 };
    rect(10.7, y, 4.6, 0.85, 2, 3, { fill: 9, lift: 1 });
    rect(10.85, y + 0.12, 0.6, 0.6, 3, 0, { fill: 5, lift: 1 });
    text(11.65, y + 0.25, 2.2, 2, 3, 0, 0.3, L);
    rect(14.1, y + 0.22, 1.0, 0.4, 3, r === 1 ? 1 : 0, L);            // the price: TypeError reading 'price'
  }
  rect(10.7, 5.25, 4.6, 0.5, 2, 3, { fill: 7, lift: 1 });             // checkout
  for (let c = 0; c < 4; c++) {                                       // product cards
    const x = 0.7 + c * 3.75;
    rect(x, 6.6, 3.4, 2.8, 2, 2, { fill: 6 });
    rect(x + 0.2, 6.8, 3.0, 1.5, 3, 2, { fill: 5 });
    text(x + 0.2, 8.6, 2.8, 2, 3, 2, 0.3);
  }
  REFS.forEach(([x, y], i) => {
    const c = [X(x), Y(y), 0], r = 0.21, o = { ref: i, cx: c[0], cy: c[1], lift: i === 1 };
    const eq = [[r, 0, 0], [0, 0, r], [-r, 0, 0], [0, 0, -r]], poles = [[0, r * 1.25, 0], [0, -r * 1.25, 0]];
    eq.forEach((a, k) => {
      const b = eq[(k + 1) % 4];
      seg3(c[0] + a[0], c[1] + a[1], a[2], c[0] + b[0], c[1] + b[1], b[2], 4, 0, o);
      for (const p of poles) seg3(c[0] + a[0], c[1] + a[1], a[2], c[0] + p[0], c[1] + p[1], p[2], 4, 0, o);
    });
  });
  // requests leave the page during the reload; one of them fails
  [[16.6, 1.4], [17.4, 3.2], [17.0, 5.2], [16.4, 8.5]].forEach(([x, y], i) => seg(15.6, y, x + 1.6, y + (i - 1.5) * 0.4, 1.5, i === 2 ? 1 : 5, { dash: 6 }));

  const PU = {
    uExplode: { value: 1 }, uGap: { value: GAP }, uBuild: { value: 1 }, uFlip: { value: 0 }, uLift: { value: 0 }, uShift: { value: 0 },
    uJitter: { value: 0 }, uSettle: { value: 0 }, uIntro: { value: 0 }, uReq: { value: 0 }, uPtrR: { value: 2.3 }, uPtr: { value: new THREE.Vector3() },
    uRip: { value: [0, 1, 2, 3].map(() => new THREE.Vector4(0, 0, -99, 0)) }, uHoverId: { value: -1 }, uHoverAmt: { value: 0 },
    uLine: { value: col() }, uLineA: { value: 0.34 }, uLamp: { value: col() }, uFlare: { value: col() }, uPass: { value: col() }, uEdit: { value: col() },
    uScan: { value: 0 }, uScanOn: { value: 1 }, uError: { value: 0 }, uFixed: { value: 0 }, uEditOn: { value: 0 }, uInkK: { value: 0 }, uOut: { value: 0 },
  };
  const PAGE_HEAD = /* glsl */`
uniform float uExplode, uGap, uBuild, uFlip, uLift, uShift, uJitter, uSettle, uIntro, uReq, uPtrR, uHoverId, uHoverAmt;
uniform vec3 uPtr;
uniform vec4 uRip[4];
float gLens = 0., gRip = 0., gVis = 1., gHov = 0.;
vec3 pageDisplace(vec3 p, vec4 d, vec4 x){
  float L = d.x, f = d.y, sd = d.z, Li = floor(L + .001);
  bool req = L > 1.2 && L < 1.8;
  if (d.w > -.5) {                                   // a ref: spins, and swells under the pointer
    gHov = (1. - step(.5, abs(d.w - uHoverId))) * uHoverAmt;
    vec3 c = vec3(x.y, x.z, 0.);
    p = c + rotY(p - c, uTime * 1.1 + d.w * .7) * (1. + gHov * 1.1);
  }
  float st = Li / 5.;
  gVis = req ? uReq : smoothstep(st, st + .25, uBuild);
  float z = L * uGap * uExplode;
  z *= 1. - .6 * uSettle * (.5 + .5 * sin(uTime * 4.6 - L * 1.1));     // settle: the stack breathes like an accordion
  if (x.w > .5) z += uLift * (.9 + Li * .22);                          // the edited component lifts out toward you
  if (f > 1.5 && f < 2.5) p.y -= uShift * .55;                         // layout shift
  float j = uJitter * (.5 + .5 * sin(sd * 40.));
  p += vec3(sin(uTime * 17. + sd * 91.), cos(uTime * 13. + sd * 57.), sin(uTime * 11. + sd * 33.)) * .07 * j;
  if (!req) {                                        // reload: each layer turns a full circle on its own axis
    float fl = smoothstep(Li * .11, Li * .11 + .5, uFlip);
    p = rotY(p, fl * 6.2831853);
    z += sin(fl * 3.1415927) * (1.2 + Li * .25);
  }
  p.z += z;
  float e = smoothstep(Li * .1, Li * .1 + .6, uIntro);
  if (e < .999) {                                    // the first load: layers arrive from scattered places
    float h = h1(Li + 3.), k = 1. - e;
    vec3 c = vec3(0., 0., z), q = p - c;
    q = rotX(q, k * (1.3 + h)); q = rotZ(q, k * (h - .5) * 2.4); q = rotY(q, k * (h1(Li + 11.) - .5) * 3.);
    p = c + q + vec3((h - .5) * 34., (h1(Li + 7.) - .5) * 20., -16. - Li * 7.) * k * k;
    gVis *= e;
  }
  vec2 dp = p.xy - uPtr.xy;                          // the pointer's lens
  gLens = exp(-dot(dp, dp) / (uPtrR * uPtrR)) * uPtr.z;
  p.xy += dp * gLens * .16;
  p.z += gLens * (.75 + .25 * Li);
  for (int i = 0; i < 4; i++) {                      // ripples from clicks, delayed layer by layer
    vec4 R = uRip[i];
    float age = uTime - R.z - Li * .07;
    if (R.w <= 0. || age < 0. || age > 3.5) continue;
    float r = distance(p.xy, R.xy) - age * 7.5;
    float b = R.w * exp(-age * 1.3) * exp(-r * r * .8);
    p.z += b * (1. + Li * .15);
    gRip += b;
  }
  return p;
}`;
  const PAGE_COLOURS = "uniform vec3 uLine, uLamp, uFlare, uPass, uEdit; uniform float uLineA, uScan, uScanOn, uError, uFixed, uEditOn, uInkK, uOut;";
  const PAGE_SHADE = /* glsl */`
  float L = d.x, f = d.y;
  vec3 c = uLine; float a = uLineA;
  float dz = p.z - uScan, sc = uScanOn * exp(-dz * dz * 2.2);
  c = mix(c, uLamp, sc); a += sc * mix(1.3, .45, uInkK);
  if (f > 2.5 && f < 3.5) { c = mix(c, uEdit, uEditOn); a = mix(a, mix(.5, 1., uInkK), uEditOn * (.85 + .15 * sin(uTime * 4.))); gW = 1. + uEditOn * .3; }
  if (f > .5 && f < 1.5) {
    float k = (L > 1.2 && L < 1.8) ? 1. : uError;
    c = mix(c, mix(uFlare, uPass, uFixed), k);
    a = mix(a, mix(1.25 + .3 * sin(uTime * 7.), 1., uFixed), k);
    gW = 1. + k * (1. - uFixed) * .9;
  }
  if (f > 1.5 && f < 2.5) c = mix(c, mix(uFlare, uPass, uFixed), uError * .5);
  if (f > 4.5) { c = mix(c, uLamp, .85); a = max(a, .9); }
  gDash = x.x;
  if (d.w > -.5) { c = mix(uLamp, uEdit, gHov); a = .6 + .4 * gHov + .2 * sin(uTime * 2.3 + d.w); gW = 1.15 + gHov * 1.2; }
  float lit = clamp(gLens * .85 + gRip * .9, 0., 1.);
  c = mix(c, uLamp, lit); a += lit * mix(.7, .45, uInkK);
  vCol = c; vA = a * gVis * (1. - .72 * uOut);`;

  const pageGroup = new THREE.Group();
  scene.add(pageGroup);
  const pageLineMats = [], fillMats = [];
  const FU = { uFill: { value: Array.from({ length: 10 }, () => new THREE.Vector4()) }, uDots: { value: -1 }, uFillLit: { value: 1 }, uFog: { value: 0 } };
  const fillMaterial = () => new THREE.ShaderMaterial({
    uniforms: { ...SH, ...PU, ...FU },
    vertexShader: /* glsl */`
      uniform vec2 uRes; uniform float uPR, uTime, uFog, uDots, uFillLit;
      uniform vec4 uFill[10];
      attribute vec4 aD; attribute vec4 aE;
      ${PAGE_COLOURS}
      varying vec3 vC; varying float vA, vDot, vLit, vVis;
      ${COMMON}
      ${PAGE_HEAD}
      void main(){
        vec3 p = pageDisplace(position, aD, aE);
        vec4 fc = uFill[int(aE.x + .5)];
        vec3 c = fc.rgb; float a = fc.a; float f = aD.y;
        if (f > 2.5 && f < 3.5) c = mix(c, uEdit, uEditOn * .3);
        if (f > 1.5 && f < 2.5) c = mix(c, mix(uFlare, uPass, uFixed), uError * .25);
        float lit = clamp(gLens + gRip, 0., 1.);
        c = mix(c, uLamp, lit * uFillLit * .6); a += lit * uFillLit * mix(.05, .12, uInkK);
        vLit = lit; vVis = gVis;
        vDot = abs(aE.x - uDots) < .5 ? 1. : 0.;
        vec4 mv = modelViewMatrix * vec4(p, 1.);
        gl_Position = projectionMatrix * mv;
        vC = c; vA = a * gVis * exp(-uFog * uFog * mv.z * mv.z) * (1. - .8 * uOut);
      }`,
    fragmentShader: /* glsl */`
      uniform float uPR, uClearK, uInkFill; uniform vec3 uLine; uniform vec4 uClear;
      varying vec3 vC; varying float vA, vDot, vLit, vVis;
      void main(){
        vec3 c = vC; float a = vA;
        if (vDot > .5) {                                   // screentone: dots that swell under the lens
          float s = 6.5 * uPR;
          vec2 g = vec2(gl_FragCoord.x + gl_FragCoord.y, gl_FragCoord.x - gl_FragCoord.y) * .70710678;
          float rad = s * (.2 + .22 * vLit);
          float dm = 1. - smoothstep(rad - .8, rad + .8, length(mod(g, s) - s * .5));
          // under the copy column the dots fade into the paper, so the words sit on plain ground (the pane itself is untouched)
          vec2 q = gl_FragCoord.xy, e = max(max(uClear.xy - q, q - uClear.zw), vec2(0.));
          float k = uClearK > 0. ? uClearK * (1. - smoothstep(0., 40. * uPR, length(e))) : 0.;
          dm *= 1. - k;
          c = mix(c, uLine, dm); a = max(a, dm * vVis);
        }
        if (uInkFill > .5 && dot(c, vec3(.333)) < .02) {   // Dada's solid black pieces are ink too: they give way under the words, like the lines
          vec2 q = gl_FragCoord.xy, e = max(max(uClear.xy - q, q - uClear.zw), vec2(0.));
          a *= 1. - uClearK * (1. - smoothstep(0., 40. * uPR, length(e)));
        }
        if (a < .002) discard;
        gl_FragColor = vec4(c, clamp(a, 0., 1.));
        #include <colorspace_fragment>
        gl_FragColor.rgb *= gl_FragColor.a;
      }`,
    transparent: true, depthWrite: false, side: THREE.DoubleSide, premultipliedAlpha: true, blending: THREE.AdditiveBlending,
  });
  for (let l = 0; l < 5; l++) {
    const F = FL[l];
    if (F.p.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(F.p, 3));
      g.setAttribute("aD", new THREE.Float32BufferAttribute(F.d, 4));
      g.setAttribute("aE", new THREE.Float32BufferAttribute(F.e, 4));
      const m = fillMaterial(); fillMats.push(m);
      const mesh = new THREE.Mesh(g, m); mesh.frustumCulled = false; mesh.renderOrder = l * 10 + 1;
      pageGroup.add(mesh);
    }
    const lm = lineMaterial(SH, { uniforms: PU, head: PAGE_COLOURS + PAGE_HEAD, displace: "return pageDisplace(p, d, x);", shade: PAGE_SHADE });
    pageLineMats.push(lm);
    const mesh = lineMesh(LS[l], lm); mesh.renderOrder = l * 10 + 2;
    pageGroup.add(mesh);
  }

  // the sheet of light that scans the stack (night and glass)
  const sheetU = { uScan: PU.uScan, uScanOn: PU.uScanOn, uLamp: PU.uLamp, uIntro: PU.uIntro, uInkK: PU.uInkK };
  const sheetMat = new THREE.ShaderMaterial({
    uniforms: sheetU,
    vertexShader: "uniform float uScan; varying vec2 vUv; void main(){ vUv = uv; vec3 p = position; p.z = uScan; gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.); }",
    fragmentShader: /* glsl */`uniform vec3 uLamp; uniform float uScanOn, uIntro, uInkK; varying vec2 vUv;
      void main(){ vec2 c = vUv - .5; float r = length(c * vec2(1., 1.6));
        float a = (exp(-r * r * 9.) * .09 + .012) * uScanOn * uIntro * mix(1., .9, uInkK);
        gl_FragColor = vec4(uLamp, a);
        #include <colorspace_fragment>
        gl_FragColor.rgb *= gl_FragColor.a; }`,
    transparent: true, depthWrite: false, side: THREE.DoubleSide, premultipliedAlpha: true, blending: THREE.AdditiveBlending,
  });
  const sheet = new THREE.Group();
  const sheetPlane = new THREE.Mesh(new THREE.PlaneGeometry(W + 1.2, H + 1.2), sheetMat);
  sheetPlane.renderOrder = 55; sheetPlane.frustumCulled = false; sheet.add(sheetPlane);
  const sheetLineMat = lineMaterial(SH, { uniforms: sheetU, head: "uniform float uScan, uScanOn, uIntro; uniform vec3 uLamp;", displace: "return vec3(p.xy, p.z + uScan);", shade: "vCol = uLamp; vA = .85 * uScanOn * uIntro;" });
  const sheetLines = lineMesh(new Segs().rect(-W / 2 - 0.6, -H / 2 - 0.6, 0, W + 1.2, H + 1.2), sheetLineMat);
  sheetLines.renderOrder = 56; sheet.add(sheetLines);
  pageGroup.add(sheet);

  /* ======================= the mark: Deepti's lamp ======================= */
  const mark = new THREE.Group();
  const torusMat = solidMaterial({ color: "#9aa6c0", rim: "#7fb0ff", rimA: 0.7 });
  const coreMat = solidMaterial({ color: "#7fb0ff", glow: 0.9, flat: 0.6 });
  const torus = new THREE.Mesh(new THREE.TorusGeometry(1.15, 0.16, 20, 80), torusMat);
  const core = new THREE.Mesh(new THREE.SphereGeometry(0.44, 28, 14), coreMat);
  const orbits = new Segs();
  orbits.E(0).circle(0, 0, 0, 1.62, 96, "xy");
  orbits.E(1).circle(0, 0, 0, 1.95, 40, "xz", 0, 2.4);
  orbits.E(2).circle(0, 0, 0, 2.2, 36, "yz", 0.5, 2.3);
  const MU = { uMarkA: { value: 1 }, uLamp: PU.uLamp };
  const orbitMat = lineMaterial(SH, {
    uniforms: MU, width: 1.3, head: "uniform float uMarkA; uniform vec3 uLamp;",
    displace: "if (x.x > .5 && x.x < 1.5) return rotY(p, uTime * 1.4); if (x.x > 1.5) return rotX(p, -uTime * 1.05); return p;",
    shade: "vCol = uLamp; vA = (x.x < .5 ? .55 : .9) * uMarkA;",
  });
  const orbitMesh = lineMesh(orbits, orbitMat);
  torus.renderOrder = core.renderOrder = 60; orbitMesh.renderOrder = 61;
  mark.add(torus, core, orbitMesh);
  pageGroup.add(mark);

  /* ======================= dust in the air ======================= */
  const narrow0 = innerWidth < 860;
  const dustS = new Segs();
  for (let i = 0, n = narrow0 ? 380 : 760; i < n; i++) {
    const x = (rand() - 0.5) * 64, y = (rand() - 0.5) * 40, z = (rand() - 0.5) * 56 - 4;
    dustS.D(rand(), rand(), rand(), 0).seg(x, y, z, x, y, z);
  }
  const DU = {
    uRayO: { value: new THREE.Vector3() }, uRayD: { value: new THREE.Vector3(0, 0, -1) }, uCamV: { value: new THREE.Vector3() }, uPush: { value: 0 },
    uDust: { value: Array.from({ length: 6 }, () => new THREE.Color()) }, uDustN: { value: 1 }, uDustA: { value: 0.6 },
  };
  const dustMat = lineMaterial(SH, {
    uniforms: DU, additive: true,
    head: /* glsl */`uniform vec3 uRayO, uRayD, uCamV; uniform float uPush, uDustN, uDustA; uniform vec3 uDust[6];
      vec3 dustAt(vec3 b, float sd){
        vec3 p = b + vec3(sin(uTime * .05 + sd * 6.28), cos(uTime * .04 + sd * 4.1), sin(uTime * .045 + sd * 9.3)) * 1.6;
        vec3 v = p - uRayO; float tt = max(dot(v, uRayD), 0.); vec3 off = v - uRayD * tt; float r = length(off);
        return p + off / max(r, .001) * uPush * exp(-r * r / 3.2);
      }`,
    displace: "vec3 q = dustAt(p, d.x); if (end > .5) q -= uCamV * (.04 + d.y * .05); return q;",
    shade: "int k = int(min(floor(d.z * uDustN), uDustN - 1.)); vCol = uDust[k]; vA = uDustA * (.35 + .65 * d.y) * (.72 + .28 * sin(uTime * (.8 + d.x * 2.) + d.x * 40.));",
  });
  const dust = lineMesh(dustS, dustMat); dust.renderOrder = -5;
  scene.add(dust);

  /* ======================= the background ======================= */
  const BU = {
    uMode: { value: 0 }, uBg: { value: col() }, uBg2: { value: col() }, uLamp: PU.uLamp, uInkC: PU.uLine, uTime: SH.uTime, uPR: SH.uPR, uRes: SH.uRes,
    uPtr: { value: new THREE.Vector2(0.6, 0.5) }, uGlow: { value: new THREE.Vector2(0.6, 0.5) }, uVel: { value: 0 }, uStation: { value: 0 }, uStationPrev: { value: 0 }, uStMix: { value: 1 },
    uFlash: { value: 0 }, uFlashC: { value: col() }, uP0: { value: col() }, uP1: { value: col() }, uP2: { value: col() }, uP3: { value: col() },
  };
  const bgMat = new THREE.ShaderMaterial({
    uniforms: BU, depthTest: false, depthWrite: false,
    vertexShader: "varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, .9999, 1.); }",
    fragmentShader: /* glsl */`
      uniform vec3 uBg, uBg2, uLamp, uInkC, uFlashC, uP0, uP1, uP2, uP3; uniform float uMode, uTime, uPR, uVel, uStation, uStationPrev, uStMix, uFlash;
      uniform vec2 uRes, uPtr, uGlow;
      varying vec2 vUv;
      float hs(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float box(vec2 p, vec2 c, vec2 b, float px){ vec2 d = abs(p - c) - b; return 1. - smoothstep(-px, px, max(d.x, d.y)); }
      vec3 dadaLayer(float st, vec2 uv, vec2 asp, float aa){
        vec3 c = uBg;
        vec2 a = vec2(.12 + .76 * hs(vec2(st, 1.)), .15 + .7 * hs(vec2(st, 2.)));
        vec2 b = vec2(.12 + .76 * hs(vec2(st, 3.)), .15 + .7 * hs(vec2(st, 4.)));
        vec2 e = vec2(.12 + .76 * hs(vec2(st, 5.)), .15 + .7 * hs(vec2(st, 6.)));
        float rr = .14 + .12 * hs(vec2(st, 7.));
        c = mix(c, uP1, box(uv * asp, b * asp, vec2(.11 + .1 * hs(vec2(st, 8.)), .07 + .08 * hs(vec2(st, 9.))), aa));
        c = mix(c, uP0, 1. - smoothstep(rr - aa, rr + aa, length((uv - a) * asp)));
        vec2 tp = (uv - e) * asp; float tri = max(abs(tp.x) * 1.7 + tp.y, -tp.y - .13);
        c = mix(c, uP2, 1. - smoothstep(.11 - aa, .11 + aa, tri));
        c = mix(c, uP3, 1. - smoothstep(.0015, .0015 + aa, abs(uv.y - fract(.31 + st * .23))));
        return c;
      }
      void main(){
        vec2 uv = vUv, px = gl_FragCoord.xy / uPR, asp = vec2(uRes.x / uRes.y, 1.);
        float aa = 1.5 / uRes.y * uPR;
        vec2 gq = (uv - uGlow) * asp, pq = (uv - uPtr) * asp;
        vec3 c;
        if (uMode < .5) {                                   // night
          c = mix(uBg, uBg2, smoothstep(1.05, -.1, uv.y) * .6);
          float g = exp(-dot(gq, gq) * 3.);
          c += uLamp * g * .05 + uLamp * exp(-dot(pq, pq) * 38.) * .018;
          c *= 1. - .38 * smoothstep(.35, 1., length((uv - .5) * vec2(1.25, 1.)));
          c += uFlashC * uFlash * g * .055;
          c += (hs(px + fract(uTime * 7.) * 91.) - .5) * .01;
        } else if (uMode < 1.5) {                           // glass: soft colour under water, stirred by the pointer
          c = mix(uBg, uBg2, clamp(uv.y * -.6 + .75 + (uv.x - .5) * .2, 0., 1.) * .6);
          float t = uTime * .06;
          vec2 b0 = vec2(.25 + .1 * sin(t * 1.3), .72 + .08 * cos(t)), b1 = vec2(.78 + .08 * cos(t * .9), .3 + .1 * sin(t * 1.1)), b2 = vec2(.55 + .12 * sin(t * .7 + 2.), .55 + .1 * cos(t * 1.4));
          b0 += (uPtr - b0) * .12; b1 += (uPtr - b1) * .1; b2 += (uPtr - b2) * .18;
          vec2 q0 = (uv - b0) * asp, q1 = (uv - b1) * asp, q2 = (uv - b2) * asp;
          c = mix(c, uP0, exp(-dot(q0, q0) * 6.) * .55);
          c = mix(c, uP1, exp(-dot(q1, q1) * 7.) * .5);
          c = mix(c, uP2, exp(-dot(q2, q2) * 9.) * .4);
          c += vec3(1.) * exp(-dot(pq, pq) * 24.) * .1;
          c += sin(length(pq) * 70. - uTime * 3.) * exp(-dot(pq, pq) * 30.) * .012;
          c += uFlashC * uFlash * .06;
        } else if (uMode < 2.5) {                           // manga: paper, screentone, speed lines with scroll speed
          c = uBg * (1. - .035 * hs(floor(px * .5)));
          vec2 g = vec2(px.x + px.y, px.x - px.y) * .70710678;
          float tone = smoothstep(.35, 1.25, uv.x * .55 + (1. - uv.y) * .75);
          float rad = 3.5 * .62 * tone;
          float dm = 1. - smoothstep(rad - .7, rad + .7, length(mod(g, 7.) - 3.5));
          c = mix(c, uInkC, dm * .2);
          float a01 = atan(gq.y, gq.x) / 6.2831853 + .5, cell = floor(a01 * 220.), w = fract(a01 * 220.);
          float on = step(.68, hs(vec2(cell, 3.))), r = length(gq);
          float line = on * (1. - smoothstep(.0, .22 + .25 * hs(vec2(cell, 9.)), abs(w - .5) * 2.)) * smoothstep(.22, .95, r);
          c = mix(c, uInkC, line * clamp(abs(uVel) * .45, 0., .8));
          c = mix(c, uFlashC, uFlash * .1);
        } else if (uMode < 3.5) {                           // claw: grey ground, hatching, an LCD pitch
          c = mix(uBg2, uBg, smoothstep(.0, .55, uv.y));
          c = mix(c, uInkC, step(mod(px.x + px.y, 9.), 1.) * .05);
          c *= 1. - .025 * min(step(mod(px.x, 4.), 1.) + step(mod(px.y, 4.), 1.), 1.);
          c = mix(c, uFlashC, uFlash * .12);
        } else {                                            // dada: cut-out sheets that jump to new places at each station
          c = mix(dadaLayer(uStationPrev, uv, asp, aa), dadaLayer(uStation, uv, asp, aa), smoothstep(0., 1., uStMix));
          c = mix(c, uFlashC, uFlash * .25);
        }
        gl_FragColor = vec4(c, 1.);
        #include <colorspace_fragment>
      }`,
  });
  const bg = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), bgMat);
  bg.frustumCulled = false; bg.renderOrder = -1000;
  scene.add(bg);

  /* ======================= 3D type ======================= */
  const WORD_HEAD = /* glsl */`
uniform float uOn, uScatter, uWob, uWSeed; uniform vec3 uWPtr;
float gWV = 1.; vec3 gN = vec3(0., 0., 1.);
vec3 wordDisplace(vec3 p, vec4 e){
  float i = e.x, n = max(e.w, 1.); vec2 c = e.yz;
  float h = h1(i * 1.37 + uWSeed), h2 = h1(i * 2.11 + uWSeed + 5.), h3 = h1(i * 3.07 + uWSeed + 9.);
  float on = smoothstep(i / n * .45, i / n * .45 + .55, uOn);
  float sc = clamp(max(1. - on, uScatter * (.55 + .45 * h)), 0., 1.);
  vec2 dp = uWPtr.xy - c;
  float fall = uWPtr.z * exp(-dot(dp, dp) / 50.);
  float ry = clamp(dp.x * .09, -.7, .7) * fall + sin(uTime * .6 + i * .9) * .07 * uWob + sc * (h2 - .5) * 6.;
  float rx = clamp(-dp.y * .12, -.5, .5) * fall + sc * (h - .5) * 5.;
  float rz = sc * (h3 - .5) * 3.;
  vec3 q = rotZ(rotX(rotY(p - vec3(c, 0.), ry), rx), rz);
  gN = rotZ(rotX(rotY(vec3(0., 0., 1.), ry), rx), rz);
  vec3 off = vec3((h - .5) * 18. + c.x * .5, (h2 - .5) * 11. + c.y * .5, (h3 - .35) * 16.) * sc * sc;
  gWV = 1. - smoothstep(.45, 1., sc);
  vec3 r = vec3(c, 0.) + q + off;
  r.y += sin(uTime * 1.1 + i * .7) * .07 * uWob;
  return r;
}`;
  const wordsGroup = new THREE.Group();
  scene.add(wordsGroup);
  const WORDS = {
    deepti: { text: "Deepti", width: 16, depth: 0.9, pos: [-5.2, 0.4, -5.5], seed: 1 },
    regression: { text: "REGRESSION", width: 19, depth: 0.8, pos: [-0.2, 0.3, -7], seed: 2 },
    pass: { text: "PASS", width: 16, depth: 0.9, pos: [-1, 0.3, -7], seed: 3 },
  };
  for (const [id, w] of Object.entries(WORDS)) {
    w.id = id; w.on = 0; w.onT = 0; w.scatter = 0; w.alpha = 0;
    w.U = { uOn: { value: 0 }, uScatter: { value: 0 }, uWob: { value: 1 }, uWSeed: { value: w.seed * 7.31 }, uWPtr: { value: new THREE.Vector3() } };
    w.group = new THREE.Group(); w.group.position.set(...w.pos); wordsGroup.add(w.group);
    w.lineMat = lineMaterial(SH, { uniforms: w.U, head: WORD_HEAD, displace: "return wordDisplace(p, x);", shade: "vCol = uCol; vA = uA * gWV;" });
    w.fillMat = solidMaterial({
      color: "#ffffff", alpha: 0, flat: 0.55, side: THREE.DoubleSide, depthWrite: false,
      uniforms: { ...w.U, uTime: SH.uTime }, head: `attribute vec4 aE; uniform float uTime; ${COMMON} ${WORD_HEAD}`,
      displace: "p = wordDisplace(p, aE); nn = gN; vF = gWV;",
    });
  }
  const fonts = {};
  const loadFont = (id) => (fonts[id] ||= fetch(`type/${id}.json`).then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); }).then((j) => new FontLoader().parse(j)));
  function buildWord(w, font) {
    const data = font.data, res = data.resolution, chars = [...w.text];
    let adv = 0; const at = [];
    for (const ch of chars) { at.push(adv); adv += data.glyphs[ch]?.ha ?? res * 0.5; }
    const k = w.width / adv, size = k * res, n = chars.length;
    const letters = chars.map((ch, i) => {
      const shapes = font.generateShapes(ch, size), ox = at[i] * k - w.width / 2, contours = [];
      let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
      for (const sh of shapes) {
        const ex = sh.extractPoints(5);
        for (const c of [ex.shape, ...ex.holes]) {
          const pts = c.map((v) => new THREE.Vector2(v.x + ox, v.y));
          if (pts.length > 2 && pts[0].distanceTo(pts[pts.length - 1]) < 1e-4) pts.pop();
          for (const v of pts) { x0 = Math.min(x0, v.x); x1 = Math.max(x1, v.x); y0 = Math.min(y0, v.y); y1 = Math.max(y1, v.y); }
          if (pts.length > 1) contours.push(pts);
        }
      }
      return { shapes, ox, contours, cx: (x0 + x1) / 2, y0, y1 };
    });
    const ys = letters.filter((l) => l.contours.length);
    const midY = ys.length ? (Math.min(...ys.map((l) => l.y0)) + Math.max(...ys.map((l) => l.y1))) / 2 : 0;
    const S = new Segs(), pos = [], nor = [], ae = [];
    letters.forEach((Lt, i) => {
      if (!Lt.contours.length) return;
      const cy = (Lt.y0 + Lt.y1) / 2 - midY;
      S.E(i, Lt.cx, cy, n);
      for (const pts of Lt.contours) {
        const m = pts.length;
        S.poly(pts.map((v) => new THREE.Vector3(v.x, v.y - midY, 0)), true);
        S.poly(pts.map((v) => new THREE.Vector3(v.x, v.y - midY, -w.depth)), true);
        for (let j = 0; j < m; j++) {
          const a = pts[j], b = pts[(j + 1) % m], pv = pts[(j - 1 + m) % m], d1x = a.x - pv.x, d1y = a.y - pv.y, d2x = b.x - a.x, d2y = b.y - a.y;
          const turn = Math.abs(Math.atan2(d1x * d2y - d1y * d2x, d1x * d2x + d1y * d2y));
          if (turn > 0.55 || j % 9 === 0) S.seg(a.x, a.y - midY, 0, a.x, a.y - midY, -w.depth);
        }
      }
      const g = new THREE.ShapeGeometry(Lt.shapes, 5).toNonIndexed();
      g.translate(Lt.ox, -midY, 0);
      const p = g.attributes.position.array, nn = g.attributes.normal.array;
      for (let j = 0; j < p.length; j += 3) { pos.push(p[j], p[j + 1], p[j + 2]); nor.push(nn[j], nn[j + 1], nn[j + 2]); ae.push(i, Lt.cx, cy, n); }
      g.dispose();
    });
    for (const c of [...w.group.children]) { w.group.remove(c); c.geometry.dispose(); }
    const fg = new THREE.BufferGeometry();
    fg.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    fg.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
    fg.setAttribute("aE", new THREE.Float32BufferAttribute(ae, 4));
    const fill = new THREE.Mesh(fg, w.fillMat); fill.frustumCulled = false; fill.renderOrder = -9;
    const lines = lineMesh(S, w.lineMat); lines.renderOrder = -8;
    w.group.add(fill, lines);
    w.fill = fill;
  }
  let fontFor = "";
  async function buildWords(id) {
    fontFor = id;
    try {
      const font = await loadFont(id);
      if (fontFor !== id) return;
      for (const w of Object.values(WORDS)) buildWord(w, font);
    } catch (e) { console.warn("Deepti: 3D type unavailable", e); }
  }

  /* ======================= post ======================= */
  const coarse = matchMedia("(pointer: coarse)").matches;
  // if the bloom chain can't be built here, or later fails to draw, the scene is drawn plainly
  let composer = null, bloom = null;
  try {
    const rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: coarse || root.classList.contains("safari") || root.classList.contains("firefox") ? 0 : 4 });
    composer = new EffectComposer(renderer, rt);
    composer.addPass(new RenderPass(scene, camera));
    bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.9, 0.45, 0.2);
    composer.addPass(bloom);
    composer.addPass(new OutputPass());
  } catch (e) { composer = bloom = null; console.warn("Deepti: bloom unavailable", e); }

  /* ======================= looks ======================= */
  let L = look(), ink = false;
  const PAL = { night: ["#7fb0ff", "#ff7d66", "#eceef2", "#ffffff"], glass: ["#bcd3ff", "#ffd6e7", "#cdf3e2", "#ffffff"], manga: ["#d7261e", "#0d0d0d", "#faf5e6", "#ffffff"], claw: ["#d8304e", "#161616", "#efefef", "#ffffff"], dada: ["#e0e027", "#fb4947", "#000000", "#ff5aff"] };
  function applyLook() {
    L = look(); ink = !!L.ink;
    for (const m of pageLineMats) { setInk(m, ink); m.uniforms.uW.value = L.width; m.uniforms.uHalo.value = L.halo; m.uniforms.uGlow.value = L.glow; m.uniforms.uFog.value = L.fog; }
    for (const m of fillMats) m.blending = ink ? THREE.NormalBlending : THREE.AdditiveBlending;
    FU.uFog.value = L.fog; FU.uDots.value = L.dots; FU.uFillLit.value = L.fillLit;
    L.fills.forEach(([hex, a], i) => { const c = col(hex); FU.uFill.value[i].set(c.r, c.g, c.b, a); });
    PU.uLine.value.set(L.line); PU.uLineA.value = L.lineA; PU.uLamp.value.set(L.lamp); PU.uFlare.value.set(L.flare); PU.uPass.value.set(L.pass); PU.uEdit.value.set(L.edit); PU.uInkK.value = ink ? 1 : 0;
    setInk(dustMat, ink); dustMat.uniforms.uW.value = L.dustW; dustMat.uniforms.uHalo.value = ink ? 0 : 2.5; dustMat.uniforms.uGlow.value = ink ? 0 : 0.5; dustMat.uniforms.uFog.value = L.fog;
    L.dust.forEach((hex, i) => DU.uDust.value[i].set(hex)); DU.uDustN.value = L.dust.length; DU.uDustA.value = L.dustA;
    BU.uMode.value = L.bgMode; BU.uBg.value.set(L.bg); BU.uBg2.value.set(L.bg2);
    const pal = PAL[D.look] || PAL.night; ["uP0", "uP1", "uP2", "uP3"].forEach((k, i) => BU[k].value.set(pal[i]));
    sheet.visible = !!L.sheet;
    sheetMat.blending = ink ? THREE.NormalBlending : THREE.AdditiveBlending; setInk(sheetLineMat, ink); sheetLineMat.uniforms.uGlow.value = ink ? 0 : 0.5; sheetLineMat.uniforms.uHalo.value = ink ? 0 : 3;
    torusMat.uniforms.uCol.value.set(L.mark); torusMat.uniforms.uRim.value.set(L.lamp); torusMat.uniforms.uRimA.value = ink ? 0 : 0.7; torusMat.uniforms.uFlat.value = ink ? 1 : 0;
    coreMat.uniforms.uCol.value.set(L.core); coreMat.uniforms.uGlow.value = ink ? 0 : 0.45;
    setInk(orbitMat, ink); orbitMat.uniforms.uW.value = ink ? L.width : 1.3; orbitMat.uniforms.uGlow.value = ink ? 0 : 0.6; orbitMat.uniforms.uHalo.value = ink ? 0 : 3;
    for (const w of Object.values(WORDS)) {
      const verdict = w.id !== "deepti", c = w.id === "regression" ? L.fail : w.id === "pass" ? L.pass : L.word;
      setInk(w.lineMat, ink);
      w.lineMat.uniforms.uCol.value.set(c); w.lineMat.uniforms.uW.value = L.width * (verdict ? 1.25 : 1); w.lineMat.uniforms.uGlow.value = L.glow; w.lineMat.uniforms.uHalo.value = L.halo; w.lineMat.uniforms.uFog.value = 0;
      w.baseA = verdict ? L.verdictA : L.wordA;
      w.fillA = verdict ? L.verdictFillA : L.wordFillA;
      w.fillMat.uniforms.uCol.value.set(verdict ? c : L.wordFill || c);
      w.fillMat.blending = ink ? THREE.NormalBlending : THREE.AdditiveBlending;
    }
    buildWords(D.look);
  }

  /* ======================= the journey ======================= */
  // s runs 0..4 with scroll: 0 your page, 1 edit, 2 reload, 3 settle, 4 receipt
  const KEYS = [
    { cam: [13, -7, 17], look: [-1, 0, 2.2], gx: 6.6, explode: 1, scan: 1, roll: 0 },
    { cam: [8.5, 4, 15], look: [3.2, 1.2, 2.4], gx: 3.4, explode: 1.05, scan: 0.35, roll: 0.06 },
    { cam: [0.5, -1, 22], look: [0, 0, 1], gx: 3.2, explode: 0.12, scan: 0.25, roll: 0 },
    { cam: [-9, -12, 13], look: [1.5, 0, 2.4], gx: 4.2, explode: 1.35, scan: 0.3, roll: -0.1 },
    { cam: [10, -6, 21], look: [1.2, -0.4, 2.2], gx: 4.6, explode: 1, scan: 0.15, roll: 0 },
  ];
  // between stations the camera swings off the straight line and banks: a different motion for each leg
  const ARCS = [{ off: [-2, 7, 3], roll: -0.22 }, { off: [4, 5, -2], roll: 0.7 }, { off: [-6, -3, 4], roll: -0.35 }, { off: [3, -4, 9], roll: 0.25 }];
  function pose(s, st) {
    const i = Math.min(3, Math.floor(s)), e = ease(clamp(s - i)), A = KEYS[i], B = KEYS[i + 1], arc = ARCS[i];
    const w = st ? 0 : Math.sin(Math.PI * e);
    const m = (k) => A[k].map((v, j) => lerp(v, B[k][j], e) + (k === "cam" ? arc.off[j] * w : 0));
    return { cam: m("cam"), look: m("look"), gx: lerp(A.gx, B.gx, e), explode: lerp(A.explode, B.explode, e), scan: lerp(A.scan, B.scan, e), roll: st ? 0 : lerp(A.roll, B.roll, e) + arc.roll * w };
  }
  const journey = $("#journey"), hsEl = $("#window"), dlEl = $("#download"), firstOpen = $("#first-open");
  const labels = [...document.querySelectorAll(".lbl[data-at]")].map((el) => ({ el, bad: el.classList.contains("bad"), move: el.dataset.move || "", at: el.dataset.at.split(",").map(Number), show: el.dataset.show.split(",").map(Number), on: false }));
  const panels = [...document.querySelectorAll(".stop .panel")];

  function pagePoint(x, y, l, move, out) {
    const Li = Math.floor(l + 0.001);
    let z = l * GAP * PU.uExplode.value;
    z *= 1 - 0.6 * PU.uSettle.value * (0.5 + 0.5 * Math.sin(t * 4.6 - l * 1.1));
    if (move === "lift") z += PU.uLift.value * (0.9 + Li * 0.22);
    let yy = Y(y); if (move === "shift") yy -= PU.uShift.value * 0.55;
    return out.set(X(x), yy, z);
  }

  /* ======================= state and events ======================= */
  let t = 0, sNow = D.s || 0, fixed = 0, fixedTarget = 0, verdict = "", introT = 0, introOn = false, introClock = 0;
  let pmx = 0, pmy = 0, velK = 0, menuK = 0, menuOpen = false, markSpin = 0, markPulse = 0, push = 0, flash = 0, hoverAmt = 0, hoverId = -1;
  let lensX = 0, lensY = 0, lensS = 0, lastPX = 0, lastPY = 0, ripN = 0, wasVisible = true;
  let markDX = 0; const mW = new THREE.Vector3(), mN = new THREE.Vector3(), heroLines = [...document.querySelectorAll("#hero-h .line")].map((l) => { const r = document.createRange(); r.selectNodeContents(l); return r; }); // ranges: the words, not the block
  const camPrev = new THREE.Vector3(), camV = new THREE.Vector3(), glowT = new THREE.Vector2();
  const startIntro = () => { introOn = true; if (still()) introT = 1; };
  addEventListener("deepti:intro", startIntro);
  if (root.classList.contains("booted")) startIntro();
  addEventListener("deepti:verdict", (e) => {
    verdict = e.detail; fixedTarget = verdict === "PASS" ? 1 : 0;
    if (sNow > 3.2) { flash = 1; BU.uFlashC.value.set(verdict === "PASS" ? L.pass : L.fail); }
  });
  addEventListener("deepti:look", applyLook);
  addEventListener("deepti:still", (e) => { if (e.detail) introT = 1; });
  addEventListener("deepti:menu", (e) => { menuOpen = !!e.detail; });

  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(), inv = new THREE.Matrix4(), lray = new THREE.Ray(), v3 = new THREE.Vector3(), v4 = new THREE.Vector3(), hitV = new THREE.Vector3();
  function pointerHit(zLocal, out) {
    inv.copy(pageGroup.matrixWorld).invert();
    lray.copy(ray.ray).applyMatrix4(inv);
    const dz = lray.direction.z; if (Math.abs(dz) < 1e-4) return null;
    const tt = (zLocal - lray.origin.z) / dz; if (tt < 0) return null;
    return out.copy(lray.direction).multiplyScalar(tt).add(lray.origin);
  }
  function wordPointer(w) {
    const gz = wordsGroup.position.z + w.group.position.z, dz = ray.ray.direction.z;
    if (Math.abs(dz) < 1e-4) { w.U.uWPtr.value.set(0, 0, 0); return; }
    const tt = (gz - ray.ray.origin.z) / dz;
    v4.copy(ray.ray.direction).multiplyScalar(tt).add(ray.ray.origin);
    w.U.uWPtr.value.set(v4.x - wordsGroup.position.x - w.group.position.x, v4.y - wordsGroup.position.y - w.group.position.y, tt > 0 ? lensS * 1.2 : 0);
  }
  addEventListener("deepti:click", (e) => {
    if (e.detail.onUi || still()) return;
    markPulse = 1; push = Math.max(push, 3.2);
    const P = D.pointer;
    ray.setFromCamera(ndc.set((e.detail.x / innerWidth) * 2 - 1, -(e.detail.y / innerHeight) * 2 + 1), camera);
    if (pointerHit(2 * GAP * PU.uExplode.value, hitV) && P) PU.uRip.value[ripN++ % 4].set(hitV.x, hitV.y, t, 1);
  });

  /* ======================= size ======================= */
  function resize() {
    const w = innerWidth, h = innerHeight, pr = Math.min(devicePixelRatio || 1, Q.has("pr") ? +Q.get("pr") : root.classList.contains("safari") ? 1.25 : 1.75);
    renderer.setPixelRatio(pr); renderer.setSize(w, h, false);
    if (composer) { composer.setPixelRatio(pr); composer.setSize(w, h); }
    SH.uRes.value.set(w * pr, h * pr); SH.uPR.value = pr;
    camera.aspect = w / h; camera.updateProjectionMatrix();
  }
  addEventListener("resize", resize);
  resize();
  applyLook();
  emit("progress", 0.6);
  if (Q.has("test")) D.__world = { WORDS, PU, camera, pageGroup, scene, get verdict() { return verdict; } };
  const fontReady = loadFont(D.look).catch(() => null).then((f) => { emit("progress", 0.8); return f; });
  // Firefox and Safari have no parallel shader compile, so compileAsync can sit for seconds: never let it hold the loader
  const parallel = !!renderer.getContext().getExtension("KHR_parallel_shader_compile"); // asked for natively: three.js warns on every call when it is missing
  const compiled = renderer.compileAsync && parallel ? Promise.race([renderer.compileAsync(scene, camera).catch(() => null), new Promise((r) => setTimeout(r, 1500))]) : Promise.resolve();
  Promise.all([fontReady, compiled]).then(() => emit("progress", 1), () => emit("progress", 1));

  /* ======================= every frame ======================= */
  // the frame's measurements: taken in app.js's read phase, before any style is written
  const G = { firstTop: 1, jb: 0, hT: 0, hH: 1, dlT: 0, boxes: [], hero: [] };
  D.onRead?.(() => {
    G.firstTop = firstOpen ? firstOpen.getBoundingClientRect().top : 1;
    G.jb = journey.getBoundingClientRect().bottom;
    const hr = hsEl.getBoundingClientRect(); G.hT = hr.top; G.hH = hr.height;
    G.dlT = dlEl.getBoundingClientRect().top;
    G.hero = heroLines.map((rg) => rg.getBoundingClientRect());
    G.boxes = panels.map((el) => el.getBoundingClientRect()).filter((r) => r.bottom > 0 && r.top < innerHeight);
    for (const Lb of labels) Lb.w = Lb.el.offsetWidth || 160;
  });
  // the copy's column: in the looks that carry station text, the wireframes thin out under the panel so no line runs through a word
  const CLEAR_K = { glass: 0.8, manga: 0.85, claw: 0.85, dada: 0.85 }, CLEAR_PAD = 14, CLEAR_FEATHER = 40;
  // Dada's ground: a new station starts its crossfade only once the last one has finished, so it never restarts from a half blend
  let stHeld = 0, stU = false, stD = false;

  onFrame((now, dt) => {
    if (!alive) return;
    const vh = innerHeight, vw = innerWidth;
    const visible = G.firstTop > 0 && !document.hidden;
    if (!visible) { if (wasVisible) { D.sceneLabel = ""; wasVisible = false; } return; }
    wasVisible = true;
    const st = still(), P = D.pointer || { x: vw / 2, y: vh / 2, inside: false };
    if (!st) t += dt;
    SH.uTime.value = t;
    if (introOn) { introT = st ? 1 : Math.min(1, introT + dt / 2.8); introClock = st ? 99 : introClock + dt; }

    // where we are: the journey (0..4), then the outro over the rest of the page
    const target = D.s ?? 0;
    sNow += (target - sNow) * Math.min(1, dt * (st ? 60 : 4));
    const s = sNow, k = pose(s, st), narrow = vw < 860;
    const u = clamp((vh - G.jb) / vh), ue = ease(u);
    const hP = clamp(-G.hT / Math.max(1, G.hH - vh));
    const dlP = clamp(1 - G.dlT / vh);

    // reactions: fast scrolling spreads the stack and widens the view; menus push the camera back
    velK += ((st ? 0 : Math.min(1, Math.abs(D.vel || 0) / 2.5)) - velK) * Math.min(1, dt * 3);
    menuK += ((menuOpen ? 1 : 0) - menuK) * Math.min(1, dt * (st ? 60 : 3));

    // the story, as uniforms
    PU.uIntro.value = ease(introT);
    PU.uExplode.value = k.explode * (1 + velK * 0.35 + menuK * 0.5);
    PU.uBuild.value = s < 1.45 ? 1 : s < 1.8 ? lerp(1, 0.02, ramp(s, 1.45, 1.75)) : lerp(0.02, 1, ramp(s, 1.8, 2.45));
    PU.uFlip.value = st ? 0 : ramp(s, 1.75, 2.55);
    PU.uLift.value = ramp(s, 0.35, 0.9) * (1 - ramp(s, 1.2, 1.5));
    PU.uEditOn.value = ramp(s, 0.5, 0.95) * (1 - ramp(s, 1.3, 1.6));
    PU.uReq.value = ramp(s, 1.9, 2.3);
    PU.uJitter.value = st ? 0 : ramp(s, 2.3, 2.65) * (1 - ramp(s, 2.9, 3.5));
    PU.uSettle.value = st ? 0 : ramp(s, 2.55, 2.85) * (1 - ramp(s, 3.0, 3.6));
    fixed += (fixedTarget * ramp(s, 3.75, 4) - fixed) * Math.min(1, dt * (st ? 60 : 2.2));
    PU.uFixed.value = fixed;
    PU.uShift.value = ramp(s, 2.5, 2.8) * (1 - fixed);
    PU.uError.value = ramp(s, 3.35, 3.85);
    const depth = 4 * GAP * PU.uExplode.value;
    PU.uScanOn.value = k.scan * (L.sheet ? 1 : 0.35) * (1 - ue);
    PU.uScan.value = st ? depth * 0.6 : depth + 1.2 - ((t * 1.1) % (depth + 3.6));

    // where the page sits, and the outro: it lies down as a floor that slides with the feature track
    const baseX = narrow ? 0 : k.gx, baseY = narrow ? 2.2 : 0;
    pmx += ((P.inside ? P.x / vw - 0.5 : 0) - pmx) * Math.min(1, dt * 2.5);
    pmy += ((P.inside ? P.y / vh - 0.5 : 0) - pmy) * Math.min(1, dt * 2.5);
    pageGroup.position.set(lerp(baseX, 0, ue) - hP * 24 * ue, lerp(baseY, -5.2, ue), -6 * ue);
    PU.uOut.value = ue * (1 + 0.39 * dlP);
    pageGroup.rotation.set(-1.32 * ue + (st ? 0 : pmy * 0.1 * (1 - ue)), st ? 0 : pmx * 0.14 * (1 - ue), 0);
    const oc = [0, 6.5 + dlP * 3, 22], ol = [0, -2.4 + dlP * 7.5, -4];
    const cam = k.cam.map((v, j) => lerp(j === 2 && narrow ? v * 1.45 : v, oc[j], ue));
    const lk = [lerp(k.look[0] + baseX * 0.55, ol[0], ue), lerp(k.look[1] + baseY * 0.6, ol[1], ue), lerp(k.look[2], ol[2], ue)];
    const roll = k.roll * (1 - ue) + (st ? 0 : menuK * 0.08);
    camera.position.set(cam[0] + pmx * 2.2, cam[1] - pmy * 1.6, cam[2] + menuK * 6);
    camera.up.set(Math.sin(roll), Math.cos(roll), 0);
    camera.lookAt(lk[0], lk[1], lk[2]);
    camera.fov = (narrow ? 52 : 38) + velK * 7 + menuK * 5;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    camV.copy(camera.position).sub(camPrev).divideScalar(Math.max(dt, 1e-3)); camPrev.copy(camera.position);
    DU.uCamV.value.lerp(camV.clampLength(0, 60), Math.min(1, dt * 8));

    // the mark: faces you, leans toward the pointer, spins while the page reloads, pulses on a click
    const spinK = ramp(s, 1.6, 1.85) * (1 - ramp(s, 2.45, 2.8));
    markSpin += dt * (st ? 0 : 0.35 + spinK * 9);
    markPulse = Math.max(0, markPulse - dt * 2.2);
    mark.position.set(narrow ? 0 : 2.0, narrow ? 0 : -1.8, depth + 3.2);
    pageGroup.updateMatrixWorld(true);
    const ms = 0.6 * (1 - ramp(s, 2.5, 2.9)) * PU.uIntro.value * (1 - ue) * (1 + 0.35 * Math.sin(markPulse * Math.PI) * markPulse);
    // keep the mark off the headline: wide themes set it wider, so if the lamp would land on a line of words, it slides right
    let need = 0;
    if (!narrow && ms > 0.002 && s < 1.2) {
      mark.getWorldPosition(mW); mN.copy(mW).project(camera);
      if (mN.z < 1) {
        const sx = (mN.x * 0.5 + 0.5) * vw, sy = (-mN.y * 0.5 + 0.5) * vh;
        const pxU = vh / (2 * camera.position.distanceTo(mW) * Math.tan((camera.fov * Math.PI) / 360));
        const r = 1.31 * 0.6 * pxU + 16;
        for (const b of G.hero) {
          if (b.bottom < 0 || b.top > vh || b.width < 2) continue;
          if (sy + r > b.top - 4 && sy - r < b.bottom + 4 && sx - r < b.right + 12) need = Math.max(need, b.right + 12 + r - sx);
        }
        need = Math.min(need, Math.max(0, vw - 40 - r - sx));
      }
    }
    markDX += (need - markDX) * Math.min(1, dt * (st ? 60 : 6));
    if (markDX > 0.5) {
      mark.getWorldPosition(mW); mN.copy(mW).project(camera);
      mN.x += (markDX / vw) * 2; mN.unproject(camera);
      mark.position.copy(pageGroup.worldToLocal(mN));
      pageGroup.updateMatrixWorld(true);
    }
    mark.lookAt(camera.position);
    mark.rotateX(-pmy * 0.7); mark.rotateY(pmx * 0.8); mark.rotateZ(markSpin);
    mark.scale.setScalar(Math.max(ms, 1e-4)); mark.visible = ms > 0.002;
    MU.uMarkA.value = clamp(ms / 0.6);
    pageGroup.updateMatrixWorld(true);

    // the pointer: a lens on the page, a beam through the dust, and the readout of what it's over
    ndc.set((P.x / vw) * 2 - 1, -(P.y / vh) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const speed = Math.hypot(P.x - lastPX, P.y - lastPY) / Math.max(dt, 1e-3); lastPX = P.x; lastPY = P.y;
    const hit = P.inside && !st ? pointerHit(2 * GAP * PU.uExplode.value, hitV) : null;
    const onPage = !!hit && Math.abs(hit.x) < W / 2 + 1.5 && Math.abs(hit.y) < H / 2 + 1.5;
    if (hit) { lensX += (hit.x - lensX) * Math.min(1, dt * 9); lensY += (hit.y - lensY) * Math.min(1, dt * 9); }
    lensS += ((onPage && ue < 0.5 ? 0.55 + Math.min(0.45, speed / 1800) : 0) - lensS) * Math.min(1, dt * 4);
    PU.uPtr.value.set(lensX, lensY, lensS * PU.uIntro.value);
    DU.uRayO.value.copy(ray.ray.origin); DU.uRayD.value.copy(ray.ray.direction);
    push = Math.max(0, push - dt * 3.5);
    DU.uPush.value = st ? 0 : (P.inside ? 0.9 + Math.min(1.4, speed / 900) : 0) + push;
    let region = "off the page";
    if (hit) {
      const px = hit.x + W / 2, py = H / 2 - hit.y;
      const r = REGIONS.find(([x, y, w, h]) => px >= x && px <= x + w && py >= y && py <= y + h);
      if (r && ue < 0.5) region = r[4];
    }
    // refs under the pointer, found on screen so they work from any angle
    let best = -1, bd = 26;
    if (P.inside && !st && ue < 0.3 && PU.uBuild.value > 0.9 && s < 3.7) {
      REFS.forEach(([x, y], i) => {
        pagePoint(x, y, 4, i === 1 ? "lift" : "", v3).applyMatrix4(pageGroup.matrixWorld).project(camera);
        if (v3.z > 1) return;
        const d = Math.hypot((v3.x * 0.5 + 0.5) * vw - P.x, (-v3.y * 0.5 + 0.5) * vh - P.y);
        if (d < bd) { bd = d; best = i; }
      });
    }
    if (best >= 0) hoverId = best;
    hoverAmt += ((best >= 0 ? 1 : 0) - hoverAmt) * Math.min(1, dt * 10);
    PU.uHoverId.value = hoverId; PU.uHoverAmt.value = hoverAmt;
    const label = best >= 0 ? REFS[best][2] : "";
    if (D.sceneLabel !== label) D.sceneLabel = label;

    // 3D type
    const W0 = WORDS.deepti, WR = WORDS.regression, WP = WORDS.pass;
    // the wordmark assembles with the first load, then breaks up into the dust; it comes back over the download
    W0.onT = introOn && introClock > 0.35 ? 1 : 0;
    W0.scatter = Math.min(1, Math.max(ramp(introClock, 3.1, 4.3), ramp(s, 0.05, 0.5)) * (1 - ramp(dlP, 0.25, 0.6)) + ramp(dlP, 0.8, 1));
    W0.alpha = Math.max((1 - ramp(introClock, 3.7, 4.8)) * (1 - ramp(s, 0.3, 0.7)), ue * ramp(dlP, 0.25, 0.6) * (1 - ramp(dlP, 0.82, 1)));
    WR.onT = verdict === "REGRESSION" && s > 3.2 ? 1 : 0;
    WR.scatter = verdict === "PASS" ? 1 : 0;
    WR.alpha = ramp(s, 3.15, 3.45) * (1 - ue);
    WP.onT = verdict === "PASS" && s > 3.3 ? 1 : 0;
    WP.scatter = ramp(u, 0.25, 0.8);
    WP.alpha = ramp(s, 3.3, 3.6) * (1 - ramp(u, 0.3, 0.85));
    wordsGroup.position.set(lerp(baseX, 0, ue), lerp(baseY, 0, ue) + ue * 2, ue * -8);
    W0.group.position.set(lerp(W0.pos[0], 0, ue), lerp(W0.pos[1], 7.2, ue), lerp(W0.pos[2], -10, ue));
    for (const w of Object.values(WORDS)) {
      w.on = st ? w.onT : w.on + Math.sign(w.onT - w.on) * Math.min(Math.abs(w.onT - w.on), dt * 1.1);
      w.sc = st ? w.scatter : (w.sc ?? 0) + (w.scatter - (w.sc ?? 0)) * Math.min(1, dt * 2.2);
      w.U.uOn.value = w.on; w.U.uScatter.value = w.sc; w.U.uWob.value = st ? 0 : 1;
      const a = w.alpha * (w.baseA ?? 0.3);
      w.lineMat.uniforms.uA.value = a;
      w.fillMat.uniforms.uA.value = w.alpha * (w.fillA ?? 0);
      w.group.visible = a > 0.003 && (w.on > 0.001 || w.onT > 0);
      if (w.fill) w.fill.visible = (w.fillA ?? 0) > 0.003;
      if (w.group.visible) wordPointer(w);
    }

    // background
    BU.uPtr.value.set(P.x / vw, 1 - P.y / vh);
    v3.set(0, 0, depth * 0.5).applyMatrix4(pageGroup.matrixWorld).project(camera);
    BU.uGlow.value.lerp(glowT.set(v3.x * 0.5 + 0.5, v3.y * 0.5 + 0.5), Math.min(1, dt * 3));
    BU.uVel.value = st ? 0 : D.vel || 0;
    if (Math.abs(s - stHeld) > 0.6) stHeld = Math.round(s);          // hysteresis: a pause on a boundary keeps its station
    stU = stU ? u > 0.42 : u > 0.58; stD = stD ? dlP > 0.42 : dlP > 0.58;
    const stT = stHeld + (stU ? 5 : 0) + (stD ? 1 : 0);
    if (stT !== BU.uStation.value && (st || BU.uStMix.value >= 0.999)) { BU.uStationPrev.value = BU.uStation.value; BU.uStation.value = stT; BU.uStMix.value = st ? 1 : 0; }
    BU.uStMix.value = Math.min(1, BU.uStMix.value + dt / 1.1);
    flash = Math.max(0, flash - dt * 1.4); BU.uFlash.value = flash;

    // the copy's column, in device pixels with the origin at the bottom left (gl_FragCoord)
    SH.uClearK.value = CLEAR_K[D.look] || 0;
    SH.uInkFill.value = D.look === "dada" ? 1 : 0;
    if (SH.uClearK.value > 0 && G.boxes.length) {
      let pick = G.boxes[0];
      for (const r of G.boxes) if (Math.abs(r.top + r.bottom - vh) < Math.abs(pick.top + pick.bottom - vh)) pick = r;
      const pr = SH.uPR.value, pd = CLEAR_PAD;
      SH.uClear.value.set((pick.left - pd) * pr, (vh - pick.bottom - pd) * pr, (pick.right + pd) * pr, (vh - pick.top + pd) * pr);
    }

    // draw (tests can step the clock without drawing every frame)
    if (D.skipDraw) { /* skip */ }
    else if (composer && L.bloom > 0 && !Q.has("nobloom")) {
      bloom.strength = L.bloom * (1 + markPulse * 0.25);
      try { composer.render(); } catch (e) { composer = null; console.warn("Deepti: bloom failed, drawing plainly", e); renderer.render(scene, camera); }
    } else renderer.render(scene, camera);

    // labels pinned to the page, and the readout
    const broken = PU.uError.value > 0.5 && fixed < 0.5;
    const boxes = G.boxes;
    for (const Lb of labels) {
      const [x, y, l] = Lb.at;
      pagePoint(x, y, l, Lb.move, v3).applyMatrix4(pageGroup.matrixWorld).project(camera);
      const lx = (v3.x * 0.5 + 0.5) * vw, ly = (-v3.y * 0.5 + 0.5) * vh;
      let on = ue < 0.05 && introT > 0.9 && s >= Lb.show[0] - 0.35 && s <= Lb.show[1] + 0.35 && v3.z < 1 && !(Lb.bad && fixed > 0.5);
      if (on) {
        const lw = Lb.w;
        if (boxes.some((r) => lx + 12 < r.right + 14 && lx + 12 + lw > r.left - 14 && ly - 32 < r.bottom + 8 && ly > r.top - 8) || lx + 12 + lw > vw - 8 || ly < 70) on = false;
      }
      Lb.el.style.transform = `translate(${lx.toFixed(1)}px, ${ly.toFixed(1)}px)`;
      if (on !== Lb.on) { Lb.on = on; Lb.el.classList.toggle("on", on); }
    }
  });
}
boot();
