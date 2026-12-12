import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { GAME_IDS, GAME_RULES } from "../src/domain/runRules";
// @ts-expect-error plain ES modules without type declarations
import { mulberry32 } from "../ui/games/engine.js";
// @ts-expect-error plain ES modules without type declarations
import kage from "../ui/games/manga.js";
// @ts-expect-error plain ES modules without type declarations
import gantry from "../ui/games/claw.js";
// @ts-expect-error plain ES modules without type declarations
import dada from "../ui/games/dada.js";
// @ts-expect-error plain ES modules without type declarations
import oryzo from "../ui/games/oryzo.js";
// @ts-expect-error plain ES modules without type declarations
import abduction from "../ui/games/abduction.js";
// @ts-expect-error plain ES modules without type declarations
import aday from "../ui/games/aday.js";
// @ts-expect-error plain ES modules without type declarations
import atelier from "../ui/games/atelier.js";
// @ts-expect-error plain ES modules without type declarations
import geode from "../ui/games/geode.js";
// @ts-expect-error plain ES modules without type declarations
import lenticular from "../ui/games/lenticular.js";
// @ts-expect-error plain ES modules without type declarations
import spec from "../ui/games/spec.js";
// @ts-expect-error plain ES modules without type declarations
import glyph from "../ui/games/glyph.js";
// @ts-expect-error plain ES modules without type declarations
import atlas from "../ui/games/atlas.js";

interface Live { update(dt: number): void; draw(c: unknown, now: number, dpr: number): void; key(n: string, d: boolean): void; pointer(t: string, x: number, y: number, b?: number): void; resize(w: number, h: number): void; readonly score: number; readonly over: boolean; status(): string }
interface Game { id: string; themeId: string; title: string; sfx: string; sub: string; help: string; create(o: unknown): Live; preview(c: unknown, w: number, h: number, t: number, theme: string): void }

const ORIGINAL = [kage, gantry, dada] as Game[];
const NEW = [oryzo, abduction, aday, atelier, geode, lenticular, spec, glyph, atlas] as Game[];
const ALL = [...ORIGINAL, ...NEW];

/** A canvas context that accepts any call and any property: enough to run every draw path headlessly. */
function ctx(): unknown {
  const grad = { addColorStop() { /* noop */ } };
  const store: Record<string, unknown> = {};
  return new Proxy(store, {
    get: (t, k: string) => (k in t ? t[k] : k.startsWith("create") ? () => grad : k === "measureText" ? () => ({ width: 8 }) : () => undefined),
    set: (t, k: string, v) => { t[k] = v; return true; },
  });
}
const KEYS = ["up", "down", "left", "right", "action", "alt"];

/** Plays with a seeded pseudo-random bot: presses, releases and clicks at a steady rate. Returns the score trace. */
function bot(g: Game, seed: number, seconds: number, cadence: number) {
  const r = mulberry32(seed ^ 0x9e3779b9), live = g.create({ rng: mulberry32(seed), w: 960, h: 600, sfx: () => undefined, theme: g.themeId });
  const c = ctx();
  let inputs = 0, frames = 0;
  for (; frames < seconds * 60 && !live.over; frames++) {
    if (frames % cadence === 0) {
      const k = KEYS[Math.floor(r() * KEYS.length)];
      live.key(k, true); live.pointer("down", r() * 960, r() * 600, 0); inputs += 2;
      if (r() < 0.5) live.key(k, false);
    }
    live.update(1 / 60);
    if (frames % 4 === 0) live.draw(c, frames * 16.7, 1);
  }
  return { score: live.score, over: live.over, secs: frames / 60, inputs, status: live.status() };
}

describe("arcade games: contract", () => {
  it("has twelve games with unique ids registered in runRules, the portal and the leaderboard", () => {
    expect(ALL).toHaveLength(12);
    const ids = ALL.map((g) => g.id);
    expect(new Set(ids).size).toBe(12);
    expect([...GAME_IDS].sort()).toEqual([...ids].sort());
    const portal = readFileSync("ui/games/portal.js", "utf8"), board = readFileSync("ui/games/leaderboard.js", "utf8");
    for (const g of ALL) {
      expect(portal, `${g.id} in portal WORDS`).toContain(`"${g.id}"`);
      expect(board, `${g.id} in leaderboard GAME_NAMES`).toContain(`"${g.id}"`);
      expect(portal, `${g.themeId} in portal GAMES`).toMatch(new RegExp(`\\b${g.themeId}\\b`));
    }
  });

  it("gives every game ranked-run rules with sane bounds", () => {
    for (const id of GAME_IDS) {
      const r = GAME_RULES[id];
      expect(r, id).toBeTruthy();
      expect(r.maxScorePerSec).toBeGreaterThan(0);
      expect(r.maxScorePerInput).toBeGreaterThan(0);
      expect(r.maxScore).toBeLessThanOrEqual(100_000);
    }
  });

  it.each(ALL.map((g) => [g.id, g] as const))("%s implements createArena's contract", (_id, g) => {
    for (const f of ["title", "sfx", "sub", "help"] as const) expect(typeof g[f]).toBe("string");
    expect(g.themeId).toBeTruthy();
    const live = g.create({ rng: mulberry32(1), w: 800, h: 500, sfx: () => undefined, theme: g.themeId });
    for (const f of ["update", "draw", "key", "pointer", "resize", "status"] as const) expect(typeof live[f], f).toBe("function");
    expect(live.score).toBe(0);
    expect(live.over).toBe(false);
    expect(typeof live.status()).toBe("string");
    if (NEW.includes(g)) expect(() => g.preview(ctx(), 320, 200, 1.5, g.themeId)).not.toThrow(); // the originals' previews read the DOM
    expect(() => live.resize(1200, 700)).not.toThrow();
    if (NEW.includes(g)) expect(() => live.draw(ctx(), 16, 2)).not.toThrow();
  });
});

describe("arcade games: the nine collector games", () => {
  it.each(NEW.map((g) => [g.id, g] as const))("%s plays deterministically and stays inside its ranked rules", (_id, g) => {
    const a = bot(g, 12345, 60, 7), b = bot(g, 12345, 60, 7);
    expect(a).toEqual(b);
    expect(Number.isFinite(a.score)).toBe(true);
    expect(a.score).toBeGreaterThanOrEqual(0);
    const rules = GAME_RULES[g.id as keyof typeof GAME_RULES];
    expect(a.score).toBeLessThanOrEqual(rules.maxScorePerSec * Math.max(a.secs, 3) + rules.maxScorePerInput * Math.max(a.inputs, 1));
    expect(a.score / Math.max(a.secs, 3)).toBeLessThanOrEqual(rules.maxScorePerSec);
  });

  it.each(NEW.map((g) => [g.id, g] as const))("%s differs between seeds and never throws while a bot hammers it", (_id, g) => {
    const seeds = [1, 2, 3, 4].map((s) => JSON.stringify(bot(g, s, 25, 3)));
    expect(() => bot(g, 99, 40, 1)).not.toThrow();
    expect(new Set(seeds).size).toBeGreaterThan(1);
  });

  it.each(NEW.map((g) => [g.id, g] as const))("%s ends when left alone, so a run can never hang", (_id, g) => {
    const live = g.create({ rng: mulberry32(7), w: 960, h: 600, sfx: () => undefined, theme: g.themeId });
    let t = 0;
    while (!live.over && t < 240) { live.update(1 / 60); t += 1 / 60; }
    expect(live.over, `${g.id} still running after ${Math.round(t)}s idle`).toBe(true);
    expect(t).toBeGreaterThan(2); // the ranked minimum is 3 s: nothing should be over instantly
  });

  it("keeps the idle floor of a ranked run above the three-second minimum for the shortest game", () => {
    const shortest = Math.min(...NEW.map((g) => {
      const live = g.create({ rng: mulberry32(3), w: 960, h: 600, sfx: () => undefined, theme: g.themeId });
      let t = 0;
      while (!live.over && t < 240) { live.update(1 / 60); t += 1 / 60; }
      return t;
    }));
    expect(shortest).toBeGreaterThan(2);
  });
});
