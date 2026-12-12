import {
  GameId, isGameId, isMode, isOsLabel, issueRun, Mode, OsLabel, RUN_TTL_MS, sanitizeHandle, Submission, validateSubmission,
} from "./runRules";

/** The leaderboard HTTP-ish API, independent of storage: the Worker backs it with D1, the app with a JSON file. */
export interface Entry {
  id: string;
  game: GameId;
  mode: Mode;
  handle: string;
  os: OsLabel;
  score: number;
  durationMs: number;
  createdAt: number;
}

export interface BoardStore {
  /** Marks a seed as used. Resolves false if it was already submitted (replay). */
  claim(id: string, expiresAt: number): Promise<boolean>;
  insert(entry: Entry): Promise<void>;
  top(game: GameId, mode: Mode, limit: number): Promise<Entry[]>;
  /** 1-based rank a score would hold on that board right now. */
  rank(game: GameId, mode: Mode, score: number): Promise<number>;
}

export interface ApiResult { status: number; body: Record<string, unknown> }
const fail = (status: number, error: string): ApiResult => ({ status, body: { error } });
const asRecord = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});

export const TOP_LIMIT = 50;

export async function apiStart(secret: string, rawBody: unknown, now: number): Promise<ApiResult> {
  const body = asRecord(rawBody);
  if (!isGameId(body.gameId)) return fail(400, "unknown_game");
  if (!isMode(body.mode)) return fail(400, "unknown_mode");
  const run = await issueRun(secret, body.gameId, body.mode, now);
  return { status: 200, body: { token: run.token, seed: run.seed, gameId: body.gameId, mode: body.mode, expiresAt: run.expiresAt } };
}

export async function apiSubmit(secret: string, store: BoardStore, rawBody: unknown, now: number): Promise<ApiResult> {
  const body = asRecord(rawBody);
  const verdict = await validateSubmission(secret, body as unknown as Submission, now);
  if (!verdict.ok) return fail(verdict.status, verdict.error);
  if (!(await store.claim(verdict.run.id, verdict.run.iat + RUN_TTL_MS))) return fail(409, "seed_already_used");
  const entry: Entry = {
    id: verdict.run.id,
    game: verdict.run.g,
    mode: verdict.run.m,
    handle: sanitizeHandle(body.handle),
    os: isOsLabel(body.os) ? body.os : "LINUX",
    score: verdict.score,
    durationMs: verdict.durationMs,
    createdAt: now,
  };
  await store.insert(entry);
  const rank = await store.rank(entry.game, entry.mode, entry.score);
  return { status: 200, body: { accepted: true, rank, score: entry.score } };
}

export async function apiTop(store: BoardStore, game: unknown, mode: unknown): Promise<ApiResult> {
  if (!isGameId(game)) return fail(400, "unknown_game");
  if (!isMode(mode)) return fail(400, "unknown_mode");
  const rows = await store.top(game, mode, TOP_LIMIT);
  return {
    status: 200,
    body: {
      game, mode,
      entries: rows.map((e, i) => ({ rank: i + 1, handle: e.handle, os: e.os, score: e.score, durationMs: e.durationMs, at: e.createdAt })),
    },
  };
}
