import { parse } from "tldts-experimental";

/**
 * Pure Privacy Shield rules: no Electron, no disk. Everything here is unit-tested; the Electron glue in
 * src/main/shield.ts only wires these decisions into session.webRequest.
 */

/** Query parameters that only exist to follow you around. Anything not on this list is left alone. */
const TRACKING_EXACT = new Set(["fbclid", "gclid", "yclid", "mc_cid", "mc_eid", "igshid", "_hsenc", "ref_src"]);

export function isTrackingParam(name: string): boolean {
  let key = name;
  try { key = decodeURIComponent(name); } catch { /* keep the raw name */ }
  key = key.toLowerCase();
  return key.startsWith("utm_") || TRACKING_EXACT.has(key);
}

const isWeb = (url: string): boolean => /^https?:\/\//iu.test(url);

/**
 * Removes tracking parameters from a navigation URL. Works on the raw query string so every other
 * parameter keeps its exact original encoding, order and repetition, and the #fragment is untouched.
 */
export function stripTrackingParams(rawUrl: string): { url: string; removed: string[] } {
  if (!isWeb(rawUrl)) return { url: rawUrl, removed: [] };
  const hashAt = rawUrl.indexOf("#");
  const hash = hashAt >= 0 ? rawUrl.slice(hashAt) : "";
  const beforeHash = hashAt >= 0 ? rawUrl.slice(0, hashAt) : rawUrl;
  const qAt = beforeHash.indexOf("?");
  if (qAt < 0) return { url: rawUrl, removed: [] };
  const base = beforeHash.slice(0, qAt);
  const kept: string[] = [];
  const removed: string[] = [];
  for (const pair of beforeHash.slice(qAt + 1).split("&")) {
    if (pair === "") continue;
    const eq = pair.indexOf("=");
    const name = eq < 0 ? pair : pair.slice(0, eq);
    if (isTrackingParam(name)) removed.push(name);
    else kept.push(pair);
  }
  if (removed.length === 0) return { url: rawUrl, removed };
  return { url: base + (kept.length ? `?${kept.join("&")}` : "") + hash, removed };
}

// ---- dev-safe bypass --------------------------------------------------------------------------

export function isLocalHostname(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/gu, "");
  return h === "localhost" || h.endsWith(".localhost") || h === "::1" || /^127(\.\d{1,3}){3}$/u.test(h);
}

function parseUrl(url: string): URL | null {
  try { return new URL(url); } catch { return null; }
}

/** `host[:port]` key used for the "test Shield on this local site" override. */
export function localKey(url: string): string | null {
  const u = parseUrl(url);
  return u && isWeb(url) && isLocalHostname(u.hostname) ? u.host.toLowerCase() : null;
}

/** True for pages Shield never touches: about:, file:, devtools:, data: and local dev servers (unless overridden). */
export function isBypassedPage(url: string, overrides: { has(key: string): boolean }): boolean {
  if (!isWeb(url)) return true;
  const key = localKey(url);
  return key !== null && !overrides.has(key);
}

// ---- sites / third parties -------------------------------------------------------------------

const siteCache = new Map<string, string>();

/** Registrable domain (eTLD+1); falls back to the hostname for IPs, localhost and unparseable input. */
export function siteOf(url: string): string {
  const hit = siteCache.get(url);
  if (hit !== undefined) return hit;
  const parsed = parse(url);
  const site = (parsed.domain || parsed.hostname || "").toLowerCase();
  if (siteCache.size > 2000) siteCache.clear();
  siteCache.set(url, site);
  return site;
}

export function isThirdParty(requestUrl: string, firstPartyUrl: string): boolean {
  const a = siteOf(requestUrl);
  const b = siteOf(firstPartyUrl);
  return a !== "" && b !== "" && a !== b;
}

/**
 * Infrastructure that sets cookies across many sites for non-tracking reasons (CDNs, payment, video
 * players, captchas). The learner never blocks these outright; their cookies are still stripped when
 * third-party.
 */
export const ESSENTIAL_THIRD_PARTIES: ReadonlySet<string> = new Set([
  "cloudflare.com", "jsdelivr.net", "unpkg.com", "cdnjs.com", "bootstrapcdn.com", "jquery.com",
  "googleapis.com", "gstatic.com", "google.com", "stripe.com", "stripe.network", "paypal.com",
  "hcaptcha.com", "recaptcha.net", "youtube.com", "youtube-nocookie.com", "ytimg.com", "vimeo.com",
  "github.com", "githubusercontent.com", "githubassets.com",
]);

// ---- headers ----------------------------------------------------------------------------------

/** Chrome-style referrer policy: cross-origin requests only see the origin; https->http sends nothing. */
export function clampReferrer(referer: string | undefined, requestUrl: string): string | null | undefined {
  if (!referer) return referer;
  const from = parseUrl(referer);
  const to = parseUrl(requestUrl);
  if (!from || !to || !/^https?:$/u.test(from.protocol)) return referer;
  if (from.origin === to.origin) return referer;
  if (from.protocol === "https:" && to.protocol === "http:") return null;
  return `${from.origin}/`;
}

export type Headers = Record<string, string | string[]>;

/** Deletes a header case-insensitively. Returns the removed value(s), or undefined. */
export function takeHeader(headers: Headers, name: string): string | string[] | undefined {
  const lower = name.toLowerCase();
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === lower) {
      const value = headers[key];
      delete headers[key];
      return value;
    }
  }
  return undefined;
}

/** Looks like an identifier (long, varied value), not a "consent=true" style preference cookie. */
export function looksLikeTrackingCookie(setCookie: string): boolean {
  const first = setCookie.split(";")[0] ?? "";
  const eq = first.indexOf("=");
  if (eq < 0) return false;
  const value = first.slice(eq + 1).trim();
  return value.length >= 10 && new Set(value).size >= 6;
}

// ---- request planning -----------------------------------------------------------------------

export interface ShieldSnapshot {
  enabled: boolean;
  /** Sites (registrable domains) where Shield is paused. */
  paused: { has(site: string): boolean };
  /** Local dev hosts the user explicitly turned Shield on for. */
  localOverrides: { has(key: string): boolean };
}

export type Plan =
  | { active: false; why: "disabled" | "bypass" | "paused" }
  | { active: true; thirdParty: boolean };

/** Decides whether Shield acts on a request, and whether it counts as third-party. */
export function planRequest(requestUrl: string, firstPartyUrl: string, s: ShieldSnapshot): Plan {
  if (!s.enabled) return { active: false, why: "disabled" };
  if (isBypassedPage(firstPartyUrl, s.localOverrides) || !isWeb(requestUrl)) return { active: false, why: "bypass" };
  // A local API called from a public page is the developer's own backend: never touch it.
  if (localKey(requestUrl) !== null && !s.localOverrides.has(localKey(requestUrl) ?? "")) return { active: false, why: "bypass" };
  if (s.paused.has(siteOf(firstPartyUrl))) return { active: false, why: "paused" };
  return { active: true, thirdParty: isThirdParty(requestUrl, firstPartyUrl) };
}

// ---- bookkeeping ------------------------------------------------------------------------------

export type ShieldReason = "filter" | "learned" | "popup";

export interface ShieldStats {
  filters: number;
  learned: number;
  params: number;
  cookies: number;
  referrers: number;
  /** Popups / popunders / ad tabs denied before they opened. */
  popups: number;
  /** host -> {n, reason} of what was blocked on this page (bounded). */
  hosts: Map<string, { n: number; reason: ShieldReason }>;
}

export function emptyStats(): ShieldStats {
  return { filters: 0, learned: 0, params: 0, cookies: 0, referrers: 0, popups: 0, hosts: new Map() };
}

export function resetStats(s: ShieldStats): void {
  s.filters = 0; s.learned = 0; s.params = 0; s.cookies = 0; s.referrers = 0; s.popups = 0; s.hosts.clear();
}

export function recordBlock(s: ShieldStats, reason: ShieldReason, requestUrl: string): void {
  if (reason === "filter") s.filters += 1; else if (reason === "learned") s.learned += 1; else s.popups += 1;
  const host = parseUrl(requestUrl)?.hostname ?? "";
  if (!host) return;
  const hit = s.hosts.get(host);
  if (hit) hit.n += 1;
  else if (s.hosts.size < 60) s.hosts.set(host, { n: 1, reason });
}

/** A request the browser reports as "blocked by client" is only a Shield block if Shield actually did it. */
export function isClientBlock(errorText: string | undefined): boolean {
  return /ERR_BLOCKED_BY_CLIENT/u.test(errorText ?? "");
}

/** Everything Shield kept off this page: list blocks + learned blocks + denied popups (what the toolbar counts). */
export const shieldTotal = (s: Pick<ShieldStats, "filters" | "learned" | "popups">): number => s.filters + s.learned + s.popups;

// ---- popups -----------------------------------------------------------------------------------

/** Sites whose popups are sign-in / payment / consent flows. Never blocked, never second-guessed by a list. */
const AUTH_SITES: ReadonlySet<string> = new Set([
  "google.com", "apple.com", "microsoftonline.com", "microsoft.com", "live.com", "github.com", "gitlab.com",
  "bitbucket.org", "atlassian.com", "facebook.com", "twitter.com", "x.com", "discord.com", "slack.com", "linkedin.com",
  "auth0.com", "okta.com", "oktapreview.com", "onelogin.com", "duosecurity.com", "stripe.com", "paypal.com", "hcaptcha.com",
]);
const AUTH_HOST = /^(accounts|login|auth|sso|signin|id|oauth|idp)\./u;
const AUTH_PATH = /\/(oauth2?|authorize|authenticate|signin|sign-in|login|log-in|sso|saml|openid|consent)(\/|$|\?)/u;

/**
 * A real sign-in popup. Known identity/payment sites always qualify; for anyone else the host or path has
 * to look like a login AND the page must have asked for a real window (window.open with features), so an
 * ad redirector cannot pass itself off as one with a pretty path.
 */
export function isAuthPopup(url: string, hasFeatures: boolean): boolean {
  const u = parseUrl(url);
  if (!u || !/^https?:$/u.test(u.protocol)) return false;
  const site = siteOf(url);
  if (AUTH_SITES.has(site) || ESSENTIAL_THIRD_PARTIES.has(site)) return true;
  return hasFeatures && (AUTH_HOST.test(u.hostname) || AUTH_PATH.test(u.pathname));
}

export interface PopupDecision {
  block: boolean;
  /** What to open when allowed: the target with tracking parameters removed. */
  url: string;
  reason?: ShieldReason;
}
