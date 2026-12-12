import { execFile } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { promisify } from "node:util";
import { nativeTheme, screen, type BrowserWindow } from "electron";

const run = promisify(execFile);

/** What the Glass theme needs from the device: the wallpaper, the system light/dark setting and where the window sits on screen. */
export interface GlassWallpaper { jpeg: string; w: number; h: number; source: "system" | "fallback"; stamp: string }
export interface Box { x: number; y: number; w: number; h: number }
export interface GlassGeo { win: Box; view: Box | null; display: Box & { scale: number }; dark: boolean; reduceTransparency: boolean }

const IMAGE_EXT = /\.(jpe?g|png|heic|heif|tiff?|bmp|gif|webp)$/iu;
const MAX_BYTES = 256 * 1024 * 1024;
const MAX_EDGE = 1920;

/** Only a plain image file the user already owns: absolute, an image extension, a regular file, not absurdly big. Pure apart from the stat. */
export function isWallpaperFile(p: unknown, stat: (p: string) => fs.Stats | null = (x) => { try { return fs.statSync(x); } catch { return null; } }): p is string {
  if (typeof p !== "string" || !path.isAbsolute(p) || p.includes("\0") || !IMAGE_EXT.test(p)) return false;
  const s = stat(p);
  return !!s && s.isFile() && s.size > 0 && s.size <= MAX_BYTES;
}

/** macOS answers with one path per desktop (display). Take the one for this display's position, else the first. */
export function pickWallpaperPath(osascriptOutput: string, displayIndex: number): string | null {
  const list = osascriptOutput.trim().split(/,\s*(?=\/)/u).map((s) => s.trim()).filter(Boolean);
  return list[displayIndex] ?? list[0] ?? null;
}

let cache: { stamp: string; value: GlassWallpaper } | null = null;
let inflight: Promise<GlassWallpaper | null> | null = null;

/** Pulls the picture's file out of the wallpaper store's Configuration blob (a binary plist inside the plist). Pure: takes the JSON text. */
export function fileFromWallpaperConfig(json: string): string | null {
  const m = /"(?:relative|absolute)"\s*:\s*"(file:\/\/[^"]+)"/u.exec(json);
  if (!m) return null;
  try { return decodeURIComponent(new URL(m[1]!).pathname); } catch { return null; }
}

const DEFAULT_DESKTOP = "/System/Library/CoreServices/DefaultDesktop.heic";
let askedSystemEvents = false;

/** What the Wallpaper store says is set: a picture file, the system default, or nothing we can read. No permission prompt involved. */
async function wallpaperFromStore(): Promise<string | "default" | null> {
  const store = path.join(os.homedir(), "Library/Application Support/com.apple.wallpaper/Store/Index.plist");
  if (!fs.existsSync(store)) return null;
  for (const root of ["AllSpacesAndDisplays", "SystemDefault"]) {
    try {
      const { stdout: provider } = await run("/usr/bin/plutil", ["-extract", `${root}.Linked.Content.Choices.0.Provider`, "raw", "-o", "-", store], { timeout: 3000 });
      const cfg = await run("/usr/bin/plutil", ["-extract", `${root}.Linked.Content.Choices.0.Configuration`, "raw", "-o", "-", store], { timeout: 3000 }).then((r) => r.stdout.trim(), () => "");
      if (cfg) {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ab-wcfg-"));
        try {
          const bin = path.join(dir, "c.plist");
          fs.writeFileSync(bin, Buffer.from(cfg, "base64"));
          const { stdout } = await run("/usr/bin/plutil", ["-convert", "json", "-o", "-", bin], { timeout: 3000 });
          const file = fileFromWallpaperConfig(stdout);
          if (file) return file;
        } finally { fs.rmSync(dir, { recursive: true, force: true }); }
      }
      if (provider.trim() === "default") return "default";
    } catch { /* try the next root */ }
  }
  return null;
}

async function systemWallpaperPath(displayIndex: number): Promise<string | null> {
  if (process.platform !== "darwin") return null;
  const fromStore = await wallpaperFromStore();
  if (fromStore && fromStore !== "default") return fromStore;
  if (fromStore === "default") return fs.existsSync(DEFAULT_DESKTOP) ? fs.realpathSync(DEFAULT_DESKTOP) : null;
  if (askedSystemEvents) return null;
  askedSystemEvents = true; // ask macOS at most once per run: the first call may raise the Automation prompt
  try {
    const { stdout } = await run("/usr/bin/osascript", ["-e", 'tell application "System Events" to get picture of every desktop'], { timeout: 6000 });
    return pickWallpaperPath(stdout, displayIndex);
  } catch {
    return null;
  }
}

/** Converts and downsizes through sips (it reads HEIC, PNG, TIFF, ...), so the renderer always gets one small JPEG. */
async function shrink(file: string): Promise<{ jpeg: string; w: number; h: number } | null> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ab-wall-"));
  const out = path.join(dir, "w.jpg");
  try {
    await run("/usr/bin/sips", ["-s", "format", "jpeg", "-s", "formatOptions", "80", "-Z", String(MAX_EDGE), file, "--out", out], { timeout: 15000 });
    const { stdout } = await run("/usr/bin/sips", ["-g", "pixelWidth", "-g", "pixelHeight", out], { timeout: 5000 });
    const w = Number(/pixelWidth:\s*(\d+)/u.exec(stdout)?.[1] ?? 0), h = Number(/pixelHeight:\s*(\d+)/u.exec(stdout)?.[1] ?? 0);
    if (!w || !h) return null;
    return { jpeg: fs.readFileSync(out).toString("base64"), w, h };
  } catch {
    return null;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** The wallpaper for the display the window is on. null means "none readable": the renderer paints its own aurora instead. */
export function loadWallpaper(displayIndex = 0): Promise<GlassWallpaper | null> {
  inflight ??= (async () => {
    try {
      const file = await systemWallpaperPath(displayIndex);
      if (!isWallpaperFile(file)) return null;
      const st = fs.statSync(file);
      const stamp = `${file}|${st.mtimeMs}|${st.size}`;
      if (cache?.stamp === stamp) return cache.value;
      const img = await shrink(file);
      if (!img) return null;
      const value: GlassWallpaper = { ...img, source: "system", stamp };
      cache = { stamp, value };
      return value;
    } finally {
      inflight = null;
    }
  })();
  return inflight;
}

export function systemScheme(): { dark: boolean; reduceTransparency: boolean } {
  return { dark: nativeTheme.shouldUseDarkColors, reduceTransparency: nativeTheme.prefersReducedTransparency };
}

export function displayIndexFor(win: BrowserWindow): number {
  const here = screen.getDisplayMatching(win.getBounds());
  return Math.max(0, screen.getAllDisplays().findIndex((d) => d.id === here.id));
}

/** Screen-space geometry, so a renderer can line its wallpaper copy up with the real desktop and look transparent. */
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
