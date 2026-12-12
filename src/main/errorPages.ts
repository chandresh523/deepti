import * as fs from "node:fs";
import * as path from "node:path";

import { COLLECTOR_THEMES, isCollector, tokensCss } from "./collectorThemes";
import { fontFaceCss } from "./fontAssets";
import { ERROR_CSS_X, errorSectionsX } from "./errorPagesX";

/**
 * The page a tab shows when a navigation fails. Twelve bespoke layouts (Manga, Claw, Dada by hand; the nine collector
 * themes in errorPagesX.ts), all in one document and switched by html[data-theme], so a theme change re-skins it live.
 * The URL and reason are escaped; the page runs only the bundled theme hook.
 */
let dotsSource: string | null = null;
function inlineDots(): string {
  dotsSource ??= fs.readFileSync(path.join(__dirname, "../../ui/dots.js"), "utf8").replace(/<\/script/giu, "<\\/script");
  return `<script data-auto>${dotsSource}</script>`;
}

let fxSource: string | null = null;
function inlineFx(): string {
  fxSource ??= ["fx.js"].map((f) => fs.readFileSync(path.join(__dirname, "../../ui", f), "utf8")).join("\n").replace(/<\/script/giu, "<\\/script");
  return `<script>${fxSource}</script>`;
}

/** Same hook as the new-tab page: the chrome calls window.__abTheme(name) when the UI theme changes. */
const THEME_HOOK = `<script>(() => {
  let fx = null, fxCanvas = null, dotsCanvas = null;
  window.__abTheme = (name) => {
    const X = ${JSON.stringify(COLLECTOR_THEMES)};
    if (!["manga", "claw", "dada"].includes(name) && !X.includes(name)) return;
    document.documentElement.dataset.theme = name;
    if (X.includes(name)) document.documentElement.dataset.fam = "x"; else delete document.documentElement.dataset.fam;
    dotsCanvas = dotsCanvas || document.getElementById("ab-dots");
    if (X.includes(name)) {
      if (window.__abDots) { window.__abDots.stop(); window.__abDots = null; }
      if (fx) fx.setTheme(null);
      if (dotsCanvas) dotsCanvas.style.opacity = "0";
      if (fxCanvas) fxCanvas.style.opacity = "0";
      return;
    }
    if (name === "manga") {
      if (fx) fx.setTheme(null);
      if (fxCanvas) fxCanvas.style.opacity = "0";
      if (!window.__abDots && dotsCanvas) window.__abDots = window.AbDots.start({ canvas: dotsCanvas });
      if (dotsCanvas) dotsCanvas.style.opacity = "1";
    } else {
      if (window.__abDots) { window.__abDots.stop(); window.__abDots = null; }
      if (dotsCanvas) dotsCanvas.style.opacity = "0";
      if (!fx) { fxCanvas = window.AbFx.mount(); fx = window.AbFx.start({ canvas: fxCanvas }); }
      fx.setTheme(name);
      fxCanvas.style.opacity = "1";
    }
  };
  window.__abTheme(document.documentElement.dataset.theme || "glass");
})()</script>`;


const ERROR_CSS = `
html{background:#f1e8d0;transition:background-color .4s}
body{margin:0;background:transparent;color:#0d0d0d;font:600 15px/1.6 "AB Zen Kaku Gothic New","Hiragino Sans",-apple-system,sans-serif}
.e-manga,.e-claw,.e-dada{display:none;min-height:100vh;box-sizing:border-box;place-content:center;justify-items:start;gap:10px;padding:48px}
html[data-theme=manga] .e-manga,html[data-theme=claw] .e-claw,html[data-theme=dada] .e-dada{display:grid}
code{font:700 12px "AB JetBrains Mono",ui-monospace,Menlo,monospace;word-break:break-all}p{margin:0;max-width:520px}
.e-manga h1{margin:0;font:900 italic 64px/1 "AB Zen Kaku Gothic New","Arial Black",sans-serif;letter-spacing:-.04em;color:#f1e8d0;-webkit-text-stroke:4px #0d0d0d;paint-order:stroke fill;text-shadow:5px 5px 0 #d7261e}
.e-manga code{background:#0d0d0d;color:#f1e8d0;padding:3px 8px}.e-manga .b{border:3px solid #0d0d0d;background:#faf5e6;padding:10px 14px;box-shadow:4px 4px 0 #0d0d0d}
.e-manga::before{content:"";position:fixed;inset:0;z-index:-1;background:repeating-conic-gradient(from 0deg at 50% 46%,rgba(13,13,13,.07) 0 1.2deg,transparent 1.2deg 6deg);pointer-events:none}
#ab-dots,#ab-fx{transition:opacity .38s}
html[data-theme=claw]{background:#c7c7c7}
.e-claw{font:500 15px/1.6 "AB Inter Tight","Helvetica Neue",Helvetica,Arial,sans-serif;color:#161616}
.e-claw h1{margin:0;font:500 clamp(70px,11vw,150px)/.86 "AB Inter Tight","Helvetica Neue",Helvetica,Arial,sans-serif;letter-spacing:-.07em;color:#161616}
.e-claw code{background:transparent;color:#efefef;border:1px solid #efefef;font-family:"AB DM Mono",ui-monospace,monospace;font-weight:500;padding:2px 6px}
.e-claw .b{border:0;background:#161616;color:#efefef;padding:14px 18px;font-family:"AB DM Mono",ui-monospace,monospace;font-size:13px}
.e-claw .tick{display:block;font:500 11px "AB DM Mono",ui-monospace,monospace;letter-spacing:.14em;color:#d8304e;margin-bottom:6px}
html[data-theme=dada]{background:#8458f2}
.e-dada{font:500 16px/1.5 "AB Inter","Helvetica Neue",Helvetica,Arial,sans-serif;color:#000}
.e-dada h1{margin:0;font:400 clamp(80px,13vw,170px)/.88 "AB Instrument Serif","Times New Roman",Times,serif;letter-spacing:-.05em;color:#e0e027}
.e-dada code{background:#000;color:#fff;padding:2px 6px}.e-dada .b{border:1px solid #000;background:#fb4947;padding:14px 18px}
`;

export function errorPage(url: string, reason: string, theme = "manga"): string {
  const esc = (s: string) => s.replace(/[&<>"']/gu, (c) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!
  ));
  const safeTheme = ["claw", "dada"].includes(theme) || isCollector(theme) ? theme : "manga";
  const fam = isCollector(safeTheme) ? ' data-fam="x"' : "";
  const u = esc(url), r = esc(reason);
  const body = `<p>Can't reach this page</p><p><code>${u}</code></p><p>${r}</p><p>Press ⌘R to try again.</p>`;
  const fonts = fontFaceCss(["Zen Kaku Gothic New", "JetBrains Mono", "Inter Tight", "DM Mono", "Inter", "Instrument Serif", "Jost", "Hanken Grotesk", "Bodoni Moda", "Cormorant Garamond", "Poppins", "Figtree", "Funnel Display", "Funnel Sans", "Geist Mono", "Instrument Sans", "IBM Plex Mono"]);
  const html = `<!doctype html><html data-theme="${safeTheme}"${fam}><meta charset="utf-8"><title>Can't reach this page</title>
<style>${fonts}${ERROR_CSS}${tokensCss()}${ERROR_CSS_X}</style>
<main class="e-manga"><h1>NOPE!</h1><div class="b">${body}</div></main>
<main class="e-claw"><span class="tick">// ${r.length > 40 ? r.slice(0, 40) : r}</span><h1>No<br>signal</h1><div class="b">${body}</div></main>
<main class="e-dada"><h1>Nope.</h1><div class="b">${body}</div></main>
${errorSectionsX({ url: u, reason: r })}${inlineDots()}${inlineFx()}${THEME_HOOK}<script>{const h=new Date().getHours();document.documentElement.dataset.sky=h<7||h>=20?"night":h<17?"day":"dusk"}</script>`;
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
}
