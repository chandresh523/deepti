import * as fs from "node:fs";
import * as path from "node:path";

/**
 * The bundled type (SIL OFL 1.1, ui/assets/fonts/licenses). The chrome loads these through ui/tx/fonts.css; web pages cannot
 * read file:// and a data: font is refused by any site with a font-src CSP, so pages get them over the ab-font:// scheme
 * (fontProtocol.ts). This module is pure so the lookup can be unit-tested without Electron.
 */
export const FONT_SCHEME = "ab-font";
export const FONTS_DIR = path.join(__dirname, "../../ui/assets/fonts");

interface Face { file: string; weight: string; style?: string }
/** family (without the "AB " prefix) -> its files. Variable fonts carry a weight range; the static ones one face per file. */
export const FONT_FACES: Record<string, Face[]> = {
  Jost: [{ file: "jost.woff2", weight: "100 900" }],
  "Hanken Grotesk": [{ file: "hanken-grotesk.woff2", weight: "100 900" }],
  "Bodoni Moda": [{ file: "bodoni-moda.woff2", weight: "400 900" }],
  "Inter Tight": [{ file: "inter-tight.woff2", weight: "100 900" }],
  Inter: [{ file: "inter.woff2", weight: "100 900" }],
  "Cormorant Garamond": [{ file: "cormorant-garamond.woff2", weight: "300 700" }],
  Figtree: [{ file: "figtree.woff2", weight: "300 900" }],
  "Funnel Display": [{ file: "funnel-display.woff2", weight: "300 800" }],
  "Funnel Sans": [{ file: "funnel-sans.woff2", weight: "300 800" }],
  "JetBrains Mono": [{ file: "jetbrains-mono.woff2", weight: "100 800" }],
  "Geist Mono": [{ file: "geist-mono.woff2", weight: "100 900" }],
  "Instrument Sans": [{ file: "instrument-sans.woff2", weight: "400 700" }],
  Poppins: [{ file: "poppins-300.woff2", weight: "300" }, { file: "poppins-400.woff2", weight: "400" }, { file: "poppins-500.woff2", weight: "500" }],
  "IBM Plex Mono": [{ file: "ibm-plex-mono-400.woff2", weight: "400" }, { file: "ibm-plex-mono-500.woff2", weight: "500" }],
  "DM Mono": [{ file: "dm-mono-400.woff2", weight: "400" }, { file: "dm-mono-500.woff2", weight: "500" }],
  "DM Serif Display": [{ file: "dm-serif-display-400.woff2", weight: "400" }],
  "Instrument Serif": [{ file: "instrument-serif-400.woff2", weight: "400" }],
  "Zen Kaku Gothic New": [{ file: "zen-kaku-gothic-new-400.woff2", weight: "400" }, { file: "zen-kaku-gothic-new-700.woff2", weight: "700" }],
};

export const fontStack = (family: string, fallback: string): string => `"AB ${family}", ${fallback}`;

/** ab-font://f/<name>.woff2 -> absolute path, or null for anything that is not exactly one bundled font file. */
export function resolveFont(url: string, dir = FONTS_DIR): string | null {
  let u: URL;
  try { u = new URL(url); } catch { return null; }
  if (u.protocol !== `${FONT_SCHEME}:` || u.host !== "f" || u.search || u.hash) return null;
  const name = u.pathname.slice(1);
  if (!/^[a-z0-9][a-z0-9-]*\.woff2$/u.test(name)) return null;
  const full = path.join(dir, name);
  return fs.existsSync(full) ? full : null;
}

/** @font-face rules for the named families, pointing at the ab-font scheme (for insertCSS into web pages). */
export function fontFaceCss(families: string[]): string {
  return families.flatMap((fam) => (FONT_FACES[fam] ?? []).map((f) =>
    `@font-face{font-family:"AB ${fam}";src:url(${FONT_SCHEME}://f/${f.file}) format("woff2");font-weight:${f.weight};font-style:${f.style ?? "normal"};font-display:swap}`)).join("\n");
}
