import type { WebContents } from "electron";

import { COLLECTOR_THEMES } from "./collectorThemes";
import { NEW_TAB_URL } from "./tabTypes";

/** Browser UI theme (glass, the default | manga | claw | dada | the collector themes). The chrome owns it; the new-tab page just follows. */
const VALID = new Set<string>(["manga", "claw", "dada", ...COLLECTOR_THEMES]);
let theme = "glass"; // the default: the flagship theme

export function setUiThemeName(name: unknown): string {
  if (typeof name === "string" && VALID.has(name)) theme = name;
  return theme;
}

export function getUiThemeName(): string {
  return theme;
}

export async function syncUiTheme(contents: WebContents): Promise<void> {
  if (contents.isDestroyed() || !/^data:text\/html/u.test(contents.getURL()) && !contents.getURL().startsWith(NEW_TAB_URL)) return;
  try {
    // In-memory sessions (incognito) have no storage path: tell the page to wear its dark-room palette.
    const incognito = contents.session.storagePath === null;
    await contents.executeJavaScript(
      `document.documentElement.dataset.incognito=${incognito};typeof window.__abTheme === "function" && window.__abTheme(${JSON.stringify(theme)})`,
    );
  } catch {
    /* page navigated or closed mid-call */
  }
}
