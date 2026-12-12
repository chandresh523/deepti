/**
 * Ranked-run rules shared by the local leaderboard (main process) and the Cloudflare Worker.
 * Pure and dependency-free (Web Crypto only) so both runtimes execute exactly the same checks.
 *
 * Honest scope: a score submitted by a client can never be proven genuine, so this is anti-tamper and
 * plausibility checking, not a guarantee: signed single-use seeds, a time window, rate and input bounds, and a checksum.
 * `mode` ("human" | "agent") is self-declared; the two boards are kept separate so agent runs never displace humans.
 */

export const GAME_IDS = [
  "kage-slash", "gantry-drop", "dada-rush",
  "thermal-drift", "beam-sweep", "coastline-run", "section-cut", "facet-crack", "moire-flip", "redline-snap", "ascii-surge", "rotor-torque",
] as const;
export type GameId = (typeof GAME_IDS)[number];
export const MODES = ["human", "agent"] as const;
export type Mode = (typeof MODES)[number];
export const OS_LABELS = ["macOS", "WIN", "LINUX"] as const;
export type OsLabel = (typeof OS_LABELS)[number];

export interface GameRules {
  /** Highest believable points per second of play. */
  maxScorePerSec: number;
  /** Highest believable points one input (key press / click) can be worth. */
  maxScorePerInput: number;
  maxScore: number;
}
export const GAME_RULES: Record<GameId, GameRules> = {
  "kage-slash": { maxScorePerSec: 120, maxScorePerInput: 400, maxScore: 100_000 },
  "gantry-drop": { maxScorePerSec: 160, maxScorePerInput: 400, maxScore: 100_000 },
  "dada-rush": { maxScorePerSec: 150, maxScorePerInput: 1000, maxScore: 100_000 },
  // Calibrated from each game's own scoring: best sustained points/s with a perfect chain, and the most one input can bank
  // (a level-clear bonus plus the capped combo multiplier). Deliberately a little loose: this stops fabrication, not skill.
  "thermal-drift": { maxScorePerSec: 130, maxScorePerInput: 400, maxScore: 100_000 }, // ignition x8 combo = 80, several per second
  "beam-sweep": { maxScorePerSec: 160, maxScorePerInput: 600, maxScore: 100_000 },    // x6 multiplier batches
  "coastline-run": { maxScorePerSec: 70, maxScorePerInput: 120, maxScore: 100_000 },   // distance (~40/s) + sun tokens (25)
  "section-cut": { maxScorePerSec: 120, maxScorePerInput: 900, maxScore: 100_000 },   // up to 9 parts x 20 x6 + sheet bonus
  "facet-crack": { maxScorePerSec: 130, maxScorePerInput: 400, maxScore: 100_000 },   // perfect x8 = 240, plus crystal bonus 150
  "moire-flip": { maxScorePerSec: 110, maxScorePerInput: 300, maxScore: 100_000 },    // continuous hold score + flip bonus; few inputs by design
  "redline-snap": { maxScorePerSec: 140, maxScorePerInput: 300, maxScore: 100_000 },  // 40 x6 per snap
  "ascii-surge": { maxScorePerSec: 160, maxScorePerInput: 150, maxScore: 100_000 },   // 30 x multiplier per hit, several lanes/s
  "rotor-torque": { maxScorePerSec: 120, maxScorePerInput: 300, maxScore: 100_000 },  // band income + pulses x8
};
export const MIN_DURATION_MS = 3_000;
export const MAX_DURATION_MS = 10 * 60_000;
/** A seed is valid for submission this long after it was issued. */
export const RUN_TTL_MS = 15 * 60_000;
/** Time between issuing a seed and the run actually starting (menus, countdown). */
const START_GRACE_MS = 30_000;
const CLOCK_SLACK_MS = 2_000;

// ---- deterministic PRNG (the game engine ships an identical copy; a test pins them together) ----

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Running 32-bit FNV-1a over small integers: the engine folds every input event into it. */
export function fnvStep(hash: number, value: number): number {
  let h = (hash ^ (value & 0xff)) >>> 0;
  h = Math.imul(h, 16777619) >>> 0;
  h = (h ^ ((value >>> 8) & 0xff)) >>> 0;
  return Math.imul(h, 16777619) >>> 0;
}
export const FNV_START = 2166136261;

// ---- encoding helpers ----------------------------------------------------------------------------

const enc = new TextEncoder();
const toB64u = (bytes: Uint8Array): string => {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/gu, "-").replace(/\//gu, "_").replace(/=+$/u, "");
};
const fromB64u = (text: string): Uint8Array => {
  const s = atob(text.replace(/-/gu, "+").replace(/_/gu, "/") + "=".repeat((4 - (text.length % 4)) % 4));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
};
const hex = (bytes: Uint8Array): string => [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");

async function hmac(secret: string, data: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(data)));
}
const sameBytes = (a: Uint8Array, b: Uint8Array): boolean => {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
};

// ---- tokens --------------------------------------------------------------------------------------

export interface RunToken { v: 1; id: string; g: GameId; m: Mode; s: number; iat: number }

export const isGameId = (v: unknown): v is GameId => typeof v === "string" && (GAME_IDS as readonly string[]).includes(v);
export const isMode = (v: unknown): v is Mode => v === "human" || v === "agent";

export async function issueRun(secret: string, gameId: GameId, mode: Mode, now: number): Promise<{ token: string; seed: number; id: string; expiresAt: number }> {
  const rnd = crypto.getRandomValues(new Uint32Array(5));
  const run: RunToken = { v: 1, id: hex(new Uint8Array(rnd.buffer, 0, 16)), g: gameId, m: mode, s: rnd[4] >>> 0, iat: now };
  const body = toB64u(enc.encode(JSON.stringify(run)));
  const sig = toB64u(await hmac(secret, body));
  return { token: `${body}.${sig}`, seed: run.s, id: run.id, expiresAt: now + RUN_TTL_MS };
}

export type Failure = { ok: false; status: number; error: string };

export async function readToken(secret: string, token: unknown): Promise<{ ok: true; run: RunToken } | Failure> {
  if (typeof token !== "string" || token.length < 20 || token.length > 600) return { ok: false, status: 400, error: "missing_seed" };
  const [body, sig, extra] = token.split(".");
  if (!body || !sig || extra !== undefined) return { ok: false, status: 400, error: "bad_seed" };
  let provided: Uint8Array;
  try { provided = fromB64u(sig); } catch { return { ok: false, status: 400, error: "bad_seed" }; }
  if (!sameBytes(provided, await hmac(secret, body))) return { ok: false, status: 401, error: "bad_signature" };
  try {
    const run = JSON.parse(new TextDecoder().decode(fromB64u(body))) as RunToken;
    if (run.v !== 1 || !isGameId(run.g) || !isMode(run.m) || typeof run.id !== "string" || !Number.isFinite(run.iat) || !Number.isInteger(run.s)) throw new Error("shape");
    return { ok: true, run };
  } catch {
    return { ok: false, status: 400, error: "bad_seed" };
  }
}

// ---- submission ----------------------------------------------------------------------------------

export interface Submission {
  token: unknown; score: unknown; durationMs: unknown; inputs: unknown; inputDigest: unknown; checksum: unknown;
}

/** What the engine and the server both hash, so any edited field breaks the checksum. */
export async function runChecksum(p: { id: string; gameId: string; mode: string; score: number; durationMs: number; inputs: number; inputDigest: number }): Promise<string> {
  const text = `${p.id}|${p.gameId}|${p.mode}|${p.score}|${p.durationMs}|${p.inputs}|${p.inputDigest >>> 0}`;
  return hex(new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(text))));
}

export interface AcceptedRun { run: RunToken; score: number; durationMs: number; inputs: number }

export async function validateSubmission(secret: string, body: Submission, now: number): Promise<({ ok: true } & AcceptedRun) | Failure> {
  const read = await readToken(secret, body.token);
  if (!read.ok) return read;
  const { run } = read;
  const elapsed = now - run.iat;
  if (elapsed < 0 || elapsed > RUN_TTL_MS) return { ok: false, status: 410, error: "seed_expired" };

  const { score, durationMs, inputs, inputDigest, checksum } = body;
  const isInt = (v: unknown, max: number): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= max;
  if (!isInt(score, 1e9) || !isInt(durationMs, 1e9) || !isInt(inputs, 1e7) || !isInt(inputDigest, 0xffffffff)) {
    return { ok: false, status: 400, error: "bad_numbers" };
  }
  if (typeof checksum !== "string" || !/^[0-9a-f]{64}$/u.test(checksum)) return { ok: false, status: 400, error: "bad_checksum" };
  if (durationMs < MIN_DURATION_MS) return { ok: false, status: 422, error: "run_too_short" };
  if (durationMs > MAX_DURATION_MS) return { ok: false, status: 422, error: "run_too_long" };
  // Cannot claim to have played longer than the seed has existed, nor far less than the time that really passed.
  if (durationMs > elapsed + CLOCK_SLACK_MS) return { ok: false, status: 422, error: "duration_exceeds_elapsed" };
  if (elapsed - durationMs > START_GRACE_MS) return { ok: false, status: 422, error: "duration_too_short_for_elapsed" };

  const rules = GAME_RULES[run.g];
  if (score > rules.maxScore) return { ok: false, status: 422, error: "score_out_of_bounds" };
  if (score > rules.maxScorePerSec * (durationMs / 1000) + 50) return { ok: false, status: 422, error: "impossible_score_rate" };
  if (inputs < 1 && score > 0) return { ok: false, status: 422, error: "no_inputs" };
  if (score > inputs * rules.maxScorePerInput + 50) return { ok: false, status: 422, error: "impossible_score_per_input" };

  const expected = await runChecksum({ id: run.id, gameId: run.g, mode: run.m, score, durationMs, inputs, inputDigest });
  if (checksum !== expected) return { ok: false, status: 422, error: "checksum_mismatch" };
  return { ok: true, run, score, durationMs, inputs };
}

// ---- presentation fields ---------------------------------------------------------------------------

export function sanitizeHandle(raw: unknown): string {
  const text = typeof raw === "string" ? raw : "";
  const clean = text.normalize("NFKC").replace(/[^\p{L}\p{N} ._-]/gu, "").replace(/\s+/gu, " ").trim().slice(0, 16);
  return clean || "anonymous";
}

export function osLabel(platform: string): OsLabel {
  return platform === "darwin" ? "macOS" : platform === "win32" ? "WIN" : "LINUX";
}
export const isOsLabel = (v: unknown): v is OsLabel => (OS_LABELS as readonly string[]).includes(v as string);
