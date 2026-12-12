import { ipcMain, IpcMainInvokeEvent } from "electron";
import { fileURLToPath } from "node:url";

import { LeaderboardService } from "./leaderboard";
import { NEW_TAB_URL } from "./tabTypes";

const NEW_TAB_PATH = fileURLToPath(NEW_TAB_URL);

function fromNewTab(event: IpcMainInvokeEvent): boolean {
  try {
    const url = event.senderFrame?.url ?? "";
    return url.startsWith("file:") && event.senderFrame?.parent === null && fileURLToPath(url.split(/[?#]/u)[0]) === NEW_TAB_PATH;
  } catch {
    return false;
  }
}

/** IPC for the New Tab arcade. Only the top frame of the bundled New Tab page may call it. */
export function registerGameIpc(service: LeaderboardService): void {
  // `writes` channels persist something (a seed, a score, a handle); incognito pages must leave no trace on disk.
  const handle = (channel: string, fn: (...args: unknown[]) => unknown, writes = false) =>
    ipcMain.handle(channel, (event, ...args) => {
      if (!fromNewTab(event)) throw new Error("Untrusted sender");
      if (writes && event.sender.session.storagePath === null) throw new Error("Scores are not saved in incognito");
      return fn(...args);
    });
  handle("game:info", () => service.info());
  handle("game:start", (gameId, mode) => service.start(gameId, mode), true);
  handle("game:submit", (run) => service.submit(run && typeof run === "object" ? (run as Record<string, unknown>) : {}), true);
  handle("game:top", (game, mode) => service.top(game, mode));
  handle("game:set-handle", (handleName) => service.setHandle(handleName), true);
}
