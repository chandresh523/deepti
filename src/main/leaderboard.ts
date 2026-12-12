import { randomBytes } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";

import { apiStart, apiSubmit, apiTop, ApiResult, BoardStore, Entry } from "../domain/boardApi";
import { GameId, Mode, osLabel, sanitizeHandle } from "../domain/runRules";

import { userDir } from "./userDir";

export const leaderboardFile = (): string => path.join(userDir(), "leaderboard.json");
const KEEP_PER_BOARD = 200;

interface FileShape {
  secret: string;
  handle: string;
  remoteUrl?: string;
  entries: Entry[];
  used: Record<string, number>;
}

/** Remote boards must be https (http only for a local dev worker). Anything else is ignored. */
export function cleanRemoteUrl(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    const u = new URL(raw.trim());
    const local = u.hostname === "localhost" || u.hostname === "127.0.0.1";
    if (u.protocol !== "https:" && !(u.protocol === "http:" && local)) return null;
    if (u.username || u.password || u.search || u.hash) return null;
    return `${u.protocol}//${u.host}`;
  } catch {
    return null;
  }
}

/** Private JSON-backed board: works offline, 0600, same rules as the Worker (they share boardApi + runRules). */
export class LocalBoard implements BoardStore {
  private data: FileShape;

  constructor(private readonly file = leaderboardFile(), private readonly now: () => number = Date.now) {
    this.data = this.load();
  }

  private load(): FileShape {
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, "utf8")) as Partial<FileShape>;
      if (typeof raw.secret === "string" && raw.secret.length >= 32) {
        return {
          secret: raw.secret,
          handle: sanitizeHandle(raw.handle),
          remoteUrl: cleanRemoteUrl(raw.remoteUrl) ?? undefined,
          entries: Array.isArray(raw.entries) ? raw.entries : [],
          used: raw.used && typeof raw.used === "object" ? raw.used : {},
        };
      }
    } catch { /* first run or corrupt: start fresh */ }
    const fresh: FileShape = { secret: randomBytes(32).toString("hex"), handle: "anonymous", entries: [], used: {} };
    this.data = fresh;
    this.save();
    return fresh;
  }

  private save(): void {
    fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
    const tmp = `${this.file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
    if (process.platform !== "win32") fs.chmodSync(this.file, 0o600);
  }

  get secret(): string { return this.data.secret; }
  get handle(): string { return this.data.handle; }
  get remoteUrl(): string | undefined { return this.data.remoteUrl; }
  setHandle(handle: unknown): string { this.data.handle = sanitizeHandle(handle); this.save(); return this.data.handle; }

  async claim(id: string, expiresAt: number): Promise<boolean> {
    for (const [k, exp] of Object.entries(this.data.used)) if (exp < this.now()) delete this.data.used[k];
    if (this.data.used[id] !== undefined) return false;
    this.data.used[id] = expiresAt;
    this.save();
    return true;
  }

  async insert(entry: Entry): Promise<void> {
    this.data.entries.push(entry);
    const board = this.data.entries.filter((e) => e.game === entry.game && e.mode === entry.mode).sort(byScore);
    const drop = new Set(board.slice(KEEP_PER_BOARD).map((e) => e.id));
    if (drop.size) this.data.entries = this.data.entries.filter((e) => !drop.has(e.id));
    this.save();
  }

  async top(game: GameId, mode: Mode, limit: number): Promise<Entry[]> {
    return this.data.entries.filter((e) => e.game === game && e.mode === mode).sort(byScore).slice(0, limit);
  }

  async rank(game: GameId, mode: Mode, score: number): Promise<number> {
    return this.data.entries.filter((e) => e.game === game && e.mode === mode && e.score > score).length + 1;
  }
}

const byScore = (a: Entry, b: Entry): number => b.score - a.score || a.createdAt - b.createdAt;

export interface BoardInfo { board: "worldwide" | "local"; handle: string; os: string; remote: boolean }
type Fetch = (url: string, init: { method: string; headers: Record<string, string>; body?: string; signal?: AbortSignal }) => Promise<{ status: number; json(): Promise<unknown> }>;

/**
 * What the New Tab game talks to (through IPC). Uses the worldwide Worker when a URL is configured,
 * and quietly falls back to the local board when it is unreachable, so the games always work offline.
 */
export class LeaderboardService {
  constructor(
    private readonly local: LocalBoard = new LocalBoard(),
    private readonly env: Record<string, string | undefined> = process.env,
    private readonly platform: string = process.platform,
    private readonly doFetch: Fetch = (url, init) => fetch(url, init) as unknown as ReturnType<Fetch>,
    private readonly now: () => number = Date.now,
  ) {}

  private remote(): string | null {
    return cleanRemoteUrl(this.env.AGENT_BROWSER_LEADERBOARD_URL) ?? cleanRemoteUrl(this.local.remoteUrl);
  }

  info(): BoardInfo {
    return { board: this.remote() ? "worldwide" : "local", handle: this.local.handle, os: osLabel(this.platform), remote: this.remote() !== null };
  }

  setHandle(handle: unknown): string { return this.local.setHandle(handle); }

  private async call(base: string, method: "GET" | "POST", route: string, body?: unknown): Promise<ApiResult> {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 6000);
    try {
      const res = await this.doFetch(`${base}${route}`, {
        method, signal: ctl.signal,
        headers: body === undefined ? {} : { "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const parsed = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      return { status: res.status, body: parsed };
    } finally {
      clearTimeout(timer);
    }
  }

  async start(gameId: unknown, mode: unknown): Promise<ApiResult["body"]> {
    const remote = this.remote();
    if (remote) {
      try {
        const r = await this.call(remote, "POST", "/api/run/start", { gameId, mode });
        if (r.status === 200) return { ...r.body, board: "worldwide" };
      } catch { /* offline: fall through to the local board */ }
    }
    const r = await apiStart(this.local.secret, { gameId, mode }, this.now());
    if (r.status !== 200) throw new Error(String(r.body.error));
    return { ...r.body, board: "local" };
  }

  async submit(input: Record<string, unknown>): Promise<ApiResult["body"]> {
    const payload = { ...input, handle: this.local.handle, os: osLabel(this.platform) };
    delete (payload as Record<string, unknown>).board;
    if (input.board === "worldwide" && this.remote()) {
      const r = await this.call(this.remote() as string, "POST", "/api/run/submit", payload);
      if (r.status !== 200) throw new Error(String(r.body.error ?? `HTTP ${r.status}`));
      return { ...r.body, board: "worldwide" };
    }
    const r = await apiSubmit(this.local.secret, this.local, payload, this.now());
    if (r.status !== 200) throw new Error(String(r.body.error));
    return { ...r.body, board: "local" };
  }

  async top(game: unknown, mode: unknown): Promise<ApiResult["body"]> {
    const remote = this.remote();
    if (remote) {
      try {
        const q = `?game=${encodeURIComponent(String(game))}&mode=${encodeURIComponent(String(mode))}`;
        const r = await this.call(remote, "GET", `/api/leaderboard${q}`);
        if (r.status === 200) return { ...r.body, board: "worldwide" };
      } catch { /* offline */ }
    }
    const r = await apiTop(this.local, game, mode);
    if (r.status !== 200) throw new Error(String(r.body.error));
    return { ...r.body, board: "local" };
  }
}
