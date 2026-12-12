import { describe, expect, it } from "vitest";
import * as engine from "../ui/games/engine.js";
import { apiStart, apiSubmit, apiTop, BoardStore, Entry } from "../src/domain/boardApi";
import {
  FNV_START, fnvStep, GAME_RULES, issueRun, mulberry32, readToken, RUN_TTL_MS, runChecksum, sanitizeHandle, validateSubmission,
} from "../src/domain/runRules";

const SECRET = "test-secret-that-is-long-enough-0123456789";
const T0 = 1_800_000_000_000;

describe("game PRNG seeding", () => {
  it("is deterministic per seed and differs across seeds", () => {
    const a = mulberry32(1234), b = mulberry32(1234), c = mulberry32(1235);
    const xs = Array.from({ length: 8 }, () => a()), ys = Array.from({ length: 8 }, () => b()), zs = Array.from({ length: 8 }, () => c());
    expect(xs).toEqual(ys);
    expect(xs).not.toEqual(zs);
    for (const v of xs) { expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThan(1); }
  });
  it("matches the pinned reference sequence", () => {
    const r = mulberry32(42);
    expect([r(), r(), r()].map((v) => Math.round(v * 1e6))).toEqual([601104, 448291, 852466]);
  });
  it("is the same generator in the browser engine and the server rules", () => {
    for (const seed of [0, 1, 42, 0xdeadbeef, 4294967295]) {
      const s = mulberry32(seed), e = engine.mulberry32(seed);
      for (let i = 0; i < 50; i++) expect(e()).toBe(s());
    }
    let h = FNV_START, g = engine.FNV_START;
    for (const v of [1, 7, 300, 4095, 65535]) { h = fnvStep(h, v); g = engine.fnvStep(g, v); }
    expect(g).toBe(h);
  });
  it("engine and server compute the same checksum", async () => {
    const p = { id: "abc", gameId: "kage-slash", mode: "human", score: 120, durationMs: 9000, inputs: 14, inputDigest: 0xfeedbeef };
    expect(await engine.runChecksum(p)).toBe(await runChecksum(p));
  });
});

async function newRun(mode: "human" | "agent" = "human", game: "kage-slash" | "gantry-drop" | "dada-rush" = "kage-slash", at = T0) {
  const run = await issueRun(SECRET, game, mode, at);
  const parsed = await readToken(SECRET, run.token);
  if (!parsed.ok) throw new Error("token should parse");
  return { run, id: parsed.run.id };
}
async function submission(over: Partial<Record<string, unknown>> = {}, opts: { game?: "kage-slash" | "gantry-drop" | "dada-rush"; mode?: "human" | "agent" } = {}) {
  const { run, id } = await newRun(opts.mode, opts.game);
  const base = { score: 300, durationMs: 20_000, inputs: 12, inputDigest: 123456 };
  const merged = { ...base, ...over };
  const checksum = await runChecksum({ id, gameId: opts.game ?? "kage-slash", mode: opts.mode ?? "human", ...(merged as typeof base) });
  return { token: run.token, checksum, ...merged };
}

describe("run tokens", () => {
  it("round-trips and carries game, mode and seed", async () => {
    const { run } = await newRun("agent", "dada-rush");
    const r = await readToken(SECRET, run.token);
    expect(r).toMatchObject({ ok: true, run: { g: "dada-rush", m: "agent", s: run.seed, iat: T0 } });
  });
  it.each([undefined, null, "", "x", "a.b.c", 42])("rejects a missing or malformed seed: %s", async (t) => {
    const r = await readToken(SECRET, t);
    expect(r.ok).toBe(false);
  });
  it("rejects a token signed with another secret or edited after signing", async () => {
    const { run } = await newRun();
    expect(await readToken("another-secret-another-secret-123456", run.token)).toMatchObject({ ok: false, status: 401 });
    const [body, sig] = run.token.split(".");
    const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, "base64url").toString()), g: "dada-rush" })).toString("base64url");
    expect(await readToken(SECRET, `${forged}.${sig}`)).toMatchObject({ ok: false, status: 401 });
  });
});

describe("submission anti-cheat", () => {
  const ok = async (s: object, at = T0 + 21_000) => validateSubmission(SECRET, s as never, at);
  it("accepts a plausible run", async () => {
    expect(await ok(await submission())).toMatchObject({ ok: true, score: 300, durationMs: 20_000 });
  });
  it("rejects a missing seed", async () => {
    expect(await ok({ score: 1, durationMs: 5000, inputs: 1, inputDigest: 1, checksum: "0".repeat(64) })).toMatchObject({ ok: false, error: "missing_seed" });
  });
  it("rejects an expired seed", async () => {
    expect(await ok(await submission(), T0 + RUN_TTL_MS + 1)).toMatchObject({ ok: false, status: 410, error: "seed_expired" });
  });
  it("rejects a seed from the future", async () => {
    expect(await ok(await submission(), T0 - 5000)).toMatchObject({ ok: false, error: "seed_expired" });
  });
  it("rejects impossible score/duration ratios", async () => {
    expect(await ok(await submission({ score: 99_000, durationMs: 20_000, inputs: 500 }))).toMatchObject({ ok: false, error: "impossible_score_rate" });
    expect(await ok(await submission({ score: 5000, durationMs: 10_000, inputs: 50 }, { game: "gantry-drop" }), T0 + 11_000)).toMatchObject({ ok: false, error: "impossible_score_rate" });
  });
  it("accepts the same score over a long enough run", async () => {
    expect(await ok(await submission({ score: 5000, durationMs: 60_000, inputs: 50 }, { game: "gantry-drop" }), T0 + 61_000)).toMatchObject({ ok: true });
  });
  it("rejects scores that no number of inputs could earn", async () => {
    expect(await ok(await submission({ score: 2000, durationMs: 60_000, inputs: 2 }), T0 + 61_000)).toMatchObject({ ok: false, error: "impossible_score_per_input" });
    expect(await ok(await submission({ score: 50, durationMs: 20_000, inputs: 0 }))).toMatchObject({ ok: false, error: "no_inputs" });
  });
  it("rejects runs that are too short, too long, or longer than the seed has existed", async () => {
    expect(await ok(await submission({ durationMs: 1000, score: 10 }), T0 + 2000)).toMatchObject({ ok: false, error: "run_too_short" });
    expect(await ok(await submission({ durationMs: 30_000 }), T0 + 5000)).toMatchObject({ ok: false, error: "duration_exceeds_elapsed" });
    expect(await ok(await submission({ durationMs: 4000, score: 100 }), T0 + 600_000)).toMatchObject({ ok: false, error: "duration_too_short_for_elapsed" });
  });
  it("rejects any field edited after the checksum was made", async () => {
    const s = await submission();
    expect(await ok({ ...s, score: 301 })).toMatchObject({ ok: false, error: "checksum_mismatch" });
    expect(await ok({ ...s, inputs: 13 })).toMatchObject({ ok: false, error: "checksum_mismatch" });
    expect(await ok({ ...s, checksum: "zz" })).toMatchObject({ ok: false, error: "bad_checksum" });
  });
  it("rejects non-integer, negative and oversized numbers", async () => {
    for (const bad of [{ score: 1.5 }, { score: -1 }, { durationMs: "20000" }, { score: 1e12 }, { inputs: NaN }]) {
      expect(await ok(await submission(bad as never))).toMatchObject({ ok: false });
    }
  });
});

function memoryStore(): BoardStore & { rows: Entry[] } {
  const used = new Set<string>();
  const rows: Entry[] = [];
  return {
    rows,
    async claim(id) { if (used.has(id)) return false; used.add(id); return true; },
    async insert(e) { rows.push(e); },
    async top(game, mode, limit) { return rows.filter((e) => e.game === game && e.mode === mode).sort((a, b) => b.score - a.score || a.createdAt - b.createdAt).slice(0, limit); },
    async rank(game, mode, score) { return rows.filter((e) => e.game === game && e.mode === mode && e.score > score).length + 1; },
  };
}

describe("board API", () => {
  it("issues a seed, accepts the run once, refuses a replay, and keeps human and agent boards apart", async () => {
    const store = memoryStore();
    const start = await apiStart(SECRET, { gameId: "kage-slash", mode: "agent" }, T0);
    expect(start.status).toBe(200);
    const token = start.body.token as string;
    const id = (await readToken(SECRET, token) as { run: { id: string } }).run.id;
    const body = { score: 400, durationMs: 15_000, inputs: 20, inputDigest: 99 };
    const checksum = await runChecksum({ id, gameId: "kage-slash", mode: "agent", ...body });
    const sub = { token, checksum, ...body, handle: "  <b>Bot</b>  ", os: "macOS" };
    const first = await apiSubmit(SECRET, store, sub, T0 + 16_000);
    expect(first).toMatchObject({ status: 200, body: { accepted: true, rank: 1, score: 400 } });
    expect(await apiSubmit(SECRET, store, sub, T0 + 17_000)).toMatchObject({ status: 409, body: { error: "seed_already_used" } });
    expect((await apiTop(store, "kage-slash", "agent")).body.entries).toEqual([expect.objectContaining({ rank: 1, handle: "bBotb", os: "macOS", score: 400 })]);
    expect((await apiTop(store, "kage-slash", "human")).body.entries).toEqual([]);
  });
  it("rejects unknown games and modes", async () => {
    expect((await apiStart(SECRET, { gameId: "nope", mode: "human" }, T0)).status).toBe(400);
    expect((await apiStart(SECRET, { gameId: "kage-slash", mode: "god" }, T0)).status).toBe(400);
    expect((await apiTop(memoryStore(), "kage-slash", "x")).status).toBe(400);
  });
  it("ranks higher scores first", async () => {
    const store = memoryStore();
    for (const score of [100, 300, 200]) {
      const { body } = await apiStart(SECRET, { gameId: "kage-slash", mode: "human" }, T0);
      const id = (await readToken(SECRET, body.token) as { run: { id: string } }).run.id;
      const b = { score, durationMs: 20_000, inputs: 10, inputDigest: 1 };
      await apiSubmit(SECRET, store, { token: body.token, ...b, checksum: await runChecksum({ id, gameId: "kage-slash", mode: "human", ...b }) }, T0 + 21_000);
    }
    expect(((await apiTop(store, "kage-slash", "human")).body.entries as { score: number }[]).map((e) => e.score)).toEqual([300, 200, 100]);
  });
  it("every game has sane bounds", () => {
    for (const r of Object.values(GAME_RULES)) { expect(r.maxScorePerSec).toBeGreaterThan(0); expect(r.maxScore).toBeGreaterThan(1000); }
  });
});

describe("sanitizeHandle", () => {
  it.each([["  Ninja  99 ", "Ninja 99"], ["<script>x</script>", "scriptxscript"], ["", "anonymous"], [42, "anonymous"], ["a".repeat(40), "a".repeat(16)], ["日本語 ok", "日本語 ok"]])("%j -> %j", (raw, want) => {
    expect(sanitizeHandle(raw)).toBe(want);
  });
});
