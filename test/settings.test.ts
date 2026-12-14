import { describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { applyPatch, DEFAULT_SETTINGS, glassTint, sanitizeAccent, sanitizeDir, sanitizeSettings, SEARCH_ENGINES, textOn } from "../src/domain/settings";
import { parseSession, sessionFrom } from "../src/domain/session";
import { normalizeBrowserUrl } from "../src/domain/governor";
import { SettingsStore } from "../src/main/settingsStore";

describe("settings validation", () => {
  it("fills every field from defaults and drops unknown keys", () => {
    const s = sanitizeSettings({ evil: 1, appearance: { nope: 2 } });
    expect(s).toEqual(DEFAULT_SETTINGS);
    expect(Object.keys(s)).not.toContain("evil");
  });
  it("clamps numbers and rejects bad enums, colours and folders", () => {
    const s = sanitizeSettings({ startup: "x", searchEngine: "nope", appearance: { glassFrost: 900, accent: "red" }, editor: { fontSize: 1, tabSize: 99 }, terminal: { fontSize: "big" }, downloads: { dir: "relative/path" } });
    expect(s.startup).toBe("newtab"); expect(s.searchEngine).toBe("duckduckgo");
    expect(s.appearance.glassFrost).toBe(100); expect(s.appearance.accent).toBe("theme");
    expect(s.editor.fontSize).toBe(9); expect(s.editor.tabSize).toBe(8); expect(s.terminal.fontSize).toBe(13);
    expect(s.downloads.dir).toBe("");
  });
  it("accepts good values", () => {
    expect(sanitizeAccent("#FFAA00")).toBe("#ffaa00"); expect(sanitizeAccent("system")).toBe("system"); expect(sanitizeAccent("#fff")).toBe("theme");
    expect(sanitizeDir("/Users/me/Downloads")).toBe("/Users/me/Downloads"); expect(sanitizeDir("/a\u0000b")).toBe("");
  });
  it("a patch changes only what it names", () => {
    const s = applyPatch(DEFAULT_SETTINGS, { editor: { wordWrap: true }, searchEngine: "google" });
    expect(s.editor).toEqual({ ...DEFAULT_SETTINGS.editor, wordWrap: true }); expect(s.searchEngine).toBe("google"); expect(s.terminal).toEqual(DEFAULT_SETTINGS.terminal);
  });
});

describe("glass tint and accent text", () => {
  it("frost 50 is exactly today's tint; 0 is lighter, 100 is stronger, always capped", () => {
    expect(glassTint(50, false)).toBeCloseTo(0.27, 5); expect(glassTint(50, true)).toBeCloseTo(0.3, 5);
    expect(glassTint(0, false)).toBeLessThan(0.27); expect(glassTint(100, true)).toBeGreaterThan(0.3); expect(glassTint(1000, true)).toBeLessThanOrEqual(0.62);
  });
  it("chooses readable text on any accent", () => {
    expect(textOn("#ffee00")).toBe("#000000"); expect(textOn("#102040")).toBe("#ffffff"); expect(textOn("#d7261e")).toBe("#ffffff");
  });
});

describe("search engine in the address bar", () => {
  it("a typed search uses the chosen engine; URLs are unaffected", () => {
    expect(normalizeBrowserUrl("hello world", SEARCH_ENGINES.google.url)).toBe("https://www.google.com/search?q=hello%20world");
    expect(normalizeBrowserUrl("hello world")).toBe("https://duckduckgo.com/?q=hello%20world");
    expect(normalizeBrowserUrl("example.com", SEARCH_ENGINES.bing.url)).toBe("https://example.com");
  });
});

describe("session restore", () => {
  it("saves only normal web tabs and never private ones", () => {
    const s = sessionFrom([{ url: "https://a.com/", incognito: false, isNewTab: false }, { url: "https://secret.com/", incognito: true, isNewTab: false }, { url: "file:///x", incognito: false, isNewTab: false }, { url: "", incognito: false, isNewTab: true }, { url: "https://b.com/", incognito: false, isNewTab: false }], "https://b.com/");
    expect(s).toEqual({ urls: ["https://a.com/", "https://b.com/"], active: 1 });
  });
  it("distrusts what it reads back", () => {
    expect(parseSession({ urls: ["https://ok.com", "javascript:alert(1)", 5, "file:///etc/passwd"], active: 7 })).toEqual({ urls: ["https://ok.com"], active: 0 });
    expect(parseSession("garbage")).toEqual({ urls: [], active: 0 });
  });
});

describe("settings store", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ab-set-")); const file = path.join(dir, "settings.json");
  it("persists privately, survives a corrupt file, and reports changes", () => {
    const store = new SettingsStore(file); let seen = 0; store.on("change", () => (seen += 1));
    store.patch({ searchEngine: "brave", editor: { fontSize: 16 } }); store.patch({ searchEngine: "brave" });
    expect(seen).toBe(1); expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    expect(new SettingsStore(file).get().editor.fontSize).toBe(16);
    fs.writeFileSync(file, "{not json"); expect(new SettingsStore(file).get()).toEqual(DEFAULT_SETTINGS);
    expect(store.reset()).toEqual(DEFAULT_SETTINGS);
  });
});

describe("glass window settings", () => {
  it("blur material defaults to under-window and only accepts known materials", () => {
    expect(DEFAULT_SETTINGS.appearance.blurMaterial).toBe("under-window");
    expect(sanitizeSettings({ appearance: { blurMaterial: "popover" } }).appearance.blurMaterial).toBe("popover");
    expect(sanitizeSettings({ appearance: { blurMaterial: "rm -rf" } }).appearance.blurMaterial).toBe("under-window");
    expect(applyPatch(DEFAULT_SETTINGS, { appearance: { blurMaterial: "hud" } }).appearance.blurMaterial).toBe("hud");
  });

  it("frosted window defaults on and sounds default off; both validate as booleans", () => {
    expect(DEFAULT_SETTINGS.appearance.frostedWindow).toBe(true);
    expect(DEFAULT_SETTINGS.appearance.sounds).toBe(false);
    const s = sanitizeSettings({ appearance: { frostedWindow: "yes", sounds: 1 } });
    expect(s.appearance.frostedWindow).toBe(true); expect(s.appearance.sounds).toBe(false);
    expect(applyPatch(DEFAULT_SETTINGS, { appearance: { sounds: true } }).appearance.sounds).toBe(true);
  });
});
