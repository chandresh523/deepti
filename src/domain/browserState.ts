/**
 * Browser state snapshots: the part of a tab that, together with a code checkpoint, decides what the app
 * shows. Cookies for the page's site, localStorage and sessionStorage of its origin, the URL and (for
 * reference only, never replayed) the DOM. Pure logic: validation, limits and the restore plan. The
 * Electron side lives in src/main/browserState.ts.
 */

export const STATE_VERSION = 1;

export const STATE_LIMITS = {
  cookies: 300,
  storageKeys: 1000,
  keyChars: 1024,
  valueChars: 256 * 1024,
  domChars: 2 * 1024 * 1024,
} as const;

export type SameSite = "unspecified" | "no_restriction" | "lax" | "strict";

export interface CookieRecord {
  name: string;
  value: string;
  domain: string;
  path: string;
  secure: boolean;
  httpOnly: boolean;
  sameSite: SameSite;
  /** Seconds since the epoch; absent for session cookies. */
  expirationDate?: number;
}

export interface BrowserState {
  version: typeof STATE_VERSION;
  url: string;
  origin: string;
  capturedAt: number;
  cookies: CookieRecord[];
  localStorage: Record<string, string>;
  sessionStorage: Record<string, string>;
  scrollY: number;
  /** Reference copy of the page for diffing and bug reports. Restores never write it back. */
  dom: string | null;
  /** What was cut to stay inside STATE_LIMITS. */
  truncated: string[];
}

const SAME_SITE: readonly SameSite[] = ["unspecified", "no_restriction", "lax", "strict"];
const CHECKPOINT_ID = /^\d{17}-[0-9a-f]{4}$/u;
const FLOW_STEP_ID = /^[\w.-]{1,80}$/u;

/** Only real web pages have state worth saving: http(s), never file:, data:, about: or chrome pages. */
export function webOrigin(raw: string): string | null {
  try {
    const url = new URL(raw);
    return url.protocol === "http:" || url.protocol === "https:" ? url.origin : null;
  } catch {
    return null;
  }
}

const str = (v: unknown, max: number): string | null => (typeof v === "string" && v.length <= max ? v : null);

function cleanCookie(raw: unknown): CookieRecord | null {
  if (!raw || typeof raw !== "object") return null;
  const c = raw as Record<string, unknown>;
  const name = str(c.name, STATE_LIMITS.keyChars);
  const value = str(c.value, STATE_LIMITS.valueChars);
  const domain = str(c.domain, 255);
  if (name === null || value === null || !domain || /[\s/]/u.test(domain)) return null;
  const path = str(c.path, 1024) || "/";
  const sameSite = SAME_SITE.includes(c.sameSite as SameSite) ? (c.sameSite as SameSite) : "unspecified";
  const cookie: CookieRecord = {
    name, value, domain, path: path.startsWith("/") ? path : "/",
    secure: c.secure === true, httpOnly: c.httpOnly === true, sameSite,
  };
  if (typeof c.expirationDate === "number" && Number.isFinite(c.expirationDate)) cookie.expirationDate = c.expirationDate;
  return cookie;
}

function cleanStorage(raw: unknown, label: string, truncated: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw || typeof raw !== "object") return out;
  let count = 0;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (count >= STATE_LIMITS.storageKeys) { truncated.push(`${label}: more than ${STATE_LIMITS.storageKeys} keys`); break; }
    if (k.length > STATE_LIMITS.keyChars || typeof v !== "string") continue;
    if (v.length > STATE_LIMITS.valueChars) { truncated.push(`${label}: ${k.slice(0, 60)} too large`); continue; }
    out[k] = v;
    count += 1;
  }
  return out;
}

/** Validates a snapshot from the page or from disk. Throws when it is not a usable web-page state. */
export function sanitizeState(raw: unknown): BrowserState {
  if (!raw || typeof raw !== "object") throw new Error("Not a browser state snapshot");
  const s = raw as Record<string, unknown>;
  const url = typeof s.url === "string" ? s.url : "";
  const origin = webOrigin(url);
  if (!origin) throw new Error("Browser state is only kept for http(s) pages");
  const truncated: string[] = Array.isArray(s.truncated) ? s.truncated.filter((t): t is string => typeof t === "string").slice(0, 20) : [];
  const rawCookies = Array.isArray(s.cookies) ? s.cookies : [];
  if (rawCookies.length > STATE_LIMITS.cookies) truncated.push(`cookies: more than ${STATE_LIMITS.cookies}`);
  const cookies = rawCookies.slice(0, STATE_LIMITS.cookies).map(cleanCookie).filter((c): c is CookieRecord => c !== null);
  let dom = typeof s.dom === "string" ? s.dom : null;
  if (dom && dom.length > STATE_LIMITS.domChars) {
    dom = dom.slice(0, STATE_LIMITS.domChars);
    truncated.push("dom: cut to 2 MB");
  }
  return {
    version: STATE_VERSION,
    url,
    origin,
    capturedAt: typeof s.capturedAt === "number" && Number.isFinite(s.capturedAt) ? s.capturedAt : Date.now(),
    cookies,
    localStorage: cleanStorage(s.localStorage, "localStorage", truncated),
    sessionStorage: cleanStorage(s.sessionStorage, "sessionStorage", truncated),
    scrollY: typeof s.scrollY === "number" && Number.isFinite(s.scrollY) ? Math.max(0, s.scrollY) : 0,
    dom,
    truncated: [...new Set(truncated)],
  };
}

/** The URL Electron's cookies.set needs for a stored cookie. */
export function cookieUrl(c: Pick<CookieRecord, "domain" | "path" | "secure">): string {
  const host = c.domain.replace(/^\./u, "");
  return `${c.secure ? "https" : "http"}://${host}${c.path || "/"}`;
}

const cookieKey = (c: Pick<CookieRecord, "name" | "domain" | "path">): string => `${c.name}\u0000${c.domain.replace(/^\./u, "")}\u0000${c.path}`;

/** Cookies present now but not in the snapshot: they are removed so the rewind is exact. */
export function cookiesToRemove(current: CookieRecord[], snapshot: CookieRecord[]): CookieRecord[] {
  const keep = new Set(snapshot.map(cookieKey));
  return current.filter((c) => !keep.has(cookieKey(c)));
}

/**
 * Runs in the page before any of its own scripts (Page.addScriptToEvaluateOnNewDocument), only on the
 * snapshot's origin and only once, so the app boots with the saved storage instead of whatever it had.
 */
export function storageSeedScript(state: Pick<BrowserState, "origin" | "localStorage" | "sessionStorage">, nonce: string): string {
  const payload = JSON.stringify({ origin: state.origin, local: state.localStorage, session: state.sessionStorage, nonce });
  return `(() => {
  const s = ${payload};
  if (location.origin !== s.origin || window.top !== window) return;
  try {
    if (sessionStorage.getItem("__deeptiSeed") === s.nonce) return;
    localStorage.clear();
    for (const [k, v] of Object.entries(s.local)) localStorage.setItem(k, v);
    sessionStorage.clear();
    for (const [k, v] of Object.entries(s.session)) sessionStorage.setItem(k, v);
    sessionStorage.setItem("__deeptiSeed", s.nonce);
  } catch {}
})();`;
}

/** Page-side reader. Returns JSON so nothing page-controlled crosses as live objects. */
export const STORAGE_READ_SCRIPT = `(() => {
  const read = (store) => { const out = {}; try { for (let i = 0; i < store.length; i++) { const k = store.key(i); if (k !== null && k !== "__deeptiSeed") out[k] = store.getItem(k) ?? ""; } } catch {} return out; };
  return JSON.stringify({ url: location.href, localStorage: read(localStorage), sessionStorage: read(sessionStorage), scrollY: window.scrollY || 0 });
})()`;

export const DOM_READ_SCRIPT = `document.documentElement ? document.documentElement.outerHTML.slice(0, ${STATE_LIMITS.domChars + 1}) : ""`;

export function isCheckpointId(id: unknown): boolean {
  return typeof id === "string" && CHECKPOINT_ID.test(id);
}

export function isFlowStepId(id: unknown): boolean {
  return typeof id === "string" && FLOW_STEP_ID.test(id);
}

export function summarizeState(s: BrowserState): string {
  const ls = Object.keys(s.localStorage).length;
  const ss = Object.keys(s.sessionStorage).length;
  return `${s.origin}: ${s.cookies.length} cookie${s.cookies.length === 1 ? "" : "s"}, ${ls} localStorage and ${ss} sessionStorage key${ls + ss === 1 ? "" : "s"}`;
}
