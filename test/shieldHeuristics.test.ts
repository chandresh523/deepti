import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { LEARN_THRESHOLD, LearnedTrackers, ShieldSettings } from "../src/main/shieldHeuristics";

const scratch = (name: string) => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "ab-shield-")), "sub", name);
const mode = (f: string) => fs.statSync(f).mode & 0o777;

describe("LearnedTrackers (Privacy Badger-style)", () => {
  it("learns a tracker once it sets a cookie on 3 distinct first-party sites", () => {
    const t = new LearnedTrackers(scratch("learned.json"));
    expect(LEARN_THRESHOLD).toBe(3);
    expect(t.observe("px.tracker.net", "a.com", true)).toBe(false);
    expect(t.observe("px.tracker.net", "b.com", true)).toBe(false);
    expect(t.isBlocked("px.tracker.net", "c.com")).toBe(false);
    expect(t.observe("px.tracker.net", "c.com", true)).toBe(true);
    expect(t.isBlocked("px.tracker.net", "d.com")).toBe(true);
  });
  it("the same site again does not count twice", () => {
    const t = new LearnedTrackers(scratch("learned.json"));
    for (let i = 0; i < 10; i++) t.observe("px.tracker.net", "a.com", true);
    t.observe("px.tracker.net", "b.com", true);
    expect(t.isLearned("px.tracker.net")).toBe(false);
  });
  it("cookie-less cross-site hosts (fonts, CDNs) are never learned, however many sites use them", () => {
    const t = new LearnedTrackers(scratch("learned.json"));
    for (const site of ["a.com", "b.com", "c.com", "d.com", "e.com"]) t.observe("static.cdn.net", site, false);
    expect(t.isLearned("static.cdn.net")).toBe(false);
  });
  it("sightings before the first cookie do not count; sites after it do", () => {
    const t = new LearnedTrackers(scratch("learned.json"));
    t.observe("px.tracker.net", "a.com", false);
    t.observe("px.tracker.net", "b.com", false);
    expect(t.observe("px.tracker.net", "c.com", true)).toBe(false);
    t.observe("px.tracker.net", "d.com", false);
    expect(t.observe("px.tracker.net", "e.com", false)).toBe(true);
  });
  it("never learns essential infrastructure or the first party itself", () => {
    const t = new LearnedTrackers(scratch("learned.json"));
    for (const site of ["a.com", "b.com", "c.com", "d.com"]) { t.observe("cloudflare.com", site, true); t.observe("youtube.com", site, true); t.observe("a.com", "a.com", true); }
    expect(t.learned()).toEqual([]);
  });
  it("a per-site allowlist overrides a learned block for that site only", () => {
    const t = new LearnedTrackers(scratch("learned.json"));
    for (const site of ["a.com", "b.com", "c.com"]) t.observe("px.tracker.net", site, true);
    t.allowOn("shop.example", "px.tracker.net");
    expect(t.isBlocked("px.tracker.net", "shop.example")).toBe(false);
    expect(t.isBlocked("px.tracker.net", "news.example")).toBe(true);
    t.disallowOn("shop.example", "px.tracker.net");
    expect(t.isBlocked("px.tracker.net", "shop.example")).toBe(true);
  });
  it("persists to a 0600 file, survives a restart, and stores domains only", () => {
    const file = scratch("shield-learned.json");
    const t = new LearnedTrackers(file);
    for (const site of ["a.com", "b.com", "c.com"]) t.observe("px.tracker.net", site, true);
    t.allowOn("shop.example", "px.tracker.net");
    t.flush();
    if (process.platform !== "win32") expect(mode(file)).toBe(0o600);
    expect(fs.readdirSync(path.dirname(file)).filter((f) => f.endsWith(".tmp"))).toEqual([]);
    const text = fs.readFileSync(file, "utf8");
    expect(text).not.toMatch(/https?:\/\//u);
    const again = new LearnedTrackers(file);
    expect(again.isBlocked("px.tracker.net", "d.com")).toBe(true);
    expect(again.isBlocked("px.tracker.net", "shop.example")).toBe(false);
  });
  it("a learned tracker's site list stops growing", () => {
    const file = scratch("learned.json");
    const t = new LearnedTrackers(file);
    for (const site of ["a.com", "b.com", "c.com", "d.com", "e.com", "f.com"]) t.observe("px.tracker.net", site, true);
    t.flush();
    expect(JSON.parse(fs.readFileSync(file, "utf8")).trackers["px.tracker.net"].sites).toHaveLength(3);
  });
  it("recovers from a corrupt or hostile file", () => {
    const file = scratch("learned.json");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '{"trackers":{"x":5,"y":{"sites":[1,2],"cookie":"yes"}},"allow":{"s":"nope"}}');
    const t = new LearnedTrackers(file);
    expect(t.learned()).toEqual([]);
    fs.writeFileSync(file, "{not json");
    expect(new LearnedTrackers(file).learned()).toEqual([]);
  });
  it("honours a custom threshold", () => {
    const t = new LearnedTrackers(scratch("learned.json"), { threshold: 2 });
    t.observe("px.tracker.net", "a.com", true);
    expect(t.observe("px.tracker.net", "b.com", true)).toBe(true);
  });
});

describe("ShieldSettings", () => {
  it("defaults on, persists at 0600, and reloads", () => {
    const file = scratch("shield.json");
    const s = new ShieldSettings(file);
    expect(s.enabled).toBe(true);
    s.setEnabled(false);
    expect(s.togglePaused("example.com", false)).toBe(true);
    expect(s.toggleLocal("localhost:3000")).toBe(true);
    if (process.platform !== "win32") expect(mode(file)).toBe(0o600);
    const again = new ShieldSettings(file);
    expect(again.enabled).toBe(false);
    expect(again.isPaused("example.com", false)).toBe(true);
    expect(again.localOverrides.has("localhost:3000")).toBe(true);
    expect(again.togglePaused("example.com", false)).toBe(false);
  });
  it("incognito pauses are memory-only: never written, and invisible to normal tabs", () => {
    const file = scratch("shield.json");
    const s = new ShieldSettings(file);
    expect(s.togglePaused("secret-site.example", true)).toBe(true);
    expect(s.isPaused("secret-site.example", true)).toBe(true);
    expect(s.isPaused("secret-site.example", false)).toBe(false);
    expect(fs.existsSync(file)).toBe(false);
    s.setEnabled(true);
    expect(fs.readFileSync(file, "utf8")).not.toContain("secret-site");
  });
});
