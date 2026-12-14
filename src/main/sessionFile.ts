import * as fs from "node:fs";
import * as path from "node:path";
import { parseSession, type SavedSession } from "../domain/session";
import { userDir } from "./userDir";

const file = (): string => path.join(userDir(), "session.json");

export function loadSession(): SavedSession {
  try { return parseSession(JSON.parse(fs.readFileSync(file(), "utf8"))); } catch { return { urls: [], active: 0 }; }
}

export function saveSession(session: SavedSession): void {
  try {
    fs.mkdirSync(path.dirname(file()), { recursive: true, mode: 0o700 });
    fs.writeFileSync(file(), JSON.stringify(session), { mode: 0o600 });
  } catch { /* a missed save only costs a restore */ }
}
