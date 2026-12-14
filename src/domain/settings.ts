/** Search engines offered in Settings. The address is the prefix the (encoded) query is appended to. */
export const SEARCH_ENGINES = {
  duckduckgo: { name: "DuckDuckGo", url: "https://duckduckgo.com/?q=" },
  google: { name: "Google", url: "https://www.google.com/search?q=" },
  bing: { name: "Bing", url: "https://www.bing.com/search?q=" },
  brave: { name: "Brave Search", url: "https://search.brave.com/search?q=" },
  ecosia: { name: "Ecosia", url: "https://www.ecosia.org/search?q=" },
} as const;
export type SearchEngineId = keyof typeof SEARCH_ENGINES;

/** macOS vibrancy materials the window can sit on (Electron's setVibrancy names). "under-window" is the stock look. */
export const BLUR_MATERIALS = ["under-window", "popover", "menu", "sheet", "header", "window", "hud", "fullscreen-ui"] as const;
export type BlurMaterial = (typeof BLUR_MATERIALS)[number];

export type Startup = "newtab" | "restore";
/** "theme" = the theme's own accent, "system" = the macOS accent colour, otherwise a #rrggbb colour. */
export type Accent = "theme" | "system" | string;

export interface Settings {
  startup: Startup;
  searchEngine: SearchEngineId;
  appearance: { accent: Accent; glassFrost: number; reduceMotion: boolean; frostedWindow: boolean; blurMaterial: BlurMaterial; sounds: boolean };
  downloads: { dir: string; ask: boolean };
  editor: { fontSize: number; tabSize: number; wordWrap: boolean; minimap: boolean; lineNumbers: boolean };
  terminal: { fontSize: number; agentIntegration: boolean };
}

export const DEFAULT_SETTINGS: Settings = {
  startup: "newtab",
  searchEngine: "duckduckgo",
  appearance: { accent: "theme", glassFrost: 50, reduceMotion: false, frostedWindow: true, blurMaterial: "under-window", sounds: false },
  downloads: { dir: "", ask: false },
  editor: { fontSize: 13, tabSize: 2, wordWrap: false, minimap: false, lineNumbers: true },
  terminal: { fontSize: 13, agentIntegration: true },
};

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const bool = (v: unknown, fallback: boolean): boolean => (typeof v === "boolean" ? v : fallback);
const num = (v: unknown, min: number, max: number, fallback: number): number =>
  typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : fallback;
const HEX = /^#[0-9a-f]{6}$/iu;

export function sanitizeAccent(v: unknown, fallback: Accent = "theme"): Accent {
  if (v === "theme" || v === "system") return v;
  return typeof v === "string" && HEX.test(v) ? v.toLowerCase() : fallback;
}

/** A download folder must be an absolute path with no control characters; "" means the system Downloads folder. */
export function sanitizeDir(v: unknown): string {
  if (typeof v !== "string" || v === "") return "";
  // eslint-disable-next-line no-control-regex
  if (v.length > 1024 || /[\u0000-\u001f]/u.test(v)) return "";
  return /^(\/|[a-zA-Z]:[\\/])/u.test(v) ? v : "";
}

/** Turns anything read from disk or sent over IPC into a complete, valid Settings object. Unknown keys are dropped. */
export function sanitizeSettings(raw: unknown, base: Settings = DEFAULT_SETTINGS): Settings {
  const r = isObject(raw) ? raw : {};
  const a = isObject(r.appearance) ? r.appearance : {};
  const d = isObject(r.downloads) ? r.downloads : {};
  const e = isObject(r.editor) ? r.editor : {};
  const t = isObject(r.terminal) ? r.terminal : {};
  return {
    startup: r.startup === "restore" || r.startup === "newtab" ? r.startup : base.startup,
    searchEngine: typeof r.searchEngine === "string" && r.searchEngine in SEARCH_ENGINES ? (r.searchEngine as SearchEngineId) : base.searchEngine,
    appearance: {
      accent: sanitizeAccent(a.accent, base.appearance.accent),
      glassFrost: num(a.glassFrost, 0, 100, base.appearance.glassFrost),
      reduceMotion: bool(a.reduceMotion, base.appearance.reduceMotion),
      frostedWindow: bool(a.frostedWindow, base.appearance.frostedWindow),
      blurMaterial: (BLUR_MATERIALS as readonly unknown[]).includes(a.blurMaterial) ? (a.blurMaterial as BlurMaterial) : base.appearance.blurMaterial,
      sounds: bool(a.sounds, base.appearance.sounds),
    },
    downloads: { dir: "dir" in d ? sanitizeDir(d.dir) : base.downloads.dir, ask: bool(d.ask, base.downloads.ask) },
    editor: {
      fontSize: num(e.fontSize, 9, 32, base.editor.fontSize),
      tabSize: num(e.tabSize, 1, 8, base.editor.tabSize),
      wordWrap: bool(e.wordWrap, base.editor.wordWrap),
      minimap: bool(e.minimap, base.editor.minimap),
      lineNumbers: bool(e.lineNumbers, base.editor.lineNumbers),
    },
    terminal: { fontSize: num(t.fontSize, 9, 28, base.terminal.fontSize), agentIntegration: bool(t.agentIntegration, base.terminal.agentIntegration) },
  };
}

/** Merges a partial change into the current settings, then validates the whole thing. */
export function applyPatch(current: Settings, patch: unknown): Settings {
  const p = isObject(patch) ? patch : {};
  const merged: Record<string, unknown> = { ...current, ...p };
  for (const group of ["appearance", "downloads", "editor", "terminal"] as const) {
    merged[group] = { ...current[group], ...(isObject(p[group]) ? (p[group] as object) : {}) };
  }
  return sanitizeSettings(merged, current);
}

/** The address a search for `query` opens, for the chosen engine. */
export const searchUrlFor = (engine: SearchEngineId): string => SEARCH_ENGINES[engine].url;

/** Glass tint for a frost setting: 50 is exactly today's look, 0 is nearly clear, 100 is strongly frosted. */
export function glassTint(frost: number, dark: boolean): number {
  const base = dark ? 0.3 : 0.27;
  return Math.min(0.62, base * (0.4 + 1.2 * (Math.min(100, Math.max(0, frost)) / 100)));
}

/** Readable text colour (black or white) for a fill, by WCAG relative luminance. */
export function textOn(hex: string): "#000000" | "#ffffff" {
  const n = Number.parseInt(hex.slice(1), 16);
  const lin = (c: number): number => { const v = c / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  const l = 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
  return l > 0.179 ? "#000000" : "#ffffff"; // the point where black and white text have equal contrast
}
