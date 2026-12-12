/**
 * The error page for the nine collector themes: one bespoke layout each, all present in the document and shown by
 * html[data-theme=X], so the page re-skins live when the chrome switches theme (same hook as the New Tab page).
 * No scripts beyond a one-line sky hook; art is inline SVG / CSS, so the page works as a data: URL.
 */
export interface ErrParts { url: string; reason: string }

const info = ({ url, reason }: ErrParts, label = "Can't reach this page"): string =>
  `<p class="m">${label}</p><p><code>${url}</code></p><p class="r">${reason}</p><p class="h">Press ⌘R to try again.</p>`;

const SVG_FIG = '<g fill="currentColor"><circle cx="0" cy="-9" r="2.4"/><path d="M-3 -6h6l1 8h-2l-1 6h-2l-1-6h-2z"/></g>';

export const errorSectionsX = (e: ErrParts): string => `
<main class="e e-oryzo"><div class="heat"><i></i><i></i><i></i><b>0°</b></div><div class="card"><h1>Cold spot.</h1>${info(e)}</div></main>
<main class="e e-abduction"><svg class="valley" viewBox="0 0 800 300" preserveAspectRatio="xMidYMax slice"><path d="M0 300V210l90-40 80 30 120-70 110 60 90-50 130 70 90-30 90 40v80z" fill="#262424"/><path d="M0 300V250l140-30 120 20 160-40 150 30 140-20 90 20v70z" fill="#1f1d1d"/></svg><div class="beam"></div><svg class="crowd" viewBox="0 0 800 60">${[60, 130, 210, 300, 380, 470, 540, 640, 720].map((x) => `<g transform="translate(${x} 50)">${SVG_FIG}</g>`).join("")}<g class="rise" transform="translate(400 50)">${SVG_FIG}</g></svg><div class="ufo"></div><div class="card"><h1>Nobody home.</h1>${info(e)}</div></main>
<main class="e e-aday"><div class="sun"></div><div class="road"></div><svg class="rider" viewBox="0 0 80 50" width="120"><g fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="16" cy="36" r="10"/><circle cx="62" cy="36" r="10"/><path d="M16 36l12-18h22l12 18M28 18l10 18M24 14h8M50 18l-4-6h-8"/></g></svg><div class="card"><h1>Closed for the day.</h1>${info(e)}</div></main>
<main class="e e-atelier"><svg class="plan" viewBox="0 0 600 360" fill="none" stroke="currentColor"><path class="d" d="M60 60h480v240H60zM60 160h200M340 60v110M340 230v70M60 230h110"/><path class="d" d="M260 160a40 40 0 0 1 0 0" stroke-dasharray="4 4"/><path d="M340 170a60 60 0 0 1 60-60M340 170h60" stroke-dasharray="3 5"/><path d="M60 330h480M60 324v12M540 324v12M30 60v240M24 60h12M24 300h12" stroke-width=".6"/></svg><div class="title"><h1>Sheet not found.</h1>${info(e, "Plan A—A · cannot reach")}<table><tr><td>SCALE</td><td>1:1</td><td>REV</td><td>00</td></tr></table></div></main>
<main class="e e-geode"><svg class="gem" viewBox="0 0 300 260"><defs><linearGradient id="g1" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ff9ac1"/><stop offset="1" stop-color="#7b5cf0"/></linearGradient><linearGradient id="g2" x1="1" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffd0e2"/><stop offset="1" stop-color="#f26a3d"/></linearGradient></defs><path d="M150 10l70 70-30 150H110L80 80z" fill="url(#g1)" opacity=".92"/><path d="M80 80L30 150l50 80h30z" fill="url(#g2)" opacity=".85"/><path d="M220 80l50 70-50 80h-30z" fill="url(#g2)" opacity=".8"/><path d="M150 10l-20 90 30 130" stroke="#fff" stroke-width="3" fill="none" stroke-dasharray="14 6"/></svg><div class="card"><h1>Cracked.</h1>${info(e)}</div></main>
<main class="e e-lenticular"><h1 class="flip"><span>404</span><span>RETRY</span></h1><div class="card">${info(e)}</div></main>
<main class="e e-spec"><div class="frame"><u></u><u></u><u></u><u></u><s>W 0 × H 0</s><span class="rl l"></span><span class="rl t"></span></div><div class="card"><h1>Frame not found</h1>${info(e)}<dl><dt>status</dt><dd>unreachable</dd><dt>selection</dt><dd>none</dd></dl></div></main>
<main class="e e-glyph"><pre class="art" aria-hidden="true">${glyphSea()}</pre><div class="card"><h1>SIGNAL LOST</h1>${info(e)}<p class="caret">&gt; _</p></div></main>
<main class="e e-atlas"><svg class="motor" viewBox="0 0 520 220" fill="none" stroke="currentColor" stroke-width="1"><rect x="150" y="70" width="170" height="80"/><path d="M150 90h-40v40h40M320 100h60v20h-60M110 110H60M380 110h60" /><circle cx="235" cy="110" r="26"/><path class="gone" d="M440 70v80M470 70v80M440 70h30M440 150h30" stroke-dasharray="4 4"/><path d="M235 70V30M235 30h120M355 30l8 8" stroke="var(--red)"/><text x="262" y="24" fill="var(--red)" stroke="none" font-size="9">PART 07 · NOT FOUND</text></svg><div class="title"><h1>Part missing.</h1>${info(e)}</div></main>
<main class="e e-glass"><div class="card"><h1>Nothing here.</h1>${info(e)}</div></main>
`;

/** A static ASCII sunset sea (the Glyph film in one frame), baked at build time so the page needs no script. */
function glyphSea(): string {
  const W = 72, H = 14, ramp = " .:-+oO#@", rows: string[] = [];
  for (let y = 0; y < H; y++) {
    let r = "";
    for (let x = 0; x < W; x++) {
      const hz = 8, d = Math.hypot((x - 36) / 2.4, y - hz);
      const v = y < hz ? Math.max(0, 1 - d / 7) * 0.9 + (y / hz) * 0.18 : 0.14 + Math.max(0, 1 - Math.abs(x - 36) / (3 + (y - hz) * 4)) * 0.7 * (0.5 + 0.5 * Math.sin(y * 2.3 + x * 0.7));
      r += ramp[Math.max(0, Math.min(8, Math.round(v * 8)))];
    }
    rows.push(r);
  }
  return rows.join("\n");
}

export const ERROR_CSS_X = `
html[data-fam=x]{background:var(--ground);color:var(--ink)}
.e{display:none;min-height:100vh;box-sizing:border-box;padding:48px;position:relative;overflow:hidden;font:500 15px/1.6 var(--f-body)}
.e h1{margin:0 0 14px;color:var(--ink);font-family:var(--f-display)}
.e code{font:500 12px var(--f-mono);background:var(--field);border:1px solid var(--line);border-radius:6px;padding:2px 7px;word-break:break-all;color:var(--ink)}
.e p{margin:6px 0}.e .m{font:600 11px var(--f-mono);letter-spacing:.14em;text-transform:uppercase;color:var(--char-2)}.e .r{color:var(--char)}.e .h{color:var(--char-2);font-size:13px}
.e .card{position:relative;z-index:2;max-width:520px}
html[data-theme=oryzo] .e-oryzo,html[data-theme=abduction] .e-abduction,html[data-theme=aday] .e-aday,html[data-theme=atelier] .e-atelier,html[data-theme=geode] .e-geode,html[data-theme=lenticular] .e-lenticular,html[data-theme=spec] .e-spec,html[data-theme=glyph] .e-glyph,html[data-theme=atlas] .e-atlas,html[data-theme=glass] .e-glass{display:grid}

/* oryzo: a thermal imprint with nothing in the middle */
.e-oryzo{place-content:center;justify-items:center;text-align:center;background:radial-gradient(circle at 50% 42%,#0a1018 0,#100904 38%)}
.e-oryzo .heat{position:relative;width:300px;height:300px;margin-bottom:12px}
.e-oryzo .heat i{position:absolute;inset:0;border-radius:50%;border:2px solid #dc5000;opacity:.7;animation:oz 3.6s ease-out infinite}
.e-oryzo .heat i:nth-child(2){animation-delay:1.2s}.e-oryzo .heat i:nth-child(3){animation-delay:2.4s}
.e-oryzo .heat b{position:absolute;inset:0;display:grid;place-content:center;font:600 56px var(--f-display);color:#6aa3ff;text-shadow:0 0 30px #2a5fd0}
.e-oryzo h1{font-size:54px;text-transform:uppercase;letter-spacing:-.02em}
@keyframes oz{from{transform:scale(.2);opacity:.9;border-color:#ffb36b}to{transform:scale(1.35);opacity:0}}

/* abduction: the beam over a greyscale valley, one figure going up */
.e-abduction{align-content:end;background:linear-gradient(#2a2828,#1b1a1a 60%)}
.e-abduction .valley{position:absolute;left:0;right:0;bottom:0;width:100%;height:56%}
.e-abduction .beam{position:absolute;left:50%;top:70px;width:300px;height:62%;translate:-50% 0;background:linear-gradient(rgba(223,237,223,.5),rgba(223,237,223,0));clip-path:polygon(44% 0,56% 0,100% 100%,0 100%)}
.e-abduction .ufo{position:absolute;left:50%;top:48px;width:120px;height:26px;translate:-50% 0;background:radial-gradient(ellipse,#dfeddf,#8e978e);border-radius:50%}
.e-abduction .crowd{position:absolute;left:0;bottom:8%;width:100%;height:60px;color:#c9c9c9;z-index:1}
.e-abduction .rise{animation:up 4s ease-in-out infinite alternate}@keyframes up{to{transform:translate(400px,-230px)}}
.e-abduction h1{font-size:60px;font-weight:300;letter-spacing:.02em;text-transform:uppercase}

/* aday: a quiet road, the sky set by the hour */
.e-aday{align-content:start;background:linear-gradient(#cfe3df,#f7f6f1 70%);color:#24231f}
html[data-sky=dusk] .e-aday{background:linear-gradient(#5a3a3c,#2a1f24 80%);color:#fff2dc}
html[data-sky=night] .e-aday{background:linear-gradient(#0e1030,#14173a 80%);color:#fff8e7}
.e-aday h1,.e-aday code,.e-aday .r,.e-aday .m,.e-aday .h{color:inherit}.e-aday h1{font-weight:400;font-size:58px;line-height:1.02}
.e-aday .sun{position:absolute;right:14%;top:16%;width:110px;height:110px;border-radius:50%;background:radial-gradient(circle,#ffd9a0,#ff9a52);box-shadow:0 0 80px #ff9a52;opacity:.9}
.e-aday .road{position:absolute;left:0;right:0;bottom:16%;height:2px;background:currentColor;opacity:.5}
.e-aday .rider{position:absolute;left:12%;bottom:calc(16% + 1px);color:inherit;animation:glide 9s linear infinite}@keyframes glide{from{translate:-30vw 0}to{translate:90vw 0}}

/* atelier: a drawing sheet with a title block */
.e-atelier{background:#f4f4f2;color:#141414;border:10px solid #f4f4f2;outline:1px solid #141414;outline-offset:-10px;align-content:space-between;gap:20px}
.e-atelier .plan{width:min(720px,92%);justify-self:center;color:#141414}
.e-atelier .plan .d{stroke-dasharray:1400;stroke-dashoffset:1400;animation:draw 3.2s ease forwards}@keyframes draw{to{stroke-dashoffset:0}}
.e-atelier .title{justify-self:end;border:1px solid #141414;padding:18px 22px;min-width:340px;max-width:440px}
.e-atelier h1{font-weight:300;font-size:44px;color:#141414;letter-spacing:-.01em}.e-atelier .m,.e-atelier .r,.e-atelier .h{color:#3d3d3d}
.e-atelier table{width:100%;border-top:1px solid #141414;margin-top:10px;font:500 10px var(--f-body);letter-spacing:.2em}.e-atelier td{padding-top:6px}

/* geode: a fractured crystal behind frosted glass */
.e-geode{place-content:center;justify-items:center;text-align:center;background:radial-gradient(ellipse at 80% 5%,rgba(107,70,224,.25),transparent 60%),radial-gradient(ellipse at 5% 95%,rgba(255,150,185,.5),transparent 60%),#fdf5f8}
.e-geode .gem{width:260px;margin-bottom:-30px;filter:drop-shadow(0 18px 30px rgba(107,70,224,.35));animation:bob 5s ease-in-out infinite}@keyframes bob{50%{transform:translateY(-10px) rotate(2deg)}}
.e-geode .card{background:rgba(255,255,255,.55);backdrop-filter:blur(18px) saturate(1.6);border:1px solid rgba(255,255,255,.9);border-radius:20px;padding:24px 30px;color:#17161a}
.e-geode h1{font-weight:800;font-size:56px;letter-spacing:-.05em;background:linear-gradient(100deg,#f26a3d,#e2559a 55%,#7b5cf0);-webkit-background-clip:text;background-clip:text;color:transparent}

/* lenticular: a printed card that flips between two states */
.e-lenticular{place-content:center;background:#f5f5f5}
.e-lenticular .flip{margin:0 0 24px;font:700 clamp(90px,22vw,300px)/.8 var(--f-display);letter-spacing:-.07em;display:grid}
.e-lenticular .flip span{grid-area:1/1;background:repeating-linear-gradient(90deg,#000 0 5px,#fff 5px 7px);-webkit-background-clip:text;background-clip:text;color:transparent;animation:lens 3.4s steps(1) infinite}
.e-lenticular .flip span:nth-child(2){background:repeating-linear-gradient(90deg,#fff 0 5px,#000 5px 7px);-webkit-background-clip:text;background-clip:text;opacity:0;animation-name:lens2}
@keyframes lens{0%{opacity:1}50%{opacity:0}}@keyframes lens2{0%{opacity:0}50%{opacity:1}}
.e-lenticular .card{padding-top:12px;border-top:2px solid #000}

/* spec: a selection with nothing under it */
.e-spec{place-content:center;gap:28px;grid-auto-flow:column;align-items:center;background:radial-gradient(rgba(36,87,255,.24) 1px,transparent 1.4px) 0 0/16px 16px,#f7f8f8}
.e-spec .frame{position:relative;width:260px;height:180px;border:1px dashed #2457ff;background:rgba(36,87,255,.05)}
.e-spec .frame u{position:absolute;width:8px;height:8px;background:#fff;border:1px solid #2457ff}.e-spec .frame u:nth-child(1){left:-5px;top:-5px}.e-spec .frame u:nth-child(2){right:-5px;top:-5px}.e-spec .frame u:nth-child(3){left:-5px;bottom:-5px}.e-spec .frame u:nth-child(4){right:-5px;bottom:-5px}
.e-spec .frame s{position:absolute;left:50%;bottom:-30px;translate:-50% 0;text-decoration:none;font:600 10px var(--f-mono);background:#2457ff;color:#fff;padding:2px 6px;border-radius:3px}
.e-spec .rl{position:absolute;background:#ff2d55}.e-spec .rl.l{left:-30px;top:0;width:1px;height:100%}.e-spec .rl.t{top:-30px;left:0;height:1px;width:100%}
.e-spec dl{display:grid;grid-template-columns:auto 1fr;gap:4px 14px;font:500 11px var(--f-mono);margin:12px 0 0}.e-spec dt{color:#565b62}.e-spec dd{margin:0}
.e-spec h1{font-weight:600;font-size:36px}

/* glyph: a film in thirty-two characters, then a prompt */
.e-glyph{background:#03040c;color:#f4f2ec;align-content:center;gap:12px}
.e-glyph .art{margin:0;font:600 clamp(11px,1.5vw,19px)/1.15 var(--f-mono);color:#ff571a;text-shadow:0 0 8px rgba(255,87,26,.6);white-space:pre;animation:ab 3s steps(1) infinite}@keyframes ab{50%{opacity:.82}}
.e-glyph h1{font-weight:900;font-size:60px;letter-spacing:-.02em;color:#f4f2ec}.e-glyph .caret{font:500 16px var(--f-mono);color:#3fd8c6;animation:blink 1s steps(1) infinite}@keyframes blink{50%{opacity:0}}

/* atlas: an exploded part list */
.e-atlas{background:repeating-linear-gradient(90deg,rgba(238,232,232,.07) 0 1px,transparent 1px calc(100%/24)),#181818;color:#eee8e8;align-content:space-between;gap:18px}
.e-atlas .motor{width:min(760px,94%);color:#eee8e8}.e-atlas .gone{stroke:#f65893}
.e-atlas .title{border:1px solid #eee8e8;padding:16px 20px;max-width:460px;justify-self:end}.e-atlas h1{font-weight:500;font-size:44px;text-transform:uppercase;letter-spacing:-.04em}
/* glass: a frosted card on a soft aurora (no wallpaper access from a data: page); light or dark with the system */
.e-glass{place-content:center;background:radial-gradient(60% 50% at 20% 15%,#ffb8d4aa,transparent 70%),radial-gradient(55% 50% at 85% 20%,#8fd0ffaa,transparent 70%),radial-gradient(60% 55% at 60% 95%,#c3a6ffaa,transparent 70%),#e7ecf6;color:#0a0d14;--ink:#0a0d14;--char:#1b2230;--char-2:#364055;--field:#ffffff40;--line:#ffffffb0}
.e-glass .card{padding:34px 38px;border-radius:28px;border:1px solid #ffffffb0;background:#ffffff26;-webkit-backdrop-filter:blur(22px) saturate(1.5);backdrop-filter:blur(22px) saturate(1.5);box-shadow:inset 0 1px 0 #fff9,0 24px 60px #1b2a5a22}
.e-glass h1{font:600 44px/1 var(--f-display);letter-spacing:-.03em;margin:0 0 14px}
@media (prefers-color-scheme:dark){.e-glass{background:radial-gradient(60% 50% at 20% 15%,#5b4bd666,transparent 70%),radial-gradient(55% 50% at 85% 20%,#1d8fa866,transparent 70%),radial-gradient(60% 55% at 60% 95%,#b04a8a66,transparent 70%),#10131c;color:#f4f7ff;--ink:#f4f7ff;--char:#e2e7f2;--char-2:#bcc5d8;--field:#ffffff1a;--line:#ffffff3d}.e-glass .card{border-color:#ffffff38;background:#ffffff12;box-shadow:inset 0 1px 0 #ffffff30,0 24px 60px #0008}}
@media (max-width:760px){.e{padding:28px}.e-spec{grid-auto-flow:row}.e h1{font-size:40px!important}}
`;
