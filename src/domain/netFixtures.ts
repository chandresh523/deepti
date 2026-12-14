import { createHash } from "node:crypto";
import { redactUrl } from "./redact";

/**
 * Freeze & Mock Network: a flow's API traffic recorded once into a fixture file and replayed
 * deterministically, so agent loops do not hit OAuth walls, rate limits or flaky backends.
 *
 * Fixtures are meant to be committed with the project, so they are scrubbed on the way in: no
 * Set-Cookie, no credential-looking query values, and token-like JSON fields replaced. A mocked
 * app never talks to the real backend, so a fake token works as well as the real one did.
 */

export const FIXTURE_VERSION = 1;
export const FIXTURE_LIMITS = { entries: 500, bodyBytes: 2 * 1024 * 1024, totalBytes: 20 * 1024 * 1024 } as const;
export const SCRUBBED = "fixture-redacted";

export interface FixtureEntry {
  method: string;
  /** Normalized and redacted: sorted query, volatile cache-busters dropped, secrets replaced. */
  url: string;
  /** sha256 of the request body (first 16 hex), or null when there was none. */
  bodyHash: string | null;
  status: number;
  headers: Record<string, string>;
  /** Base64 of the response body. */
  body: string;
  mimeType: string;
}

export interface Fixture {
  version: typeof FIXTURE_VERSION;
  name: string;
  createdAt: number;
  entries: FixtureEntry[];
  /** Requests that were seen but not kept, with why. */
  skipped: string[];
}

const VOLATILE_PARAMS = /^(_|t|ts|timestamp|cb|cachebust|cache_bust|nocache|nonce|rand|random|_dc|v)$/iu;
const DROP_HEADERS = new Set([
  "set-cookie", "set-cookie2", "content-length", "content-encoding", "transfer-encoding", "connection", "keep-alive",
  "date", "age", "etag", "last-modified", "expires", "report-to", "nel", "alt-svc", "strict-transport-security",
  "www-authenticate", "proxy-authenticate", "authorization",
]);
const SECRET_HEADER = /token|secret|session|password|signature|credential|api-?key|auth/iu;
const SECRET_KEY = /^(access_?token|refresh_?token|id_?token|token|jwt|session(_?id)?|secret|client_?secret|password|passwd|api_?key|apikey|authorization|bearer|otp|csrf(_?token)?|xsrf(_?token)?|private_?key|signature)$/iu;
const BEARER = /\b(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gu;
const JWT = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/gu;

/** One canonical form for matching: method-independent, sorted query, no fragments or cache-busters, secrets replaced. */
export function normalizeUrl(raw: string): string {
  let url: URL;
  try { url = new URL(raw); } catch { return raw; }
  url.hash = "";
  const kept = [...url.searchParams.entries()].filter(([k]) => !VOLATILE_PARAMS.test(k)).sort(([a, av], [b, bv]) => (a === b ? av.localeCompare(bv) : a.localeCompare(b)));
  url.search = "";
  for (const [k, v] of kept) url.searchParams.append(k, v);
  // redactUrl truncates very long URLs and masks credential-looking parameters; both are fine for a key.
  return redactUrl(url.toString());
}

export function hashBody(body: string | null | undefined): string | null {
  if (body === undefined || body === null || body === "") return null;
  return createHash("sha256").update(scrubText(body)).digest("hex").slice(0, 16);
}

/** Masks bearer tokens and JWTs anywhere in a text body. */
export function scrubText(text: string): string {
  return text.replace(BEARER, `$1${SCRUBBED}`).replace(JWT, SCRUBBED);
}

function scrubJson(value: unknown, depth = 0): unknown {
  if (depth > 40) return value;
  if (Array.isArray(value)) return value.map((v) => scrubJson(v, depth + 1));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = SECRET_KEY.test(k) && (typeof v === "string" || typeof v === "number") ? SCRUBBED : scrubJson(v, depth + 1);
    }
    return out;
  }
  return typeof value === "string" ? scrubText(value) : value;
}

/** Scrubs a response body. JSON keeps its shape with secret fields replaced; other text has tokens masked; binary is kept. */
export function scrubBody(body: Buffer, mimeType: string): Buffer {
  const textual = /json|text|javascript|xml|x-www-form-urlencoded|graphql/iu.test(mimeType);
  if (!textual) return body;
  const text = body.toString("utf8");
  if (/json|graphql/iu.test(mimeType)) {
    try { return Buffer.from(JSON.stringify(scrubJson(JSON.parse(text))), "utf8"); } catch { /* not really JSON: mask as text */ }
  }
  return Buffer.from(scrubText(text), "utf8");
}

export function scrubHeaders(headers: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers).slice(0, 60)) {
    const lower = name.toLowerCase();
    if (DROP_HEADERS.has(lower) || SECRET_HEADER.test(lower) || lower.startsWith(":")) continue;
    out[lower] = String(value).slice(0, 2000);
  }
  return out;
}

export interface RecordedExchange {
  method: string;
  url: string;
  postData?: string | null;
  status: number;
  headers: Record<string, unknown>;
  body: Buffer;
  mimeType: string;
}

/** Adds one exchange to a fixture under construction, honouring the limits. */
export function addExchange(fx: Fixture, ex: RecordedExchange): void {
  const label = `${ex.method} ${normalizeUrl(ex.url)}`;
  if (!/^https?:/iu.test(ex.url)) { fx.skipped.push(`${label}: not http(s)`); return; }
  if (fx.entries.length >= FIXTURE_LIMITS.entries) { fx.skipped.push(`${label}: fixture is full`); return; }
  if (ex.body.length > FIXTURE_LIMITS.bodyBytes) { fx.skipped.push(`${label}: body too large`); return; }
  const used = fx.entries.reduce((n, e) => n + e.body.length, 0);
  const body = scrubBody(ex.body, ex.mimeType).toString("base64");
  if (used + body.length > FIXTURE_LIMITS.totalBytes * 1.34) { fx.skipped.push(`${label}: fixture size limit`); return; }
  fx.entries.push({
    method: ex.method.toUpperCase(), url: normalizeUrl(ex.url), bodyHash: hashBody(ex.postData),
    status: Number.isInteger(ex.status) && ex.status >= 100 && ex.status <= 599 ? ex.status : 200,
    headers: scrubHeaders(ex.headers), body, mimeType: ex.mimeType.slice(0, 120),
  });
}

export const emptyFixture = (name: string, now = Date.now()): Fixture => ({ version: FIXTURE_VERSION, name: name.slice(0, 80), createdAt: now, entries: [], skipped: [] });

/** Validates a fixture read from disk. */
export function parseFixture(raw: unknown): Fixture {
  if (!raw || typeof raw !== "object") throw new Error("Not a network fixture");
  const f = raw as Record<string, unknown>;
  if (f.version !== FIXTURE_VERSION) throw new Error("Unsupported fixture version");
  if (!Array.isArray(f.entries) || f.entries.length > FIXTURE_LIMITS.entries) throw new Error("Fixture has no valid entries list");
  const entries: FixtureEntry[] = [];
  for (const e of f.entries as Array<Record<string, unknown>>) {
    if (!e || typeof e.method !== "string" || typeof e.url !== "string" || typeof e.body !== "string" || typeof e.status !== "number") continue;
    if (e.status < 100 || e.status > 599) continue;
    const headers: Record<string, string> = {};
    if (e.headers && typeof e.headers === "object") for (const [k, v] of Object.entries(e.headers as Record<string, unknown>)) if (typeof v === "string") headers[k.toLowerCase()] = v;
    entries.push({
      method: e.method.toUpperCase().slice(0, 12), url: e.url.slice(0, 4000), bodyHash: typeof e.bodyHash === "string" ? e.bodyHash : null,
      status: e.status, headers, body: e.body, mimeType: typeof e.mimeType === "string" ? e.mimeType : "application/octet-stream",
    });
  }
  return {
    version: FIXTURE_VERSION, name: typeof f.name === "string" ? f.name.slice(0, 80) : "fixture",
    createdAt: typeof f.createdAt === "number" ? f.createdAt : 0, entries,
    skipped: Array.isArray(f.skipped) ? f.skipped.filter((s): s is string => typeof s === "string").slice(0, 200) : [],
  };
}

/**
 * Replays a fixture. Identical requests (polling, retries) get their recorded responses in order and
 * then keep the last one. A request whose body differs from every recording falls back to the same
 * method and URL, because bodies often carry timestamps or ids.
 */
export class FixtureReplayer {
  private readonly served = new Map<string, number>();
  hits = 0;
  misses: string[] = [];

  constructor(private readonly fixture: Fixture) {}

  match(method: string, url: string, postData?: string | null): FixtureEntry | null {
    const m = method.toUpperCase();
    const u = normalizeUrl(url);
    const h = hashBody(postData);
    const same = this.fixture.entries.filter((e) => e.method === m && e.url === u);
    const exact = same.filter((e) => e.bodyHash === h);
    const pool = exact.length ? exact : same;
    if (!pool.length) {
      if (this.misses.length < 200) this.misses.push(`${m} ${u}`);
      return null;
    }
    const key = `${m} ${u} ${exact.length ? h : "*"}`;
    const n = this.served.get(key) ?? 0;
    this.served.set(key, n + 1);
    this.hits += 1;
    return pool[Math.min(n, pool.length - 1)]!;
  }
}

/** CDP Fetch.fulfillRequest wants headers as a list; a content type is always given. */
export function fulfillHeaders(e: FixtureEntry): Array<{ name: string; value: string }> {
  const headers = Object.entries(e.headers).map(([name, value]) => ({ name, value }));
  if (!e.headers["content-type"]) headers.push({ name: "content-type", value: e.mimeType || "application/octet-stream" });
  headers.push({ name: "x-deepti-fixture", value: "1" });
  return headers;
}
