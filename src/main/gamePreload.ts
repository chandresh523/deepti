import { contextBridge, ipcRenderer } from "electron";

/**
 * Preload for page views. It exposes the game bridge ONLY to the bundled New Tab page (file://.../ui/newtab.html);
 * every other site gets nothing, and main re-checks the sender URL on every call.
 */
const isNewTab = location.protocol === "file:" && /\/ui\/newtab\.html$/u.test(location.pathname);
if (isNewTab) {
  const call = (channel: string, ...args: unknown[]) => ipcRenderer.invoke(channel, ...args);
  contextBridge.exposeInMainWorld("abGames", {
    info: () => call("game:info"),
    start: (gameId: string, mode: string) => call("game:start", gameId, mode),
    submit: (run: Record<string, unknown>) => call("game:submit", run),
    top: (game: string, mode: string) => call("game:top", game, mode),
    setHandle: (handle: string) => call("game:set-handle", handle),
  });
  // The Glass theme on the New Tab page: the same wallpaper and window geometry the chrome gets (main re-checks the sender URL).
  contextBridge.exposeInMainWorld("abGlass", {
    wallpaper: () => call("glass:wallpaper"),
    geo: () => call("glass:geo"),
    onGeo: (callback: (g: unknown) => void) => { ipcRenderer.on("glass:geo", (_e, g) => callback(g)); },
  });
}
