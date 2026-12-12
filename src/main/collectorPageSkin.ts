import type { CollectorId } from "./collectorThemes";
import { fontFaceCss, fontStack } from "./fontAssets";

/**
 * What a collector theme does to someone else's web page: a recolour palette (applied by pageThemeScript), the theme's bundled type,
 * a quiet background texture, control shapes, scrollbar colour and selection. The dynamic background and pointer physics live in
 * pageFxScript.ts. Nothing here touches images, video or canvas.
 */
const NOT_SPECIAL = ':not(i):not(code):not(pre):not(kbd):not(samp):not(svg *):not([class*="icon" i]):not([class*="fa-"]):not([class*="material" i]):not([class*="glyph" i])';
const SANS = '"Helvetica Neue",Helvetica,Arial,sans-serif';
const SYS_MONO = '"SF Mono",ui-monospace,Menlo,monospace';

/** ink = darkest stop, light = lightest stop of the luminance ramp; dark themes flip a light page onto ink. */
export interface PagePalette { ink: number[]; light: number[]; accent: number[]; text: number[]; ground: string; dark: boolean; glass?: boolean }
const pal = (ink: number[], light: number[], accent: number[], text: number[], dark: boolean): PagePalette => ({ ink, light, accent, text, dark, ground: `rgb(${(dark ? ink : light).join(", ")})` });

interface Skin {
  sel: [string, string]; body: string; head: string; mono: string; fonts: string[]; weight?: number;
  pal: PagePalette; bg: string; size?: string; radius?: string; extra?: string; scroll: string;
}
const SKIN: Record<CollectorId, Skin> = {
  oryzo: { sel: ["#dc5000", "#100904"], fonts: ["Jost", "DM Mono"], body: fontStack("Jost", SANS), head: fontStack("Jost", SANS), mono: fontStack("DM Mono", SYS_MONO), weight: 600,
    pal: pal([16, 9, 4], [255, 237, 215], [220, 80, 0], [255, 140, 70], true), radius: "10px", scroll: "#dc5000 #170d06",
    bg: "radial-gradient(ellipse 80% 55% at 50% 0%, rgba(220,80,0,.17), transparent 70%), radial-gradient(rgba(255,237,215,.055) 1px, transparent 1.3px)", size: "auto, 7px 7px" },
  abduction: { sel: ["#dfeddf", "#141313"], fonts: ["Hanken Grotesk", "IBM Plex Mono"], body: fontStack("Hanken Grotesk", SANS), head: fontStack("Hanken Grotesk", SANS), mono: fontStack("IBM Plex Mono", SYS_MONO), weight: 300,
    pal: pal([27, 26, 26], [239, 239, 239], [223, 237, 223], [223, 237, 223], true), radius: "4px", scroll: "#dfeddf #1b1a1a",
    bg: "radial-gradient(ellipse 45% 85% at 50% 0%, rgba(223,237,223,.11), transparent 72%), linear-gradient(#1b1a1a, #141313)" },
  aday: { sel: ["#b3272a", "#fff8e7"], fonts: ["Bodoni Moda", "Inter Tight", "DM Mono"], body: fontStack("Inter Tight", SANS), head: fontStack("Bodoni Moda", "Didot,Georgia,serif"), mono: fontStack("DM Mono", SYS_MONO), weight: 400,
    pal: pal([36, 35, 31], [247, 246, 241], [179, 39, 42], [179, 39, 42], false), radius: "10px", scroll: "#b3272a #f7f6f1",
    bg: "linear-gradient(#cfe3df, #f7f6f1 62%)", extra: "h1, h2 { letter-spacing: 0.01em !important; }" },
  atelier: { sel: ["#141414", "#f4f4f2"], fonts: ["Cormorant Garamond", "Poppins"], body: fontStack("Poppins", SANS), head: fontStack("Cormorant Garamond", "Didot,Georgia,serif"), mono: fontStack("Poppins", SANS), weight: 300,
    pal: pal([20, 20, 20], [244, 244, 242], [20, 20, 20], [20, 20, 20], false), radius: "0", scroll: "#141414 #f4f4f2",
    bg: "", // the grid is drawn by the animated background (pageFxScript)
    extra: "a { text-decoration-thickness: 1px !important; } th, figcaption, small { letter-spacing: 0.2em !important; text-transform: uppercase; font-size: 0.78em; }" },
  geode: { sel: ["#6b46e0", "#ffffff"], fonts: ["Figtree", "JetBrains Mono"], body: fontStack("Figtree", SANS), head: fontStack("Figtree", SANS), mono: fontStack("JetBrains Mono", SYS_MONO), weight: 800,
    pal: pal([23, 22, 26], [253, 245, 248], [107, 70, 224], [107, 70, 224], false), radius: "12px", scroll: "#6b46e0 #fdf5f8",
    bg: "radial-gradient(ellipse 60% 50% at 88% 4%, rgba(107,70,224,.16), transparent 70%), radial-gradient(ellipse 65% 55% at 4% 92%, rgba(255,150,185,.38), transparent 70%), linear-gradient(#fdf5f8, #f8e8ee)" },
  lenticular: { sel: ["#000000", "#ffffff"], fonts: ["Inter"], body: fontStack("Inter", SANS), head: fontStack("Inter", SANS), mono: fontStack("Inter", SANS), weight: 700,
    pal: pal([0, 0, 0], [255, 255, 255], [0, 0, 0], [0, 0, 0], false), radius: "3px", scroll: "#000 #f5f5f5",
    bg: "", extra: "h1, h2, h3 { letter-spacing: -0.045em !important; }" },
  spec: { sel: ["#2457ff", "#ffffff"], fonts: ["Funnel Display", "Funnel Sans", "JetBrains Mono"], body: fontStack("Funnel Sans", SANS), head: fontStack("Funnel Display", SANS), mono: fontStack("JetBrains Mono", SYS_MONO), weight: 600,
    pal: pal([0, 0, 0], [247, 248, 248], [36, 87, 255], [36, 87, 255], false), radius: "6px", scroll: "#2457ff #edeeef",
    bg: "",
    extra: "th, label, figcaption, small, button { font-family: var(--ab-mono) !important; letter-spacing: 0 !important; } :focus-visible { outline: 1px dashed #ff2d55 !important; }" },
  glyph: { sel: ["#ff571a", "#03040c"], fonts: ["Inter Tight", "Inter", "Geist Mono"], body: fontStack("Inter", SANS), head: fontStack("Inter Tight", SANS), mono: fontStack("Geist Mono", SYS_MONO), weight: 900,
    pal: pal([3, 4, 12], [244, 242, 236], [255, 87, 26], [255, 120, 70], true), radius: "6px", scroll: "#ff571a #0b0d1a",
    bg: "radial-gradient(ellipse 70% 40% at 50% 100%, rgba(255,87,26,.2), transparent 70%), repeating-linear-gradient(0deg, rgba(255,255,255,.028) 0 1px, transparent 1px 3px)",
    extra: "h1, h2 { text-transform: uppercase; } th, label, figcaption, small { font-family: var(--ab-mono) !important; letter-spacing: 0.06em !important; }" },
  atlas: { sel: ["#f65893", "#181818"], fonts: ["Instrument Sans", "Geist Mono"], body: fontStack("Instrument Sans", SANS), head: fontStack("Instrument Sans", SANS), mono: fontStack("Geist Mono", SYS_MONO), weight: 500,
    pal: pal([24, 24, 24], [238, 232, 232], [246, 88, 147], [246, 88, 147], true), radius: "2px", scroll: "#f65893 #181818",
    bg: "",
    extra: "th, label, figcaption, small { font-family: var(--ab-mono) !important; text-transform: uppercase; letter-spacing: 0.08em !important; font-size: 0.8em; }" },
  // Glass: the page sits on the device wallpaper (WebGL, see glassPageScript); the CSS here is type, selection and control shapes only.
  glass: { sel: ["#0a6cff", "#ffffff"], fonts: ["Inter", "Geist Mono"], body: fontStack("Inter", SANS), head: fontStack("Inter", SANS), mono: fontStack("Geist Mono", SYS_MONO), weight: 500,
    pal: { ...pal([10, 13, 20], [244, 247, 252], [10, 108, 255], [10, 108, 255], false), glass: true }, radius: "14px", scroll: "rgba(120,130,150,.5) transparent", bg: "",
    extra: "h1, h2, h3 { letter-spacing: -0.025em !important; } body { background-color: transparent !important; } [data-ab-glass=panel] { border-radius: 20px !important; box-shadow: inset 0 1px 0 rgba(255,255,255,.4), inset 0 0 0 1px rgba(255,255,255,.2) !important; } [data-ab-glass=bar] { box-shadow: inset 0 -1px 0 rgba(255,255,255,.3) !important; }" },
};

/** A Day follows the clock: the page wears the same sky the browser does. */
const ADAY_SKY = (h: number): { pal: PagePalette; bg: string } =>
  h >= 8 && h < 17 ? { pal: SKIN.aday!.pal, bg: SKIN.aday!.bg }
    : h >= 5 && h < 8 || h >= 17 && h < 20 ? { pal: pal([42, 31, 36], [255, 242, 220], [255, 154, 82], [255, 154, 82], true), bg: "linear-gradient(#5a3a3c, #2a1f24 70%)" }
      : { pal: pal([14, 16, 48], [255, 248, 231], [255, 217, 160], [255, 217, 160], true), bg: "linear-gradient(#0e1030, #14173a 70%)" };

/** The colour map the in-page script uses (see pageThemeScript); null for non-collector themes. */
export function pagePalette(name: string, hour = new Date().getHours(), dark = false): PagePalette | null {
  if (name === "aday") return ADAY_SKY(hour).pal;
  if (name === "glass") return dark ? { ...pal([8, 10, 16], [240, 244, 252], [90, 162, 255], [130, 184, 255], true), glass: true } : SKIN.glass.pal; // follows the system setting
  return (SKIN as Record<string, Skin | undefined>)[name]?.pal ?? null;
}

/** A full page skin: palette (script), bundled type, selection, background texture, control shape and scrollbars (this sheet). */
export function pageSkin(name: string, hour = new Date().getHours(), dark = false): string | null {
  const s = (SKIN as Record<string, Skin | undefined>)[name];
  if (!s) return null;
  const sky = name === "aday" ? ADAY_SKY(hour) : null;
  const bg = sky?.bg ?? s.bg;
  const acc = sky?.pal.accent ?? s.pal.accent;
  return `${fontFaceCss(s.fonts)}
html:root { --ab-mono: ${s.mono}; }
body, body *${NOT_SPECIAL} { font-family: ${s.body} !important; }
body h1${NOT_SPECIAL}, body h2${NOT_SPECIAL}, body h3${NOT_SPECIAL} { font-family: ${s.head} !important; ${s.weight ? `font-weight: ${s.weight} !important;` : ""} letter-spacing: -0.02em; }
code, pre, kbd, samp, code *, pre * { font-family: var(--ab-mono) !important; }
html:root { ${bg ? `background-image: ${bg} !important; ${s.size ? `background-size: ${s.size} !important;` : ""} background-attachment: fixed !important;` : ""} scrollbar-color: ${s.scroll}; caret-color: ${s.sel[0]}; }
::selection { background: ${s.sel[0]}; color: ${s.sel[1]}; }
a { text-underline-offset: 3px; }
input:not([type=checkbox]):not([type=radio]), select, textarea { border-radius: ${s.radius ?? "6px"} !important; }
:focus-visible { outline-color: rgb(${acc.join(",")}); }
${s.extra ?? ""}
`;
}
