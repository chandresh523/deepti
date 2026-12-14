import { createPublicKey, verify } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";

import { userDir } from "./userDir";

/**
 * Supporter licensing. The app, MCP bridge and the Glass (default) / Manga / Claw / Dada themes are free forever; a licence
 * unlocks the nine-theme Collector Pack (each with its own game) and a badge. Keys are Ed25519-signed offline: no account, no phone-home
 * by default. Client-side checks can always be bypassed by editing the app, so this is an honour system by design.
 *
 *   ABTP-1.<payload>.<signature>     issued with scripts/license-tool.mjs (private key stays with the seller)
 *   ABTP-DEV-<anything>              development key, accepted only when dev keys are allowed (unpackaged app / env)
 */
export const LICENSE_PUBLIC_KEY = "MCowBQYDK2VwAyEASUUhF/aNPmyjZ5WXBYri6FxasCqoJ9o/Y4g3D51QWDg=";
/** The paid Collector Pack: nine themes, each with its own New Tab game. Glass (the default), Manga, Claw and Dada stay free. */
export const PREMIUM_THEMES: readonly string[] = ["oryzo", "abduction", "aday", "atelier", "geode", "lenticular", "spec", "glyph", "atlas"];
/** The theme a request may actually get: Collector Pack themes fall back to Glass (the free default) without a licence. */
export const allowedTheme = (name: unknown, unlocked: boolean, locked: readonly string[] = PREMIUM_THEMES): unknown => (isPremiumTheme(name, locked) && !unlocked ? "glass" : name);
export const isPremiumTheme = (name: unknown, locked: readonly string[] = PREMIUM_THEMES): boolean => typeof name === "string" && locked.includes(name);

/**
 * Which build this is. "standard" is the public download: Glass (default), Manga and Claw are free, every other theme waits for a licence.
 * "beta" ships with every theme open and no key needed. Unset (development, tests) keeps the original split: Dada free, Collector Pack locked.
 * It is stamped into the packaged package.json by the build script, so one source tree makes both downloads.
 */
export type Edition = "standard" | "beta";
export const EDITION_LOCKED: Record<Edition, readonly string[]> = { standard: ["dada", ...PREMIUM_THEMES], beta: PREMIUM_THEMES };
export const lockedThemes = (edition?: Edition): readonly string[] => (edition ? EDITION_LOCKED[edition] : PREMIUM_THEMES);
export const readEdition = (value: unknown): Edition | undefined => (value === "standard" || value === "beta" ? value : undefined);

/** Donate links are opened in the system browser, so only https URLs on known donation hosts are accepted. */
const DONATE_HOSTS = ["polar.sh", "ko-fi.com", "razorpay.me", "rzp.io", "razorpay.com", "buymeacoffee.com", "github.com"];
export function cleanDonateUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== "https:" || u.username || u.password) return null;
    return DONATE_HOSTS.some((h) => u.hostname === h || u.hostname.endsWith(`.${h}`)) ? u.href : null;
  } catch {
    return null;
  }
}

export interface LicensePayload { v: 1; tier: "themepack"; sub: string; iat: number; exp?: number }
export type ParseResult =
  | { ok: true; kind: "signed" | "dev"; payload: LicensePayload }
  | { ok: false; error: string };

export interface ParseOptions { publicKey?: string; allowDev?: boolean; now?: number }

export function parseLicenseKey(raw: unknown, opts: ParseOptions = {}): ParseResult {
  const key = typeof raw === "string" ? raw.trim() : "";
  if (!key) return { ok: false, error: "Enter your licence key" };
  if (key.length > 1500) return { ok: false, error: "That does not look like a licence key" };
  const now = opts.now ?? Date.now();
  const dev = /^ABTP-DEV-([A-Za-z0-9_-]{4,40})$/u.exec(key);
  if (dev) {
    if (!opts.allowDev) return { ok: false, error: "Development keys only work in development builds" };
    return { ok: true, kind: "dev", payload: { v: 1, tier: "themepack", sub: `dev:${dev[1]}`, iat: now } };
  }
  const m = /^ABTP-1\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/u.exec(key);
  if (!m) return { ok: false, error: "Unrecognised licence key format" };
  try {
    const pub = createPublicKey({ key: Buffer.from(opts.publicKey ?? LICENSE_PUBLIC_KEY, "base64"), format: "der", type: "spki" });
    if (!verify(null, Buffer.from(m[1]), pub, Buffer.from(m[2], "base64url"))) return { ok: false, error: "Licence key signature is not valid" };
    const payload = JSON.parse(Buffer.from(m[1], "base64url").toString("utf8")) as LicensePayload;
    if (payload.v !== 1 || payload.tier !== "themepack" || typeof payload.sub !== "string" || !Number.isFinite(payload.iat)) throw new Error("shape");
    if (payload.exp !== undefined && (!Number.isFinite(payload.exp) || payload.exp < now)) return { ok: false, error: "This licence key has expired" };
    return { ok: true, kind: "signed", payload };
  } catch {
    return { ok: false, error: "Licence key could not be read" };
  }
}

export interface LicenseStatus {
  unlocked: boolean;
  kind: "signed" | "dev" | "beta" | null;
  holder: string | null;
  error: string | null;
  donateUrl: string | null;
  premiumThemes: string[];
}

interface Stored { key?: string; donateUrl?: string }

export class LicenseManager {
  private key: string | null = null;
  private stored: Stored = {};
  private result: ParseResult | null = null;

  constructor(
    private readonly file = path.join(userDir(), "license.json"),
    private readonly opts: { publicKey?: string; allowDev?: boolean; env?: Record<string, string | undefined>; now?: () => number; edition?: Edition } = {},
  ) {
    this.load();
  }

  private parse(key: string): ParseResult {
    return parseLicenseKey(key, { publicKey: this.opts.publicKey, allowDev: this.opts.allowDev ?? this.devAllowed(), now: this.opts.now?.() });
  }
  private devAllowed(): boolean {
    return (this.opts.env ?? process.env).AGENT_BROWSER_DEV_LICENSE === "1";
  }

  private load(): void {
    try {
      this.stored = JSON.parse(fs.readFileSync(this.file, "utf8")) as Stored;
      if (typeof this.stored.key === "string") {
        this.key = this.stored.key;
        this.result = this.parse(this.key); // re-verified offline on every start, never trusted from the file
      }
    } catch { /* no licence yet */ }
  }

  private save(): void {
    fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
    const tmp = `${this.file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(this.stored, null, 2)}\n`, { mode: 0o600 });
    fs.renameSync(tmp, this.file);
    if (process.platform !== "win32") fs.chmodSync(this.file, 0o600);
  }

  get unlocked(): boolean { return this.opts.edition === "beta" || this.result?.ok === true; }
  /** Themes that still need a licence in this edition (see Edition). */
  get locked(): readonly string[] { return lockedThemes(this.opts.edition); }

  donateUrl(): string | null {
    return cleanDonateUrl((this.opts.env ?? process.env).AGENT_BROWSER_DONATE_URL) ?? cleanDonateUrl(this.stored.donateUrl);
  }

  status(): LicenseStatus {
    const r = this.result;
    const beta = this.opts.edition === "beta";
    return {
      unlocked: beta || r?.ok === true,
      kind: beta ? "beta" : r?.ok ? r.kind : null,
      holder: beta ? "beta testers" : r?.ok ? r.payload.sub : null,
      error: r && !r.ok ? r.error : null,
      donateUrl: this.donateUrl(),
      premiumThemes: [...this.locked],
    };
  }

  activate(raw: unknown): LicenseStatus {
    const result = this.parse(typeof raw === "string" ? raw : "");
    if (!result.ok) throw new Error(result.error);
    this.key = String(raw).trim();
    this.result = result;
    this.stored = { ...this.stored, key: this.key };
    this.save();
    return this.status();
  }

  clear(): LicenseStatus {
    this.key = null;
    this.result = null;
    delete this.stored.key;
    this.save();
    return this.status();
  }
}
