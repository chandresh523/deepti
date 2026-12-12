import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { BoardStore, Entry } from "../src/domain/boardApi";
import { readToken, runChecksum } from "../src/domain/runRules";
import { cleanRemoteUrl, LeaderboardService, LocalBoard } from "../src/main/leaderboard";
import { userDir } from "../src/main/userDir";
import worker, { d1Store, route } from "../leaderboard/src/index";

const scratch = () => fs.mkdtempSync(path.join(os.tmpdir(), "ab-lb-"));
const T0 = 1_800_000_000_000;

async function play(svc: LeaderboardService, game: "kage-slash" | "gantry-drop" | "dada-rush", mode: "human" | "agent", t: { now: number }, secretOf: (token: string) => string) {
  const start = await svc.start(game, mode) as { token: string; board: string };
  const body = { score: 200, durationMs: 15_000, inputs: 10, inputDigest: 7 };
  const id = (JSON.parse(Buffer.from(start.token.split(".")[0], "base64url").toString()) as { id: string }).id;
  void secretOf;
  t.now += 16_000;
  return svc.submit({ token: start.token, board: start.board, ...body, checksum: await runChecksum({ id, gameId: game, mode, ...body }) });
}

describe("userDir", () => {
  it("honours AGENT_BROWSER_HOME and otherwise uses ~/.agent-browser", () => {
    expect(userDir({ AGENT_BROWSER_HOME: "/tmp/x" })).toBe("/tmp/x");
    expect(userDir({})).toBe(path.join(os.homedir(), ".agent-browser"));
  });
});

describe("cleanRemoteUrl", () => {
  it.each([["https://lb.example.workers.dev/", "https://lb.example.workers.dev"], ["http://localhost:8787", "http://localhost:8787"], ["http://127.0.0.1:8787/x", "http://127.0.0.1:8787"]])("accepts %s", (u, want) => expect(cleanRemoteUrl(u)).toBe(want));
  it.each(["http://evil.example", "ftp://x", "https://u:p@x.dev", "https://x.dev/?k=1", "", null, 5])("rejects %s", (u) => expect(cleanRemoteUrl(u)).toBeNull());
});

describe("LocalBoard (offline fallback)", () => {
  it("creates a 0600 file with a private signing secret and persists entries", async () => {
    const file = path.join(scratch(), "sub", "leaderboard.json");
    const b = new LocalBoard(file, () => T0);
    if (process.platform !== "win32") expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    expect(b.secret).toMatch(/^[0-9a-f]{64}$/u);
    await b.insert({ id: "1", game: "dada-rush", mode: "human", handle: "a", os: "macOS", score: 5, durationMs: 4000, createdAt: T0 });
    expect((await new LocalBoard(file, () => T0).top("dada-rush", "human", 10)).map((e) => e.score)).toEqual([5]);
  });
  it("claims a seed only once and forgets expired claims", async () => {
    let now = T0;
    const b = new LocalBoard(path.join(scratch(), "l.json"), () => now);
    expect(await b.claim("x", T0 + 1000)).toBe(true);
    expect(await b.claim("x", T0 + 1000)).toBe(false);
    now = T0 + 2000;
    expect(await b.claim("y", now + 1000)).toBe(true);
    expect(await b.claim("x", now + 1000)).toBe(true);
  });
  it("sanitises and persists the handle", () => {
    const file = path.join(scratch(), "l.json");
    const b = new LocalBoard(file);
    expect(b.setHandle("  <Neo>  ")).toBe("Neo");
    expect(new LocalBoard(file).handle).toBe("Neo");
  });
  it("recovers from a corrupt file", () => {
    const file = path.join(scratch(), "l.json");
    fs.writeFileSync(file, "{nope");
    expect(new LocalBoard(file).handle).toBe("anonymous");
  });
});

describe("LeaderboardService", () => {
  const offline = async () => { throw new Error("offline"); };
  it("works fully offline on the local board and splits human from agent", async () => {
    const t = { now: T0 };
    const local = new LocalBoard(path.join(scratch(), "l.json"), () => t.now);
    const svc = new LeaderboardService(local, {}, "darwin", offline as never, () => t.now);
    expect(svc.info()).toMatchObject({ board: "local", os: "macOS", remote: false });
    const r = await play(svc, "kage-slash", "human", t, () => local.secret);
    expect(r).toMatchObject({ accepted: true, rank: 1, board: "local" });
    expect((await svc.top("kage-slash", "human") as { entries: unknown[] }).entries).toHaveLength(1);
    expect((await svc.top("kage-slash", "agent") as { entries: unknown[] }).entries).toHaveLength(0);
  });
  it("labels the OS from the platform", () => {
    const mk = (p: string) => new LeaderboardService(new LocalBoard(path.join(scratch(), "l.json")), {}, p, offline as never).info().os;
    expect([mk("darwin"), mk("win32"), mk("linux")]).toEqual(["macOS", "WIN", "LINUX"]);
  });
  it("rejects a replayed or tampered submission with the rule's error", async () => {
    const t = { now: T0 };
    const svc = new LeaderboardService(new LocalBoard(path.join(scratch(), "l.json"), () => t.now), {}, "linux", offline as never, () => t.now);
    const start = await svc.start("dada-rush", "human") as { token: string; board: string };
    t.now += 16_000;
    await expect(svc.submit({ token: start.token, board: "local", score: 99999, durationMs: 15_000, inputs: 3, inputDigest: 1, checksum: "0".repeat(64) })).rejects.toThrow(/impossible_score_rate/u);
  });
  it("uses the worldwide worker when configured, and falls back locally when it is down", async () => {
    const calls: string[] = [];
    const up = async (url: string) => { calls.push(url); return { status: 200, json: async () => (url.endsWith("/api/run/start") ? { token: "t", seed: 1 } : { entries: [] }) }; };
    const env = { AGENT_BROWSER_LEADERBOARD_URL: "https://lb.example.workers.dev" };
    const svc = new LeaderboardService(new LocalBoard(path.join(scratch(), "l.json")), env, "linux", up as never);
    expect(svc.info()).toMatchObject({ board: "worldwide", remote: true });
    expect(await svc.start("kage-slash", "human")).toMatchObject({ board: "worldwide", token: "t" });
    expect(await svc.top("kage-slash", "human")).toMatchObject({ board: "worldwide" });
    expect(calls[0]).toBe("https://lb.example.workers.dev/api/run/start");
    const down = new LeaderboardService(new LocalBoard(path.join(scratch(), "l2.json")), env, "linux", offline as never);
    expect(await down.start("kage-slash", "human")).toMatchObject({ board: "local" });
    expect(await down.top("kage-slash", "human")).toMatchObject({ board: "local" });
  });
  it("never sends the local signing secret to the remote worker", async () => {
    let sent = "";
    const spy = async (_u: string, init: { body?: string }) => { sent += init.body ?? ""; return { status: 200, json: async () => ({ accepted: true, rank: 1 }) }; };
    const local = new LocalBoard(path.join(scratch(), "l.json"));
    const svc = new LeaderboardService(local, { AGENT_BROWSER_LEADERBOARD_URL: "https://lb.example.workers.dev" }, "linux", spy as never);
    await svc.submit({ token: "t", board: "worldwide", score: 1 });
    expect(sent).not.toContain(local.secret);
  });
});

describe("Cloudflare Worker routing", () => {
  const SECRET = "worker-secret-worker-secret-0123456789";
  const mem = (): BoardStore & { rows: Entry[] } => {
    const rows: Entry[] = []; const used = new Set<string>();
    return { rows, claim: async (id) => (used.has(id) ? false : (used.add(id), true)), insert: async (e) => void rows.push(e), top: async (g, m, l) => rows.filter((e) => e.game === g && e.mode === m).slice(0, l), rank: async () => 1 };
  };
  const req = (method: string, p: string, body?: unknown, ct = "application/json") => new Request(`https://w.example${p}`, { method, headers: { "content-type": ct }, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) });
  it("start -> submit -> leaderboard, end to end", async () => {
    const store = mem();
    let now = T0;
    const go = (r: Request) => route(r, { secret: SECRET, store, now });
    const start = await (await go(req("POST", "/api/run/start", { gameId: "gantry-drop", mode: "human" }))).json() as { token: string };
    const id = (await readToken(SECRET, start.token) as { run: { id: string } }).run.id;
    now = T0 + 20_000;
    const b = { score: 500, durationMs: 19_000, inputs: 15, inputDigest: 5 };
    const sub = await go(req("POST", "/api/run/submit", { token: start.token, ...b, checksum: await runChecksum({ id, gameId: "gantry-drop", mode: "human", ...b }), handle: "Ace", os: "WIN" }));
    expect(sub.status).toBe(200);
    const top = await (await go(req("GET", "/api/leaderboard?game=gantry-drop&mode=human"))).json() as { entries: { handle: string; os: string }[] };
    expect(top.entries[0]).toMatchObject({ handle: "Ace", os: "WIN" });
  });
  it("rejects bad content types, bad JSON, oversize bodies and unknown routes", async () => {
    const go = (r: Request) => route(r, { secret: SECRET, store: mem(), now: T0 });
    expect((await go(req("POST", "/api/run/start", "x", "text/plain"))).status).toBe(415);
    expect((await go(req("POST", "/api/run/start", "{bad"))).status).toBe(400);
    expect((await go(req("POST", "/api/run/start", "x".repeat(3000)))).status).toBe(413);
    expect((await go(req("GET", "/nope"))).status).toBe(404);
    expect((await go(req("GET", "/api/leaderboard?game=bad&mode=human"))).status).toBe(400);
  });
  it("paces seed minting when the pacing check refuses", async () => {
    const r = await route(req("POST", "/api/run/start", { gameId: "kage-slash", mode: "human" }), { secret: SECRET, store: mem(), now: T0, paced: async () => false });
    expect(r.status).toBe(429);
  });
  it("refuses to run without a configured secret", async () => {
    const r = await worker.fetch(req("GET", "/api/leaderboard?game=kage-slash&mode=human"), { DB: {} as never, RUN_SECRET: "short" });
    expect(r.status).toBe(500);
  });
  it("d1Store issues the expected queries with bound parameters only", async () => {
    const log: { sql: string; args: unknown[] }[] = [];
    const db = { prepare: (sql: string) => ({ bind: (...args: unknown[]) => { log.push({ sql, args }); return { run: async () => ({ meta: { changes: 1 } }), all: async () => ({ results: [] }), first: async () => ({ n: 4 }) }; } }) };
    const store = d1Store(db as never, () => T0);
    expect(await store.claim("id1", T0 + 5)).toBe(true);
    await store.insert({ id: "id1", game: "kage-slash", mode: "human", handle: "x'; DROP TABLE scores;--", os: "macOS", score: 1, durationMs: 4000, createdAt: T0 });
    expect(await store.rank("kage-slash", "human", 10)).toBe(5);
    for (const q of log) expect(q.sql).not.toMatch(/DROP|x'/u);
    expect(log.some((q) => q.args.includes("x'; DROP TABLE scores;--"))).toBe(true);
  });
});
