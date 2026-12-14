import { EventEmitter } from "node:events";
import fs from "node:fs";
import path from "node:path";
import { app, shell } from "electron";
import type { DownloadItem, Session } from "electron";

export type DownloadState = "progressing" | "completed" | "cancelled" | "interrupted";

/** What the toolbar list shows. The full address and the save path never leave the main process except for reveal. */
export interface DownloadRow {
  id: string;
  name: string;
  host: string;
  state: DownloadState;
  received: number;
  total: number;
  incognito: boolean;
  startedAt: number;
}

const MAX_ROWS = 40;

/** A file name that is safe to create in the Downloads folder: no folders, no hidden or control-character names. */
export function safeName(raw: string): string {
  const base = path.basename(raw.replace(/\\/gu, "/")).replace(/[\u0000-\u001f\u007f<>:"|?*]/gu, "_").replace(/^[.\s]+/u, "").trim();
  const cut = base.length > 120 ? base.slice(0, 100) + path.extname(base).slice(0, 20) : base;
  return cut || "download";
}

/** `name.ext`, then `name (1).ext`, `name (2).ext`: a download never replaces a file the person already has. */
export function uniquePath(dir: string, name: string, exists: (p: string) => boolean = fs.existsSync): string {
  const ext = path.extname(name);
  const stem = name.slice(0, name.length - ext.length);
  for (let n = 0; n < 1000; n += 1) {
    const candidate = path.join(dir, n === 0 ? name : `${stem} (${n})${ext}`);
    if (!exists(candidate)) return candidate;
  }
  return path.join(dir, `${stem}-${Date.now()}${ext}`);
}

interface Entry { row: DownloadRow; item: DownloadItem | null; file: string }

export interface DownloadPrefs { dir: string; ask: boolean }

export class DownloadManager extends EventEmitter {
  /** Set from Settings. */
  prefs: () => DownloadPrefs = () => ({ dir: "", ask: false });
  private readonly entries = new Map<string, Entry>();
  private readonly attached = new WeakSet<Session>();
  private seq = 0;

  /** Idempotent. Call for the shared profile and for every incognito session. */
  attach(ses: Session, incognito: boolean): void {
    if (this.attached.has(ses)) return;
    this.attached.add(ses);
    ses.on("will-download", (_event, item) => this.start(item, incognito));
  }

  list(): DownloadRow[] {
    return [...this.entries.values()].map((e) => ({ ...e.row })).reverse();
  }

  cancel(id: string): void {
    const e = this.entries.get(id);
    if (e?.row.state === "progressing") e.item?.cancel();
  }

  /** Only ever reveals a file this manager saved. */
  reveal(id: string): void {
    const e = this.entries.get(id);
    if (e && e.row.state === "completed" && fs.existsSync(e.file)) shell.showItemInFolder(e.file);
  }

  clearFinished(): void {
    for (const [id, e] of this.entries) if (e.row.state !== "progressing") this.entries.delete(id);
    this.changed();
  }

  private start(item: DownloadItem, incognito: boolean): void {
    const prefs = this.prefs();
    const chosen = prefs.dir && fs.existsSync(prefs.dir) && fs.statSync(prefs.dir).isDirectory() ? prefs.dir : "";
    const dir = chosen || app.getPath("downloads");
    const name = safeName(item.getFilename());
    const file = uniquePath(dir, name);
    if (!prefs.ask) item.setSavePath(file); // no dialog: it lands in the chosen folder, like Chrome; with "ask", Electron shows the save dialog
    const id = `dl-${(this.seq += 1)}`;
    let host = "";
    try { host = new URL(item.getURL()).host; } catch { host = ""; }
    const row: DownloadRow = { id, name: path.basename(file), host, state: "progressing", received: 0, total: item.getTotalBytes(), incognito, startedAt: Date.now() };
    this.entries.set(id, { row, item, file });
    while (this.entries.size > MAX_ROWS) {
      const oldest = [...this.entries].find(([, e]) => e.row.state !== "progressing");
      if (!oldest) break;
      this.entries.delete(oldest[0]);
    }
    let last = 0;
    item.on("updated", (_e, state) => {
      row.received = item.getReceivedBytes();
      row.total = item.getTotalBytes();
      row.state = state === "interrupted" ? "interrupted" : "progressing";
      const now = Date.now();
      if (now - last > 250) { last = now; this.changed(); }
    });
    item.once("done", (_e, state) => {
      row.received = item.getReceivedBytes();
      row.state = state === "completed" ? "completed" : state === "cancelled" ? "cancelled" : "interrupted";
      const entry = this.entries.get(id);
      if (entry) {
        entry.item = null;
        const saved = item.getSavePath();
        if (saved) { entry.file = saved; row.name = path.basename(saved); } // with "ask", the person chose the place and the name
      }
      this.changed();
    });
    this.changed();
  }

  private changed(): void {
    this.emit("change", this.list());
  }
}

export const downloads = new DownloadManager();
