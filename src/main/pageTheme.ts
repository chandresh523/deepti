import { nativeTheme, type WebContents } from "electron";

import { isCollector, pagePalette, pageSkin } from "./collectorThemes";
import { fontFaceCss } from "./fontAssets";
import { pageDotsScript } from "./pageDotsScript";
import { PAGE_THEME_OFF_SCRIPT, pageThemeScript } from "./pageThemeScript";
import { pageFxScript } from "./pageFxScript";
import { getUiThemeName } from "./uiTheme";
import { glassForPage, runInGlassWorld } from "./glassBridge";
import { pageGlassScript } from "./pageGlassScript";

/**
 * "Manga mode" for every web page. Colours are remapped per element by
 * pageThemeScript (media stays untouched); this stylesheet swaps the fonts
 * for the browser's own type: Hiragino Sans / Arial Black display, mono code.
 */
const NOT_SPECIAL = ':not(i):not(code):not(pre):not(kbd):not(samp):not(svg *):not([class*="icon" i]):not([class*="fa-"]):not([class*="material" i]):not([class*="glyph" i])';
const heads = (tags: string[]) => tags.map((h) => `body ${h}${NOT_SPECIAL}, body ${h} *${NOT_SPECIAL}`).join(", ");
const MONO = (family: string) => `code, pre, kbd, samp, code *, pre * { font-family: ${family}, ui-monospace, "SF Mono", Menlo, monospace !important; }`;
const PAGE_THEME_CSS: Record<string, string> = {
  manga: `${fontFaceCss(["Zen Kaku Gothic New", "JetBrains Mono"])}
body, body *${NOT_SPECIAL} {
  font-family: "AB Zen Kaku Gothic New", "Hiragino Sans", "Hiragino Kaku Gothic ProN", "Helvetica Neue", Arial, sans-serif !important;
}
${heads(["h1", "h2", "h3"])} {
  font-family: "AB Zen Kaku Gothic New", "Hiragino Sans", "Arial Black", Impact, sans-serif !important;
  font-weight: 700 !important; letter-spacing: 0.005em !important;
}
${MONO('"AB JetBrains Mono"')}
::selection { background: #d7261e; color: #f1e8d0; }
`,
  // rebellionrecords.com: tight neo-grotesque, mono caps for data, underline-only links
  claw: `${fontFaceCss(["Inter Tight", "DM Mono"])}
body, body *${NOT_SPECIAL} {
  font-family: "AB Inter Tight", "PP Neue Montreal", "Helvetica Neue", Helvetica, Arial, sans-serif !important;
}
${heads(["h1", "h2", "h3"])} {
  font-weight: 500 !important; letter-spacing: -0.04em !important; line-height: 1 !important;
}
a, a * { text-decoration-thickness: 1px !important; text-underline-offset: 3px !important; }
button, input, select, textarea, label, th, figcaption, small { font-family: "AB DM Mono", "MD IO", ui-monospace, "SF Mono", Menlo, monospace !important; letter-spacing: 0 !important; }
${MONO('"AB DM Mono"')}
::selection { background: #161616; color: #efefef; }
`,
  // dada-montreal.ca: serif says, grotesque informs
  dada: `${fontFaceCss(["Inter", "Instrument Serif", "JetBrains Mono"])}
body, body *${NOT_SPECIAL} {
  font-family: "AB Inter", "Helvetica Neue", Helvetica, "Nimbus Sans L", Arial, sans-serif !important;
}
${heads(["h1", "h2", "h3", "h4"])} {
  font-family: "AB Instrument Serif", "Nimbus Roman No9 L", "Times New Roman", Times, "Hoefler Text", Georgia, serif !important;
  font-weight: 400 !important; letter-spacing: -0.03em !important; line-height: 1.02 !important;
}
${MONO('"AB JetBrains Mono"')}
::selection { background: #e0e027; color: #000; }
`,
};
const cssFor = (theme: string, dark = false): string => PAGE_THEME_CSS[theme] ?? pageSkin(theme, undefined, dark) ?? PAGE_THEME_CSS.manga!;

/** Glass follows the device: dark when the system is dark, always in a private window. */
const pageLooksDark = async (c: WebContents): Promise<boolean> => {
  try {
    return (await c.executeJavaScript(`(() => { for (const el of [document.body, document.documentElement]) { const m = el && /^rgba?\\(([^)]+)\\)$/.exec(getComputedStyle(el).backgroundColor); if (!m) continue; const p = m[1].split(/[ ,\\/]+/).filter(Boolean).map(Number); if (p.length > 3 && p[3] === 0) continue; return (0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2]) / 255 < 0.45; } const t = document.body && /^rgba?\\(([^)]+)\\)$/.exec(getComputedStyle(document.body).color); if (t) { const q = t[1].split(/[ ,\\/]+/).filter(Boolean).map(Number); return (0.2126 * q[0] + 0.7152 * q[1] + 0.0722 * q[2]) / 255 > 0.6; } return false; })()`)) === true;
  } catch { return false; }
};
const glassDark = (c: WebContents): boolean => c.session.storagePath === null || nativeTheme.shouldUseDarkColors;
const inGlassWorld = runInGlassWorld;

let enabled = false; // websites render as their authors made them unless the person opts in
interface Applied { key: string; theme: string; pageDark?: boolean }
const applied = new WeakMap<WebContents, Applied>();

const themable = (url: string) => /^https?:/u.test(url);

export function isPageThemeOn(): boolean {
  return enabled;
}

export function setPageThemeEnabled(on: boolean): void {
  enabled = on;
}

/** Call when a new document starts: the old stylesheet is gone with it. */
export function forgetPageTheme(contents: WebContents): void {
  applied.delete(contents);
}

export async function syncPageTheme(contents: WebContents): Promise<void> {
  if (contents.isDestroyed()) return;
  const rec = applied.get(contents);
  const theme = getUiThemeName();
  try {
    // Glass never re-skins websites: a see-through page over a photo is unreadable and crushes artwork. Pages stay as their authors made them.
    if (enabled && theme !== "glass" && themable(contents.getURL())) {
      // Glass follows the system setting, but a page that is already dark (GitHub dark, YouTube…) always gets the dark glass, whatever the system says.
      const pageDark = theme === "glass" && (rec?.pageDark ?? await pageLooksDark(contents));
      const dark = theme === "glass" && (glassDark(contents) || pageDark);
      const tag = theme === "glass" ? `glass:${dark}` : theme; // a system light/dark flip re-skins a Glass page
      if (rec?.theme === tag) return;
      if (rec) {
        // Theme changed under a live page: tear the old skin down, then install the new one.
        applied.delete(contents);
        await contents.removeInsertedCSS(rec.key);
        await contents.executeJavaScript("window.__abTheme && window.__abTheme.dispose()");
        await inGlassWorld(contents, "window.__abGlassPage && window.__abGlassPage.dispose()");
      }
      const key = await contents.insertCSS(cssFor(theme, dark));
      applied.set(contents, { key, theme: tag, pageDark });
      // Collector themes recolour through their own palette and paint a CSS texture; one low-res background canvas (pageFxScript) sits behind each page.
      if (isCollector(theme)) {
        const pal = pagePalette(theme, undefined, dark);
        if (theme === "glass") {
          // Water and the glass sheet live in an isolated world; the recolour makes panels see-through.
          const g = await glassForPage();
          await contents.executeJavaScript(pageThemeScript(theme, pal));
          await inGlassWorld(contents, pageGlassScript({ geo: g.geo, dark }));
        } else {
          if (pal) await contents.executeJavaScript(pageFxScript(theme, pal)); // the animated background, behind the recolour
          await contents.executeJavaScript(pageThemeScript(theme, pal));
        }
      }
      else await contents.executeJavaScript(`${pageDotsScript(theme)};\n${pageThemeScript(theme)}`);
    } else if ((!enabled || theme === "glass") && rec) {
      applied.delete(contents);
      await contents.removeInsertedCSS(rec.key);
      await contents.executeJavaScript(PAGE_THEME_OFF_SCRIPT);
      await inGlassWorld(contents, "window.__abGlassPage && window.__abGlassPage.dispose()");
    }
  } catch {
    /* page navigated or closed mid-call */
  }
}
