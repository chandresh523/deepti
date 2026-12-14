/*
 * GLASS engine (WebGL2). Classic script: the chrome, the New Tab page and (injected by main, in an isolated world) every web page use it.
 *
 *   water   a height-field simulation. The pointer drags ripples through it; a click drops a splash. It bends the light on the glass.
 *   glass   the window is ONE thick convex lens drawn on a transparent canvas over a transparent window: a bevelled rim with a neutral
 *           highlight, a lit and a shaded lip, Fresnel + specular light that leans toward the pointer, ripple caustics and a
 *           faint scheme-coloured tint. Nothing is sampled from the desktop (no wallpaper): the window is see-through, the glass sits on top.
 *           The New Tab page and web pages are see-through native views sitting over that sheet: their own canvas only adds light and ripples (tint 0, no rim).
 *
 *   const g = AbGlass.start({ canvas, getRects, page });
 *   g.setGeo(origin, display)  g.pointer(x, y|null)  g.splash(x, y)  g.render(now)  g.busy()  g.destroy()
 *
 * Draws only while something moves (g.busy()); the host loop sleeps otherwise. Falls back (supported = false) when WebGL2 or float targets are missing.
 */
(() => {
  const MAXR = 24;
  const VS = `#version 300 es
out vec2 vUv; void main(){ vec2 p=vec2(float((gl_VertexID<<1)&2), float(gl_VertexID&2)); vUv=p; gl_Position=vec4(p*2.-1.,0.,1.); }`;
  const HEAD = `#version 300 es
precision highp float; precision highp int; in vec2 vUv; out vec4 o;`;

  const WATER = `${HEAD}
uniform sampler2D uS; uniform vec2 uTx; uniform vec4 uP; uniform vec2 uAsp;
void main(){
  vec4 c=texture(uS,vUv); float h=c.r, v=c.g;
  float a=texture(uS,vUv+vec2(uTx.x,0.)).r+texture(uS,vUv-vec2(uTx.x,0.)).r+texture(uS,vUv+vec2(0.,uTx.y)).r+texture(uS,vUv-vec2(0.,uTx.y)).r;
  v+=(a*.25-h)*.92; v*=.988; h+=v;
  vec2 d=(vUv-uP.xy)*uAsp; h+=uP.w*exp(-dot(d,d)/(uP.z*uP.z));
  vec2 e=min(vUv,1.-vUv); h*=mix(.85,1.,smoothstep(0.,.03,min(e.x,e.y)));
  o=vec4(h,v,0.,1.);
}`;

  const GLASS = `${HEAD}
uniform sampler2D uW; uniform vec2 uRes; uniform float uDpr, uDark, uSolid, uBevel, uTint, uK, uPtrAmt; uniform vec2 uPtr;
uniform int uN; uniform vec4 uRect[${MAXR}]; uniform float uRad[${MAXR}];
float sdBox(vec2 p, vec4 r, float rad){ vec2 q=abs(p-r.xy)-r.zw+rad; return length(max(q,0.))+min(max(q.x,q.y),0.)-rad; }
float smin(float a,float b,float k){ float h=max(k-abs(a-b),0.)/k; return min(a,b)-h*h*k*.25; }
float sdf(vec2 p){
  float d=1e5;
  for(int i=0;i<${MAXR};i++){ if(i>=uN) break; float di=sdBox(p,uRect[i],uRad[i]); d=(i==0)?di:smin(d,di,uK); }
  return d;
}
float hash(vec2 p){ return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453); }
float band(float x, float c, float w){ float t=(x-c)/w; return exp(-t*t); }
void main(){
  vec2 p=vec2(gl_FragCoord.x/uDpr, uRes.y-gl_FragCoord.y/uDpr);
  vec2 wv=vec2(p.x/uRes.x, 1.-p.y/uRes.y), t=1./vec2(textureSize(uW,0));
  vec2 wg=vec2(texture(uW,wv+vec2(t.x,0.)).r-texture(uW,wv-vec2(t.x,0.)).r, texture(uW,wv+vec2(0.,t.y)).r-texture(uW,wv-vec2(0.,t.y)).r);
  float d0=(uN>0)?sdf(p):1e5;
  vec3 ink=mix(vec3(1.),vec3(.04),uDark);              // tint colour: white glass in light, smoked glass in dark
  float inside=smoothstep(.8,-.8,d0);
  vec3 L3=vec3(0.); float ta=0.;
  if(d0<1.){
    float e=1.;
    vec2 gr=vec2(sdf(p+vec2(e,0.))-d0, sdf(p+vec2(0.,e))-d0); vec2 n=normalize(gr+1e-6);
    float depth=max(-d0,0.), u=clamp(depth/uBevel,0.,1.);
    float sl=min((1.-u)/sqrt(max(1.-(1.-u)*(1.-u),.025)),3.4);   // convex lens slope: steep at the rim, flat in the middle
    vec3 nn=normalize(vec3(-n*sl*.42-wg*3.,1.));
    vec3 L=normalize(vec3(mix(vec2(-.45,-.7),normalize(uPtr-p+1e-3)*.8,uPtrAmt),.62));
    vec3 R=reflect(-L,nn);
    float lit=.3+.7*max(dot(-n,L.xy),0.);
    float spec=pow(max(R.z,0.),24.)*.55;
    float fres=pow(1.-nn.z,2.1);
    vec3 light=vec3(1.)*(spec*.18*(1.-u)+fres*.07*lit); // no bright outline: the edge is only a faint sheen
    // the bulge: the lit side of the lens brightens toward its rim, the far side takes a soft shaded lip
    light+=vec3(1.)*lit*pow(1.-u,3.)*.02;
    float lip=(1.-lit)*pow(1.-u,2.)*.22;
    // ripple caustics on the face of the glass
    float cg=length(wg);
    light+=vec3(1.)*smoothstep(0.,.05,cg)*pow(clamp(dot(normalize(wg+1e-6),normalize(vec2(-.55,.85)))*.5+.5,0.,1.),6.)*.16;
    ta=uTint+lip*.5+(1.-u)*.05;
    L3=light;
  }
  vec3 rgb; float a;
  if(uSolid>.5){ // opaque page view: a scheme-coloured ground with the same sheet on it
    vec3 ground=mix(vec3(.94),vec3(.05),uDark)+vec3(.03)*(1.-wv.y)*(1.-.6*uDark);
    float cg=length(wg);
    ground+=vec3(1.)*smoothstep(0.,.05,cg)*pow(clamp(dot(normalize(wg+1e-6),normalize(vec2(-.55,.85)))*.5+.5,0.,1.),7.)*mix(.1,.07,uDark);
    rgb=mix(ground,ink,ta*inside)+L3*inside; a=1.;
  } else {       // transparent window: premultiplied glass, nothing but tint + light
    rgb=ink*ta+L3; a=ta+dot(L3,vec3(.3333))*.65; a=max(a,max(rgb.r,max(rgb.g,rgb.b)));
    rgb*=inside; a*=inside;
  }
  rgb+=(hash(gl_FragCoord.xy)-.5)/255.*a;
  o=vec4(rgb,a);
}`;

  function compile(gl, type, src) {
    const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) || "shader");
    return s;
  }
  function program(gl, fs) {
    const p = gl.createProgram(); gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, VS)); gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, fs)); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) || "link");
    const u = {}; const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) { const a = gl.getActiveUniform(p, i); u[a.name.replace(/\[0\]$/, "")] = gl.getUniformLocation(p, a.name); }
    return { p, u };
  }
  function target(gl, w, h, { float = false } = {}) {
    const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
    if (float) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const fbo = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    return { tex, fbo, w, h };
  }

  /** Chrome glass tint: the Settings "frost" slider. 50 is the stock look (0.27 light, 0.3 dark); 0 is nearly clear, 100 strongly frosted. */
  function frostTint(dark) {
    const f = Math.min(100, Math.max(0, window.AbPrefs?.glassFrost ?? 50));
    // With the native blur behind the window (the default) the slider drives a sheet laid over it: 0% = the system blur alone,
    // 100% = an almost solid sheet. Without the native blur it is the old range (0% is a raw clear window).
    if (window.AbPrefs?.settings?.appearance.frostedWindow) return (f / 100) * 0.9;
    return Math.min(0.62, (dark ? 0.3 : 0.27) * (f / 50));
  }

  function start({ canvas, getRects, page = false, opaque = false, solid = false, tint = null, forceDark = null }) {
    const gl = canvas.getContext("webgl2", { antialias: false, alpha: true, premultipliedAlpha: true, powerPreference: "default", preserveDrawingBuffer: false });
    const api = { supported: false };
    if (!gl) return api;
    const floats = gl.getExtension("EXT_color_buffer_float") || gl.getExtension("EXT_color_buffer_half_float");
    let progs;
    try { progs = { water: program(gl, WATER), glass: program(gl, GLASS) }; } catch { return api; }
    api.supported = true; api.water = !!floats;
    const media = matchMedia("(prefers-color-scheme: dark)");
    let dark = forceDark ?? media.matches, w = 1, h = 1, dpr = 1, sim = [null, null], rects = [], dirty = true, rectsAt = 0;
    const ptr = { x: -999, y: -999, sx: -999, sy: -999, amt: 0, tgt: 0, lx: null, ly: null, t: 0 };
    let queue = [], energy = 0, last = 0;
    const blank = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, blank); // stands in for the water when float targets are missing
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));

    function resize(W, H, D) {
      w = Math.max(1, W | 0); h = Math.max(1, H | 0); dpr = D || 1;
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); canvas.style.width = `${w}px`; canvas.style.height = `${h}px`;
      for (const s of sim) if (s) { gl.deleteTexture(s.tex); gl.deleteFramebuffer(s.fbo); }
      const sw = Math.max(64, Math.round(w / 4)), sh = Math.max(48, Math.round(h / 4));
      sim = floats ? [target(gl, sw, sh, { float: true }), target(gl, sw, sh, { float: true })] : [null, null];
      for (const s of sim) if (s) { gl.bindFramebuffer(gl.FRAMEBUFFER, s.fbo); gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT); }
      dirty = true;
    }
    const use = (pr) => { gl.useProgram(pr.p); return pr.u; };
    const bind = (unit, tex) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, tex); return unit; };

    function stepWater(inj) {
      if (!sim[0]) return;
      const u = use(progs.water), [a, b] = sim;
      gl.bindFramebuffer(gl.FRAMEBUFFER, b.fbo); gl.viewport(0, 0, b.w, b.h);
      gl.uniform1i(u.uS, bind(0, a.tex)); gl.uniform2f(u.uTx, 1 / a.w, 1 / a.h); gl.uniform2f(u.uAsp, w / h, 1);
      gl.uniform4f(u.uP, inj ? inj.x : 0, inj ? inj.y : 0, inj ? inj.r : 0.05, inj ? inj.s : 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3); sim = [b, a];
    }
    function readRects(now) { rects = (getRects() || []).slice(0, MAXR); dirty = false; rectsAt = now; }
    function render(now) {
      const dt = Math.min(0.05, last ? (now - last) / 1000 : 0.016); last = now;
      const k = 1 - Math.pow(0.0009, dt); // the light trails the cursor like a thick liquid
      if (ptr.sx < -900) { ptr.sx = ptr.x; ptr.sy = ptr.y; }
      ptr.sx += (ptr.x - ptr.sx) * k; ptr.sy += (ptr.y - ptr.sy) * k; ptr.amt += (ptr.tgt - ptr.amt) * (1 - Math.pow(0.002, dt));
      if (dirty || now - rectsAt < 500) readRects(now);
      const n = Math.min(queue.length, 6);
      for (let i = 0; i < n; i++) stepWater(queue[i]);
      queue = queue.slice(n);
      stepWater(null); stepWater(null);
      gl.disable(gl.BLEND);
      const u = use(progs.glass);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform1i(u.uW, bind(0, sim[0] ? sim[0].tex : blank));
      gl.uniform2f(u.uRes, w, h); gl.uniform1f(u.uDpr, dpr); gl.uniform1f(u.uDark, dark ? 1 : 0);
      gl.uniform1f(u.uSolid, opaque || solid ? 1 : 0);
      gl.uniform1f(u.uBevel, page ? 22 : 34); gl.uniform1f(u.uTint, opaque ? 0.55 : tint ?? frostTint(dark)); gl.uniform1f(u.uK, 18);
      gl.uniform2f(u.uPtr, ptr.sx, ptr.sy); gl.uniform1f(u.uPtrAmt, ptr.amt);
      const R = new Float32Array(MAXR * 4), RR = new Float32Array(MAXR);
      rects.forEach((r, i) => { R.set([r.x + r.w / 2, r.y + r.h / 2, r.w / 2, r.h / 2], i * 4); RR[i] = Math.min(r.r ?? 18, r.w / 2, r.h / 2); });
      gl.uniform1i(u.uN, rects.length); gl.uniform4fv(u.uRect, R); gl.uniform1fv(u.uRad, RR);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      energy *= Math.pow(0.12, dt); // ~1 s tail after the last input
    }

    api.resize = resize;
    api.render = render;
    api.dirty = () => { dirty = true; energy = Math.max(energy, 0.2); };
    api.setGeo = () => { energy = Math.max(energy, 0.5); };
    api.setScheme = (isDark) => { if (isDark !== dark) { dark = isDark; energy = 1; } };
    api.pointer = (x, y) => {
      if (x == null) { ptr.tgt = 0; ptr.lx = null; energy = Math.max(energy, 0.5); return; }
      const now = performance.now();
      if (ptr.lx !== null) {
        const dx = x - ptr.lx, dy = y - ptr.ly, dist = Math.hypot(dx, dy), speed = dist / Math.max(1, now - ptr.t) * 1000;
        const steps = Math.min(5, Math.ceil(dist / 14));
        for (let i = 1; i <= steps; i++) {
          const f = i / steps;
          queue.push({ x: (ptr.lx + dx * f) / w, y: 1 - (ptr.ly + dy * f) / h, r: 0.028, s: Math.min(0.06, 0.008 + speed / 25000) });
        }
        if (queue.length > 12) queue = queue.slice(-12);
      }
      ptr.x = x; ptr.y = y; ptr.lx = x; ptr.ly = y; ptr.t = now; ptr.tgt = 1; energy = 1;
    };
    api.splash = (x, y) => { queue.push({ x: x / w, y: 1 - y / h, r: 0.055, s: 0.4 }); energy = 1; };
    api.busy = () => energy > 0.015 || queue.length > 0 || Math.hypot(ptr.x - ptr.sx, ptr.y - ptr.sy) > 0.6 || Math.abs(ptr.tgt - ptr.amt) > 0.01;
    api.destroy = () => { try { gl.getExtension("WEBGL_lose_context")?.loseContext(); } catch { /* already gone */ } };
    const onScheme = () => api.setScheme(forceDark ?? media.matches);
    media.addEventListener("change", onScheme);
    const destroy = api.destroy; api.destroy = () => { media.removeEventListener("change", onScheme); destroy(); };
    return api;
  }

  /** A self-sleeping rAF loop for hosts that have none (web pages). */
  function loop(engine, { fps = 60 } = {}) {
    let raf = 0, lastT = 0;
    const gap = 1000 / fps;
    const tick = (now) => {
      raf = 0;
      if (document.hidden) return;
      if (now - lastT >= gap - 2) { lastT = now; engine.render(now); }
      if (engine.busy()) raf = requestAnimationFrame(tick);
    };
    const wake = () => { if (!raf && !document.hidden) raf = requestAnimationFrame(tick); };
    document.addEventListener("visibilitychange", wake);
    return { wake, stop: () => { if (raf) cancelAnimationFrame(raf); raf = 0; document.removeEventListener("visibilitychange", wake); } };
  }

  window.AbGlass = { start, loop };
})();
