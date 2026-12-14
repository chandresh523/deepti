import { nativeTheme, screen, type BrowserWindow } from "electron";

/** What the Glass theme needs from the device: the system light/dark setting and where the window sits on screen. No wallpaper is ever read. */
export interface Box { x: number; y: number; w: number; h: number }
export interface GlassGeo { win: Box; view: Box | null; display: Box & { scale: number }; dark: boolean; reduceTransparency: boolean }

export function systemScheme(): { dark: boolean; reduceTransparency: boolean } {
  return { dark: nativeTheme.shouldUseDarkColors, reduceTransparency: nativeTheme.prefersReducedTransparency };
}

/** Screen-space geometry of the window and the page slot. */
export function glassGeometry(win: BrowserWindow, view: Box | null): GlassGeo {
  const c = win.getContentBounds();
  const d = screen.getDisplayMatching(win.getBounds());
  return {
    win: { x: c.x, y: c.y, w: c.width, h: c.height },
    view: view && view.w > 0 && view.h > 0 ? view : null,
    display: { x: d.bounds.x, y: d.bounds.y, w: d.bounds.width, h: d.bounds.height, scale: d.scaleFactor },
    ...systemScheme(),
  };
}
