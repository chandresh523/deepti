/*
 * GLASS engine (WebGL2). Classic script: the chrome, the New Tab page and (injected by main, in an isolated world) every web page use it.
 *
 *   water      a height-field simulation. The pointer drags ripples through it; a click drops a splash. It bends the backdrop.
 *   backdrop   your wallpaper, lined up by screen geometry with the real desktop, tone-matched to the system light/dark setting,
 *              rippled by the water and lit by a soft light that follows the cursor.
 *   glass      rounded shapes (the DOM elements you register) rendered as thick convex lenses: strong rim refraction with a
 *              colour fringe, depth-dependent frost, adaptive tint (~10 % on calm wallpaper, more where it is busy so text stays
 *              readable), specular + Fresnel light from the pointer, and liquid merging where shapes come close.
 *
 *   const g = AbGlass.start({ canvas, getRects, page });
 *   g.setWallpaper(bitmap|null)  g.setGeo(origin, display)  g.pointer(x, y|null)  g.splash(x, y)  g.render(now)  g.busy()  g.destroy()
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

  const BACK = `${HEAD}
uniform sampler2D uWall, uW; uniform vec2 uRes, uOrg, uDisp, uDispO; uniform float uWallAsp, uGain, uDark, uDpr, uVeil; uniform vec3 uPtr;
vec2 wuv(vec2 p){
  vec2 s=(uOrg+p-uDispO)/uDisp, q=s-.5; float da=uDisp.x/uDisp.y;
  if(da>uWallAsp) q.y*=uWallAsp/da; else q.x*=da/uWallAsp;
  return vec2(q.x+.5, 1.-(q.y+.5));
}
void main(){
  vec2 p=vec2(gl_FragCoord.x/uDpr, uRes.y-gl_FragCoord.y/uDpr);
  vec2 wv=vec2(p.x/uRes.x, 1.-p.y/uRes.y), t=1./vec2(textureSize(uW,0));
  vec2 g=vec2(texture(uW,wv+vec2(t.x,0.)).r-texture(uW,wv-vec2(t.x,0.)).r, texture(uW,wv+vec2(0.,t.y)).r-texture(uW,wv-vec2(0.,t.y)).r);
  vec3 c=texture(uWall, wuv(p+vec2(g.x,-g.y)*90.)).rgb*uGain;
  float gl=length(g);
  float sp=pow(clamp(dot(normalize(g+1e-6),normalize(vec2(-.55,.85)))*.5+.5,0.,1.),7.)*smoothstep(0.,.05,gl);
  c+=sp*mix(.34,.2,uDark)*vec3(.95,.98,1.);
  vec2 dp=p-uPtr.xy; float li=exp(-dot(dp,dp)/(2.*230.*230.))*uPtr.z;
  c+=c*li*.5+vec3(.85,.93,1.)*li*.07;
  c=mix(c,mix(vec3(.94,.955,.98),vec3(.035,.045,.075),uDark),uVeil); // pages: a scheme-coloured veil so page text always reads
  o=vec4(c,1.);
}`;

  const GLASS = `${HEAD}
uniform sampler2D uScene, uW; uniform vec2 uRes; uniform float uDpr, uDark, uBevel, uThick, uDisp, uMag, uTint, uFrost, uK, uPtrAmt; uniform vec2 uPtr;
uniform int uN; uniform vec4 uRect[${MAXR}]; uniform float uRad[${MAXR}];
float sdBox(vec2 p, vec4 r, float rad){ vec2 q=abs(p-r.xy)-r.zw+rad; return length(max(q,0.))+min(max(q.x,q.y),0.)-rad; }
float smin(float a,float b,float k){ float h=max(k-abs(a-b),0.)/k; return min(a,b)-h*h*k*.25; }
vec2 cen;
float sdf(vec2 p){
  float d=1e5; float best=1e5;
  for(int i=0;i<${MAXR};i++){ if(i>=uN) break; float di=sdBox(p,uRect[i],uRad[i]); if(di<best){best=di;cen=uRect[i].xy;} d=(i==0)?di:smin(d,di,uK); }
  return d;
}
float lum(vec3 c){ return dot(c,vec3(.2126,.7152,.0722)); }
float hash(vec2 p){ return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453); }
vec2 suv(vec2 p){ return vec2(p.x/uRes.x, 1.-p.y/uRes.y); }
void main(){
  vec2 p=vec2(gl_FragCoord.x/uDpr, uRes.y-gl_FragCoord.y/uDpr);
  vec3 base=texture(uScene, vUv).rgb;
  vec3 col=base;
  float d0=(uN>0)?sdf(p):1e5;
  if(d0<30.){
    col*=1.-clamp(exp(-max(d0,0.)/11.),0.,1.)*mix(.13,.3,uDark)*step(0.,d0);
    if(d0<1.){
      vec2 c0=cen; float e=1.;
      vec2 gr=vec2(sdf(p+vec2(e,0.))-d0, sdf(p+vec2(0.,e))-d0); vec2 n=normalize(gr+1e-6);
      float depth=max(-d0,0.), u=clamp(depth/uBevel,0.,1.);
      float sl=min((1.-u)/sqrt(max(1.-(1.-u)*(1.-u),.025)),3.4);
      vec2 wv=vec2(p.x/uRes.x, 1.-p.y/uRes.y), t=1./vec2(textureSize(uW,0));
      vec2 wg=vec2(texture(uW,wv+vec2(t.x,0.)).r-texture(uW,wv-vec2(t.x,0.)).r, texture(uW,wv+vec2(0.,t.y)).r-texture(uW,wv-vec2(0.,t.y)).r);
      vec2 off=n*uThick*sl*(1.-u*.3)+vec2(wg.x,-wg.y)*55.-(p-c0)*uMag*u;
      float fr=uFrost*(1.-.55*u);
      float dsp=uDisp*(.35+.65*(1.-u));
      vec3 s;
      s.r=textureLod(uScene,suv(p+off*(1.+dsp)),fr).r; s.g=textureLod(uScene,suv(p+off),fr).g; s.b=textureLod(uScene,suv(p+off*(1.-dsp)),fr).b;
      vec3 s2=textureLod(uScene,suv(p+off+vec2(1.,1.)*(2.+fr*2.)),fr+.7).rgb; s=mix(s,s2,.35);
      // legibility: the busier the wallpaper behind the pane, the more tint it gets (a calm one stays near uTint)
      float busy=abs(lum(textureLod(uScene,suv(p),0.).rgb)-lum(textureLod(uScene,suv(p),4.5).rgb));
      float ta=clamp(uTint+busy*.55,0.,.42);
      vec3 tint=mix(vec3(1.),vec3(.03,.04,.06),uDark);
      s=mix(s,tint,ta); float l=lum(s); s=mix(vec3(l),s,1.22);
      vec3 nn=normalize(vec3(-n*sl*.38-wg*3.,1.));
      vec3 L=normalize(vec3(mix(vec2(-.45,-.7),normalize(uPtr-p+1e-3)*(.8),uPtrAmt)*vec2(1.,1.),.62));
      vec3 R=reflect(-L,nn);
      float spec=pow(max(R.z,0.),26.)*.5;
      float fres=pow(1.-nn.z,2.1);
      float lit=.35+.65*max(dot(-n,L.xy),0.);
      float inner=1.-smoothstep(0.,1.7,depth);
      s+=vec3(1.,.99,.97)*(spec*(.5+.5*lit)*(1.-.5*u)+fres*.34*lit+inner*lit*.5);
      s-=inner*(1.-lit)*.08;
      col=mix(col,s,smoothstep(.8,-.8,d0));
    }
  }
  col+=(hash(gl_FragCoord.xy)-.5)/255.;
  o=vec4(col,1.);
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
  function target(gl, w, h, { float = false, mip = false } = {}) {
    const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
    if (float) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mip ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const fbo = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    return { tex, fbo, w, h };
  }

  /** A generated aurora, used when the device wallpaper cannot be read (permission refused, or no picture set). */
  function aurora(dark) {
    const c = document.createElement("canvas"); c.width = 1024; c.height = 576; const x = c.getContext("2d");
    x.fillStyle = dark ? "#10131c" : "#dfe6f3"; x.fillRect(0, 0, 1024, 576);
    const blobs = dark ? [[200, 120, 460, "#5b4bd6"], [820, 160, 420, "#1d8fa8"], [520, 520, 520, "#b04a8a"], [90, 500, 380, "#2f5fd0"]] : [[200, 120, 460, "#ff9fc2"], [820, 160, 420, "#8fd0ff"], [520, 520, 520, "#c3a6ff"], [90, 500, 380, "#ffd7a1"]];
    for (const [bx, by, r, col] of blobs) { const g = x.createRadialGradient(bx, by, 0, bx, by, r); g.addColorStop(0, col); g.addColorStop(1, "rgba(0,0,0,0)"); x.globalAlpha = 0.85; x.fillStyle = g; x.fillRect(0, 0, 1024, 576); }
    return c;
  }

  function start({ canvas, getRects, page = false, opaque = false, forceDark = null }) {
    const gl = canvas.getContext("webgl2", { antialias: false, alpha: false, powerPreference: "default", preserveDrawingBuffer: false });
    const api = { supported: false };
    if (!gl) return api;
    const floats = gl.getExtension("EXT_color_buffer_float") || gl.getExtension("EXT_color_buffer_half_float");
    let progs;
    try { progs = { water: program(gl, WATER), back: program(gl, BACK), glass: program(gl, GLASS) }; } catch { return api; }
    api.supported = true; api.water = !!floats;
    const media = matchMedia("(prefers-color-scheme: dark)");
    let dark = forceDark ?? media.matches, w = 1, h = 1, dpr = 1, scene = null, sim = [null, null], wall = null, wallAsp = 1.78, gain = 1, rects = [], dirty = true, rectsAt = 0;
    let origin = { x: 0, y: 0 }, disp = { x: 0, y: 0, w: 1440, h: 900 };
    const ptr = { x: -999, y: -999, sx: -999, sy: -999, amt: 0, tgt: 0, lx: null, ly: null, t: 0 };
    let queue = [], energy = 0, last = 0, wallpaperBitmap = null;

    function buildWall(src) {
      if (wall) gl.deleteTexture(wall);
      let img = src || aurora(dark);
      if (typeof ImageBitmap !== "undefined" && img instanceof ImageBitmap) { // FLIP_Y is ignored for bitmaps: go through a canvas, which honours it
        const c = document.createElement("canvas"); c.width = img.width; c.height = img.height; c.getContext("2d").drawImage(img, 0, 0); img = c;
      }
      wall = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, wall);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, img);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      wallAsp = (img.width || 16) / (img.height || 9);
      // exposure: map the wallpaper's mean brightness towards a comfortable target for the current scheme, so any picture works
      const probe = document.createElement("canvas"); probe.width = 24; probe.height = 14; const px = probe.getContext("2d", { willReadFrequently: true });
      px.drawImage(img, 0, 0, 24, 14); const d = px.getImageData(0, 0, 24, 14).data; let m = 0;
      for (let i = 0; i < d.length; i += 4) m += (0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 255;
      m /= d.length / 4; gain = Math.min(1.6, Math.max(0.55, (dark ? 0.3 : 0.74) / Math.max(0.06, m))); gain = 0.5 + 0.5 * gain;
      dirty = true;
    }
    function resize(W, H, D) {
      w = Math.max(1, W | 0); h = Math.max(1, H | 0); dpr = D || 1;
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); canvas.style.width = `${w}px`; canvas.style.height = `${h}px`;
      if (scene) { gl.deleteTexture(scene.tex); gl.deleteFramebuffer(scene.fbo); }
      scene = target(gl, canvas.width, canvas.height, { mip: true });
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
    function readRects(now) {
      rects = (getRects() || []).slice(0, MAXR); dirty = false; rectsAt = now;
    }
    function render(now) {
      const dt = Math.min(0.05, last ? (now - last) / 1000 : 0.016); last = now;
      // pointer smoothing: the light trails the cursor like a thick liquid
      const k = 1 - Math.pow(0.0009, dt);
      if (ptr.sx < -900) { ptr.sx = ptr.x; ptr.sy = ptr.y; }
      ptr.sx += (ptr.x - ptr.sx) * k; ptr.sy += (ptr.y - ptr.sy) * k; ptr.amt += (ptr.tgt - ptr.amt) * (1 - Math.pow(0.002, dt));
      if (dirty || now - rectsAt < 500) readRects(now);
      // water: every queued injection is one step, plus two free-running steps for speed of wave travel
      const n = Math.min(queue.length, 6);
      for (let i = 0; i < n; i++) stepWater(queue[i]);
      queue = queue.slice(n);
      stepWater(null); stepWater(null);
      gl.disable(gl.BLEND);
      // 1) backdrop -> scene (with mip chain for the blur)
      let u = use(progs.back);
      gl.bindFramebuffer(gl.FRAMEBUFFER, scene.fbo); gl.viewport(0, 0, scene.w, scene.h);
      gl.uniform1i(u.uWall, bind(0, wall)); gl.uniform1i(u.uW, bind(1, sim[0] ? sim[0].tex : wall));
      gl.uniform2f(u.uRes, w, h); gl.uniform2f(u.uOrg, origin.x, origin.y); gl.uniform2f(u.uDisp, disp.w, disp.h); gl.uniform2f(u.uDispO, disp.x, disp.y);
      gl.uniform1f(u.uWallAsp, wallAsp); gl.uniform1f(u.uGain, gain); gl.uniform1f(u.uVeil, page ? 0.5 : 0); gl.uniform1f(u.uDark, dark ? 1 : 0); gl.uniform1f(u.uDpr, dpr);
      gl.uniform3f(u.uPtr, ptr.sx, ptr.sy, ptr.amt);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindTexture(gl.TEXTURE_2D, scene.tex); gl.generateMipmap(gl.TEXTURE_2D);
      // 2) glass -> screen
      u = use(progs.glass);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, canvas.width, canvas.height);
      gl.uniform1i(u.uScene, bind(0, scene.tex)); gl.uniform1i(u.uW, bind(1, sim[0] ? sim[0].tex : wall));
      gl.uniform2f(u.uRes, w, h); gl.uniform1f(u.uDpr, dpr); gl.uniform1f(u.uDark, dark ? 1 : 0);
      const thin = page ? 0.8 : 1;
      gl.uniform1f(u.uBevel, 22 * thin); gl.uniform1f(u.uThick, 30 * thin); gl.uniform1f(u.uDisp, 0.12); gl.uniform1f(u.uMag, 0.03);
      gl.uniform1f(u.uTint, opaque ? 0.55 : 0.1); gl.uniform1f(u.uFrost, opaque ? 4 : 1.15); gl.uniform1f(u.uK, 18);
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
    api.setWallpaper = (img) => { wallpaperBitmap = img; buildWall(img); energy = 1; };
    api.setGeo = (o, d) => { origin = o; disp = d; energy = Math.max(energy, 0.5); };
    api.setScheme = (isDark) => { if (isDark !== dark) { dark = isDark; buildWall(wallpaperBitmap); energy = 1; } };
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
    buildWall(null);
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
