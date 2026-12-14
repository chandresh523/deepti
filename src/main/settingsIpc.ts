import { app, dialog, shell, systemPreferences } from "electron";
import type { BrowserWindow } from "electron";
import * as fs from "node:fs";
import { CONTROL_HOST, CONTROL_PORT, TOKEN_PATH } from "../domain/control";
import { SEARCH_ENGINES } from "../domain/settings";
import { sharedSession } from "./profile";
import type { SettingsStore } from "./settingsStore";
import { userDir } from "./userDir";

/** The macOS accent colour as #rrggbb, or null where the system has none. */
export function systemAccent(): string | null {
  try {
    const hex = systemPreferences.getAccentColor?.();
    return typeof hex === "string" && /^[0-9a-f]{6}/iu.test(hex) ? `#${hex.slice(0, 6).toLowerCase()}` : null;
  } catch { return null; }
}

/** Facts the Settings page shows. Nothing here can be changed by the page. */
export function settingsInfo(): Record<string, unknown> {
  return {
    name: app.getName(), version: app.getVersion(), platform: process.platform, electron: process.versions.electron, chrome: process.versions.chrome,
    dataFolder: userDir(), controlAddress: `http://${CONTROL_HOST}:${CONTROL_PORT}`, tokenPath: TOKEN_PATH,
    defaultDownloads: app.getPath("downloads"), systemAccent: systemAccent(),
    engines: Object.entries(SEARCH_ENGINES).map(([id, e]) => ({ id, name: e.name })),
  };
}

export type ClearKind = "cookies" | "cache";

/** Clears browsing data for the shared profile. Private tabs keep nothing on disk, so there is nothing to clear for them. */
export async function clearBrowsingData(kinds: unknown): Promise<{ cleared: ClearKind[] }> {
  const want = new Set((Array.isArray(kinds) ? kinds : []).filter((k): k is ClearKind => k === "cookies" || k === "cache"));
  const ses = sharedSession();
  if (want.has("cookies")) await ses.clearStorageData({ storages: ["cookies", "localstorage", "indexdb", "serviceworkers", "cachestorage", "websql"] });
  if (want.has("cache")) await ses.clearCache();
  return { cleared: [...want] };
}

/** Lets the person pick a download folder through the system dialog; the page never supplies a path. */
export async function chooseDownloadDir(window: BrowserWindow | null, store: SettingsStore): Promise<string> {
  const options = { title: "Where should downloads go?", properties: ["openDirectory", "createDirectory"] as Array<"openDirectory" | "createDirectory">, defaultPath: store.get().downloads.dir || app.getPath("downloads") };
  const result = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options);
  const dir = result.canceled ? "" : result.filePaths[0] ?? "";
  if (dir && fs.existsSync(dir)) store.patch({ downloads: { dir } });
  return store.get().downloads.dir;
}

export const openDataFolder = (): Promise<string> => shell.openPath(userDir());
