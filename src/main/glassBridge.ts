import { ipcMain, nativeTheme, screen, type BrowserWindow, type IpcMainInvokeEvent, type WebContents } from "electron";

import { displayIndexFor, glassGeometry, loadWallpaper, type GlassGeo } from "./glassEnv";
import type { TabManager } from "./tabManager";
import { NEW_TAB_URL } from "./tabTypes";
import { getUiThemeName } from "./uiTheme";

/** Web pages run the Glass engine in this isolated world, so the page's own scripts can never read the wallpaper or call into it. */
export const GLASS_WORLD = 1001;

interface Deps { window: () => BrowserWindow | null; tabs: () => TabManager | null }

const isNewTab = (c: WebContents): boolean => !c.isDestroyed() && c.getURL().startsWith(NEW_TAB_URL);

/**
 * Serves the Glass theme: the device wallpaper (aligned by screen geometry so panels look truly see-through) and the system
 * light/dark + Reduce Transparency settings. Answers only the chrome window and the bundled New Tab page; web pages are driven
 * by main through GLASS_WORLD and never get a channel to ask.
 */
let deps: Deps | null = null;

/**
 * Runs code in Glass's isolated world. Never against a tab that is loading: a cross-process navigation swaps its frame and
 * Electron can crash the whole browser process if the call lands mid-swap. Resolves to undefined whenever it declines or fails.
 */
export function runInGlassWorld(c: WebContents, code: string): Promise<unknown> {
  try {
    if (c.isDestroyed() || c.isCrashed() || c.isLoading() || c.mainFrame.isDestroyed()) return Promise.resolve(undefined);
    return c.executeJavaScriptInIsolatedWorld(GLASS_WORLD, [{ code }]).catch(() => undefined);
  } catch {
    return Promise.resolve(undefined);
  }
}

/** For the page skin: the wallpaper (a base64 JPEG, cached) and the current screen geometry. */
export async function glassForPage(): Promise<{ wallpaper: string | null; geo: GlassGeo | null }> {
  const w = deps?.window();
  if (!deps || !w || w.isDestroyed()) return { wallpaper: null, geo: null };
  const wall = await loadWallpaper(displayIndexFor(w));
  return { wallpaper: wall?.jpeg ?? null, geo: glassGeometry(w, deps.tabs()?.glassTargets().slot ?? null) };
}

export function registerGlassBridge({ window, tabs }: Deps): () => void {
  deps = { window, tabs };
  const trusted = (e: IpcMainInvokeEvent): boolean => {
    const w = window();
    if (!w || e.sender.isDestroyed()) return false;
    if (e.sender === w.webContents) return true;
    // A New Tab page (file://…/newtab.html) only. Read the URL from the contents, not the sender frame: a frame mid-navigation is not safe to touch.
    return isNewTab(e.sender) && !e.sender.isLoading();
  };
  const geo = (): GlassGeo | null => {
    const w = window();
    if (!w || w.isDestroyed()) return null;
    return glassGeometry(w, tabs()?.glassTargets().slot ?? null);
  };

  ipcMain.handle("glass:wallpaper", async (e) => {
    const w = window();
    if (!trusted(e) || !w) throw new Error("Untrusted sender");
    return loadWallpaper(displayIndexFor(w));
  });
  ipcMain.handle("glass:geo", (e) => {
    if (!trusted(e)) throw new Error("Untrusted sender");
    return geo();
  });

  let timer: NodeJS.Timeout | null = null;
  const push = (): void => {
    timer = null;
    const g = geo(), w = window(), t = tabs();
    if (!g || !w) return;
    if (w.isDestroyed() || w.webContents.isDestroyed()) return;
    w.webContents.send("glass:geo", g);
    if (getUiThemeName() !== "glass" || !t) return;
    const code = `window.__abGlassPage && window.__abGlassPage.geo(${JSON.stringify(g)})`;
    for (const c of t.glassTargets().contents) {
      try { // a tab can be hibernated or closed between the timer firing and now; Electron throws synchronously on a destroyed one
        if (c.isDestroyed() || c.isCrashed() || c.isLoading() || c.mainFrame.isDestroyed()) continue; // never touch a frame that is being swapped by a navigation: Electron can take the whole browser process down
        if (isNewTab(c)) { if (c.mainFrame.url.startsWith(NEW_TAB_URL)) c.mainFrame.send("glass:geo", g); }
        else void runInGlassWorld(c, code);
      } catch { /* gone */ }
    }
  };
  /** Coalesced: a window drag fires dozens of move events a second; the renderer only needs ~30. */
  const soon = (): void => { timer ??= setTimeout(push, 33); };

  const attach = (w: BrowserWindow): void => {
    for (const ev of ["move", "resize", "enter-full-screen", "leave-full-screen", "maximize", "unmaximize"] as const) w.on(ev as "move", soon);
    w.on("focus", soon);
    screen.on("display-metrics-changed", soon); screen.on("display-added", soon); screen.on("display-removed", soon);
    nativeTheme.on("updated", () => { soon(); if (getUiThemeName() === "glass") tabs()?.setUiTheme("glass"); }); // light/dark flipped: re-skin the pages
  };
  const w = window();
  if (w) attach(w);
  return soon; // call when the page slot moves (Studio split, terminal, panels)
}
