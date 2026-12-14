import { EventEmitter } from "node:events";
import * as fs from "node:fs";
import * as path from "node:path";
import { applyPatch, DEFAULT_SETTINGS, sanitizeSettings, type Settings } from "../domain/settings";
import { userDir } from "./userDir";

/** The person's preferences: one small JSON file in the private user folder (0600), validated on every read and write. */
export class SettingsStore extends EventEmitter {
  private current: Settings = DEFAULT_SETTINGS;

  constructor(private readonly file = path.join(userDir(), "settings.json")) {
    super();
    this.current = this.load();
  }

  get(): Settings {
    return this.current;
  }

  /** Merges a partial change (validated and clamped), saves it, and tells listeners. Returns the settings now in force. */
  patch(change: unknown): Settings {
    const next = applyPatch(this.current, change);
    if (JSON.stringify(next) === JSON.stringify(this.current)) return this.current;
    this.current = next;
    this.save();
    this.emit("change", this.current);
    return this.current;
  }

  reset(): Settings {
    this.current = DEFAULT_SETTINGS;
    this.save();
    this.emit("change", this.current);
    return this.current;
  }

  private load(): Settings {
    try {
      return sanitizeSettings(JSON.parse(fs.readFileSync(this.file, "utf8")));
    } catch {
      return DEFAULT_SETTINGS; // missing or corrupt: start from defaults, never crash on a bad file
    }
  }

  private save(): void {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
      const tmp = `${this.file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.current, null, 2), { mode: 0o600 });
      fs.renameSync(tmp, this.file); // atomic: a crash mid-write cannot leave half a file
    } catch (error) {
      console.error("settings: could not save", error);
    }
  }
}
