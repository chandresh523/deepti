import { apiStart, apiSubmit, apiTop, BoardStore, Entry, ApiResult } from "../../src/domain/boardApi";
import { GameId, Mode } from "../../src/domain/runRules";

/** The slice of Cloudflare D1 this Worker uses, so it type-checks and tests without @cloudflare/workers-types. */
export interface D1Like {
  prepare(sql: string): {
    bind(...values: unknown[]): {
      run(): Promise<{ meta?: { changes?: number } }>;
      all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
      first<T = Record<string, unknown>>(): Promise<T | null>;
    };
  };
}
export interface Env { DB: D1Like; RUN_SECRET: string; CLIENT_SALT?: string }

const PACING_WINDOW_MS = 60 * 60_000;
const PACING_MAX_SUBMITS = 20;

export function d1Store(db: D1Like, now: () => number = Date.now): BoardStore {
  return {
    async claim(id, expiresAt) {
      await db.prepare("DELETE FROM used_seeds WHERE expires_at < ?").bind(now()).run();
      const r = await db.prepare("INSERT OR IGNORE INTO used_seeds (id, expires_at) VALUES (?, ?)").bind(id, expiresAt).run();
      return (r.meta?.changes ?? 0) > 0;
    },
    async insert(e: Entry) {
      await db.prepare("INSERT INTO scores (id, game, mode, handle, os, score, duration_ms, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
        .bind(e.id, e.game, e.mode, e.handle, e.os, e.score, e.durationMs, e.createdAt).run();
    },
    async top(game: GameId, mode: Mode, limit: number) {
      const { results } = await db.prepare(
        "SELECT id, game, mode, handle, os, score, duration_ms AS durationMs, created_at AS createdAt FROM scores WHERE game = ? AND mode = ? ORDER BY score DESC, created_at ASC LIMIT ?",
      ).bind(game, mode, limit).all<Entry>();
      return results;
    },
    async rank(game: GameId, mode: Mode, score: number) {
      const row = await db.prepare("SELECT COUNT(*) AS n FROM scores WHERE game = ? AND mode = ? AND score > ?").bind(game, mode, score).first<{ n: number }>();
      return (row?.n ?? 0) + 1;
    },
  };
}

const json = (r: ApiResult): Response =>
  new Response(JSON.stringify(r.body), { status: r.status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

async function clientKey(request: Request, salt: string): Promise<string> {
  const ip = request.headers.get("cf-connecting-ip") ?? "unknown";
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${salt}|${ip}`));
  return [...new Uint8Array(digest).slice(0, 12)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Exported for tests: routing with an injectable store, secret and clock. */
export async function route(
  request: Request,
  deps: { secret: string; store: BoardStore; now: number; paced?: () => Promise<boolean> },
): Promise<Response> {
  const url = new URL(request.url);
  if (request.method === "GET" && url.pathname === "/api/leaderboard") {
    return json(await apiTop(deps.store, url.searchParams.get("game"), url.searchParams.get("mode")));
  }
  if (request.method === "POST" && (url.pathname === "/api/run/start" || url.pathname === "/api/run/submit")) {
    if (!(request.headers.get("content-type") ?? "").includes("application/json")) return json({ status: 415, body: { error: "json_required" } });
    const text = await request.text();
    if (text.length > 2_000) return json({ status: 413, body: { error: "too_large" } });
    let body: unknown;
    try { body = JSON.parse(text); } catch { return json({ status: 400, body: { error: "bad_json" } }); }
    if (url.pathname === "/api/run/start") {
      if (deps.paced && !(await deps.paced())) return json({ status: 429, body: { error: "slow_down" } });
      return json(await apiStart(deps.secret, body, deps.now));
    }
    return json(await apiSubmit(deps.secret, deps.store, body, deps.now));
  }
  return json({ status: 404, body: { error: "not_found" } });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (!env.RUN_SECRET || env.RUN_SECRET.length < 16) return json({ status: 500, body: { error: "server_not_configured" } });
    const now = Date.now();
    const client = await clientKey(request, env.CLIENT_SALT ?? env.RUN_SECRET);
    return route(request, {
      secret: env.RUN_SECRET,
      store: d1Store(env.DB, () => now),
      now,
      // Seeds are issued per run; cap how fast one client can mint them (stops scripted seed farming).
      paced: async () => {
        await env.DB.prepare("DELETE FROM pacing WHERE at < ?").bind(now - PACING_WINDOW_MS).run();
        const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM pacing WHERE client = ?").bind(client).first<{ n: number }>();
        if ((row?.n ?? 0) >= PACING_MAX_SUBMITS * 3) return false;
        await env.DB.prepare("INSERT INTO pacing (client, at) VALUES (?, ?)").bind(client, now).run();
        return true;
      },
    });
  },
};
