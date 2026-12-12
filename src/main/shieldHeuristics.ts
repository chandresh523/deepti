import * as fs from "node:fs";
import * as path from "node:path";
import { ESSENTIAL_THIRD_PARTIES } from "../domain/shieldRules";

/** Atomic private write: tmp file at 0600, then rename over the target. */
function writePrivate(file: string, text: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text, { mode: 0o600 });
  fs.renameSync(tmp, file);
  try { fs.chmodSync(file, 0o600); } catch { /* best effort on filesystems without modes */ }
}

function readJson(file: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(file, "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

const strings = (v: unknown, max: number): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.length > 0 && x.length < 260).slice(0, max) : [];

// ---------------------------------------------------------------------------------------------
// Privacy Badger-style learning
// ---------------------------------------------------------------------------------------------

interface Entry {
  /** First-party sites the tracker was seen on. Capped at the threshold: enough to decide, no browsing log. */
  sites: string[];
  /** Whether it ever set an identifier-looking cookie while third-party. */
  cookie: boolean;
  learnedAt?: number;
}

export const LEARN_THRESHOLD = 3;

export interface LearnedOptions {
  threshold?: number;
  now?: () => number;
}

/**
 * A third-party domain becomes a learned tracker once it has set an identifier cookie and has shown up on
 * `threshold` (3) distinct first-party sites. Loading across sites alone is not enough: that is how every CDN
 * and font host behaves, and blocking them would break pages. Per-site allowlists override a learned block.
 *
 * Stored in shield-learned.json (0600). Only domains are kept, never URLs, and a tracker's site list stops
 * growing once it is learned.
 */
export class LearnedTrackers {
  private entries = new Map<string, Entry>();
  private allow = new Map<string, Set<string>>();
  private dirty = false;
  private timer: NodeJS.Timeout | null = null;
  private readonly threshold: number;
  private readonly now: () => number;

  constructor(readonly file: string, opts: LearnedOptions = {}) {
    this.threshold = opts.threshold ?? LEARN_THRESHOLD;
    this.now = opts.now ?? Date.now;
    const raw = readJson(file);
    const trackers = raw.trackers && typeof raw.trackers === "object" ? (raw.trackers as Record<string, unknown>) : {};
    for (const [domain, value] of Object.entries(trackers).slice(0, 5000)) {
      const v = value as Partial<Entry> | null;
      if (!v || typeof v !== "object") continue;
      this.entries.set(domain, {
        sites: strings(v.sites, this.threshold),
        cookie: v.cookie === true,
        learnedAt: typeof v.learnedAt === "number" ? v.learnedAt : undefined,
      });
    }
    const allow = raw.allow && typeof raw.allow === "object" ? (raw.allow as Record<string, unknown>) : {};
    for (const [site, list] of Object.entries(allow).slice(0, 2000)) this.allow.set(site, new Set(strings(list, 200)));
  }

  /**
   * Records one third-party sighting. `cookie` is true when the response tried to set an identifier cookie.
   * Returns true the moment the domain becomes a learned tracker.
   */
  observe(tracker: string, site: string, cookie: boolean): boolean {
    if (!tracker || !site || tracker === site || ESSENTIAL_THIRD_PARTIES.has(tracker)) return false;
    let entry = this.entries.get(tracker);
    if (entry?.learnedAt) return false;
    if (!entry) {
      if (!cookie) return false; // not tracking-capable yet: do not even remember it
      entry = { sites: [], cookie: false };
      this.entries.set(tracker, entry);
    }
    let changed = false;
    if (cookie && !entry.cookie) { entry.cookie = true; changed = true; }
    if (entry.cookie && !entry.sites.includes(site) && entry.sites.length < this.threshold) { entry.sites.push(site); changed = true; }
    let learned = false;
    if (entry.cookie && entry.sites.length >= this.threshold) {
      entry.learnedAt = this.now();
      entry.sites = entry.sites.slice(0, this.threshold);
      learned = true;
      changed = true;
    }
    if (changed) this.touch();
    return learned;
  }

  isLearned(tracker: string): boolean {
    return this.entries.get(tracker)?.learnedAt !== undefined;
  }

  /** The decision used per request: learned, essential infrastructure excluded, and not allowed on this site. */
  isBlocked(tracker: string, site: string): boolean {
    return this.isLearned(tracker) && !ESSENTIAL_THIRD_PARTIES.has(tracker) && !this.isAllowed(site, tracker);
  }

  isAllowed(site: string, tracker: string): boolean {
    return this.allow.get(site)?.has(tracker) === true;
  }

  allowOn(site: string, tracker: string): void {
    if (!site || !tracker) return;
    const set = this.allow.get(site) ?? new Set<string>();
    if (set.size >= 200) return;
    set.add(tracker);
    this.allow.set(site, set);
    this.touch();
  }

  disallowOn(site: string, tracker: string): void {
    const set = this.allow.get(site);
    if (!set?.delete(tracker)) return;
    if (set.size === 0) this.allow.delete(site);
    this.touch();
  }

  learned(): string[] {
    return [...this.entries].filter(([, e]) => e.learnedAt !== undefined).map(([d]) => d).sort();
  }

  /** Forget everything learned (settings reset). */
  clear(): void {
    this.entries.clear();
    this.allow.clear();
    this.touch();
  }

  private touch(): void {
    this.dirty = true;
    if (this.timer) return;
    this.timer = setTimeout(() => { this.timer = null; this.flush(); }, 2000);
    this.timer.unref?.();
  }

  flush(): void {
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    if (!this.dirty) return;
    this.dirty = false;
    const trackers: Record<string, Entry> = {};
    for (const [d, e] of this.entries) trackers[d] = e;
    const allow: Record<string, string[]> = {};
    for (const [s, set] of this.allow) allow[s] = [...set].sort();
    try {
      writePrivate(this.file, JSON.stringify({ version: 1, trackers, allow }, null, 1));
    } catch (error) {
      console.error("shield: could not save learned trackers:", error);
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Settings: global switch, paused sites, local-dev overrides
// ---------------------------------------------------------------------------------------------

/**
 * shield.json (0600). Paused sites are browsing-related, so incognito pauses are kept in a separate in-memory
 * set and never written. Local overrides only ever hold localhost-style hosts.
 */
export class ShieldSettings {
  enabled = true;
  readonly paused = new Set<string>();
  readonly localOverrides = new Set<string>();
  /** Incognito-only, memory-only. */
  readonly incognitoPaused = new Set<string>();

  constructor(readonly file: string) {
    const raw = readJson(file);
    this.enabled = raw.enabled !== false;
    for (const s of strings(raw.pausedSites, 500)) this.paused.add(s);
    for (const s of strings(raw.localOverrides, 50)) this.localOverrides.add(s);
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
    this.save();
  }

  /** Returns true when the site is now paused. */
  togglePaused(site: string, incognito: boolean): boolean {
    const set = incognito ? this.incognitoPaused : this.paused;
    const now = !set.has(site);
    if (now) set.add(site); else set.delete(site);
    if (!incognito) this.save();
    return now;
  }

  /** Incognito tabs see both sets; normal tabs only ever see the persisted one. */
  isPaused(site: string, incognito: boolean): boolean {
    return this.paused.has(site) || (incognito && this.incognitoPaused.has(site));
  }

  /** Returns true when Shield is now on for that local host. */
  toggleLocal(key: string): boolean {
    const now = !this.localOverrides.has(key);
    if (now) this.localOverrides.add(key); else this.localOverrides.delete(key);
    this.save();
    return now;
  }

  private save(): void {
    try {
      writePrivate(this.file, JSON.stringify({
        version: 1, enabled: this.enabled, pausedSites: [...this.paused].sort(), localOverrides: [...this.localOverrides].sort(),
      }, null, 1));
    } catch (error) {
      console.error("shield: could not save settings:", error);
    }
  }
}
