import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import vm from "node:vm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  ipcMain: { handle: vi.fn() },
  webContents: { fromId: () => undefined },
  session: {},
  app: {},
}));

import { emptyStats, isAuthPopup, shieldTotal, stripTrackingParams } from "../src/domain/shieldRules";
import { cleanupKey, cleanupScript, CleanupPusher } from "../src/main/shieldCleanup";
import { Shield, type TabShieldHandle } from "../src/main/shield";

const NEWS = "https://news.example.com/story";
let dir: string;

function fakeContents(id: number) {
  const listeners = new Map<string, Set<(...a: never[]) => void>>();
  return {
    id,
    on(event: string, fn: (...a: never[]) => void) { (listeners.get(event) ?? listeners.set(event, new Set()).get(event)!).add(fn); },
    removeListener(event: string, fn: (...a: never[]) => void) { listeners.get(event)?.delete(fn); },
    count: (event: string) => listeners.get(event)?.size ?? 0,
  };
}

async function makeShield(filters: string): Promise<{ shield: Shield; handle: TabShieldHandle; incog: TabShieldHandle }> {
  fs.writeFileSync(path.join(dir, "shield-filters.txt"), filters);
  const shield = new Shield({ dir, env: { AGENT_BROWSER_SHIELD_LISTS: "off" } as NodeJS.ProcessEnv });
  await shield.init();
  const handle: TabShieldHandle = { stats: emptyStats(), incognito: false, changed: () => undefined };
  const incog: TabShieldHandle = { stats: emptyStats(), incognito: true, changed: () => undefined };
  shield.register(fakeContents(1) as never, handle);
  shield.register(fakeContents(2) as never, incog);
  return { shield, handle, incog };
}

beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), "ab-popup-")); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

describe("Shield.shouldBlockPopup", () => {
  it("denies a cross-site popup to a filter-listed ad host and records it for the popover", async () => {
    const { shield, handle } = await makeShield("||ads.example.net^\n");
    const v = shield.shouldBlockPopup("https://ads.example.net/click?id=7", NEWS, 1, false);
    expect(v).toMatchObject({ block: true, reason: "filter" });
    expect(handle.stats.popups).toBe(1);
    expect(handle.stats.hosts.get("ads.example.net")).toEqual({ n: 1, reason: "popup" });
    expect(shieldTotal(handle.stats)).toBe(1);
  });

  it("matches third-party rules the way a popup should, and ignores hosts the lists do not know", async () => {
    const { shield } = await makeShield("||tracker.example.org^$third-party\n");
    expect(shield.shouldBlockPopup("https://tracker.example.org/r", NEWS, 1, false).block).toBe(true);
    expect(shield.shouldBlockPopup("https://friendly.example.io/page", NEWS, 1, false).block).toBe(false);
  });

  it("never blocks a same-site popup, even when a rule would match it", async () => {
    const { shield } = await makeShield("||news.example.com^\n");
    expect(shield.shouldBlockPopup("https://news.example.com/other", NEWS, 1, false).block).toBe(false);
    expect(shield.shouldBlockPopup("https://static.example.com/x", NEWS, 1, false).block).toBe(false);
  });

  it("lets real sign-in popups through even when a list matches them", async () => {
    const { shield, handle } = await makeShield("||accounts.google.com^\n||github.com^\n||sso.thirdparty-idp.net^\n");
    expect(shield.shouldBlockPopup("https://accounts.google.com/o/oauth2/v2/auth?client_id=1", NEWS, 1, false, true).block).toBe(false);
    expect(shield.shouldBlockPopup("https://github.com/login/oauth/authorize?client_id=2", NEWS, 1, false, true).block).toBe(false);
    expect(shield.shouldBlockPopup("https://sso.thirdparty-idp.net/oauth/authorize", NEWS, 1, false, true).block).toBe(false);
    expect(handle.stats.popups).toBe(0);
  });

  it("an ad redirector cannot pass as a login: the path trick needs a real popup window", async () => {
    const { shield } = await makeShield("||adnet.example.net^\n");
    expect(shield.shouldBlockPopup("https://adnet.example.net/login?x=1", NEWS, 1, false, false).block).toBe(true);
    expect(isAuthPopup("https://adnet.example.net/login", false)).toBe(false);
    expect(isAuthPopup("https://idp.example.net/oauth/authorize", true)).toBe(true);
    expect(isAuthPopup("https://login.example.net/", true)).toBe(true);
    expect(isAuthPopup("https://login.example.net/", false)).toBe(false);
  });

  it("allowed popups come back with tracking parameters stripped and app parameters intact", async () => {
    const { shield, handle } = await makeShield("||ads.example.net^\n");
    const v = shield.shouldBlockPopup("https://partner.example.io/offer?id=9&utm_source=news&fbclid=abc", NEWS, 1, false);
    expect(v).toEqual({ block: false, url: "https://partner.example.io/offer?id=9" });
    expect(handle.stats.params).toBe(2);
    expect(stripTrackingParams("https://partner.example.io/offer?id=9").removed).toEqual([]);
  });

  it("does nothing on local dev pages unless the local override is on, when Shield is off, or when the site is paused", async () => {
    const { shield } = await makeShield("||ads.example.net^\n");
    const ad = "https://ads.example.net/c";
    expect(shield.shouldBlockPopup(ad, "http://localhost:3000/", 1, false).block).toBe(false);
    shield.settings.toggleLocal("localhost:3000");
    expect(shield.shouldBlockPopup(ad, "http://localhost:3000/", 1, false).block).toBe(true);
    shield.settings.togglePaused("example.com", false);
    expect(shield.shouldBlockPopup(ad, NEWS, 1, false).block).toBe(false);
    shield.settings.togglePaused("example.com", false);
    shield.setEnabled(false);
    expect(shield.shouldBlockPopup(ad, NEWS, 1, false).block).toBe(false);
  });

  it("learned trackers are refused too, until the user allows them on that site", async () => {
    const { shield } = await makeShield("");
    for (const site of ["a.com", "b.com", "c.com"]) shield.learned.observe("tracker.net", site, true);
    expect(shield.shouldBlockPopup("https://px.tracker.net/p", NEWS, 1, false)).toMatchObject({ block: true, reason: "learned" });
    shield.allowTracker(NEWS, "px.tracker.net");
    expect(shield.shouldBlockPopup("https://px.tracker.net/p", NEWS, 1, false).block).toBe(false);
  });

  it("an unreadable URL never throws and is let through", async () => {
    const { shield } = await makeShield("||ads.example.net^\n");
    expect(shield.shouldBlockPopup("not a url", NEWS, 1, false).block).toBe(false);
    expect(shield.shouldBlockPopup("about:blank", NEWS, 1, false).block).toBe(false);
  });
});

describe("incognito allowTracker isolation", () => {
  const learnedFile = () => path.join(dir, "shield-learned.json");

  it("never writes an incognito hostname to shield-learned.json", async () => {
    const { shield } = await makeShield("");
    for (const site of ["a.com", "b.com", "c.com"]) shield.learned.observe("tracker.net", site, true);
    shield.allowTracker("https://private-site.example.org/page", "px.tracker.net", true);
    shield.learned.flush();
    const text = fs.readFileSync(learnedFile(), "utf8");
    expect(text).not.toContain("private-site");
    expect(JSON.parse(text).allow).toEqual({});
  });

  it("an incognito allow works for that session only, and not in normal tabs", async () => {
    const { shield } = await makeShield("");
    for (const site of ["a.com", "b.com", "c.com"]) shield.learned.observe("tracker.net", site, true);
    const page = "https://private-site.example.org/page";
    shield.allowTracker(page, "px.tracker.net", true);
    expect(shield.shouldBlockPopup("https://px.tracker.net/p", page, 2, true).block).toBe(false);
    expect(shield.shouldBlockPopup("https://px.tracker.net/p", page, 1, false).block).toBe(true);
  });

  it("endIncognito forgets incognito allow-lists", async () => {
    const { shield } = await makeShield("");
    for (const site of ["a.com", "b.com", "c.com"]) shield.learned.observe("tracker.net", site, true);
    const page = "https://private-site.example.org/page";
    shield.allowTracker(page, "px.tracker.net", true);
    shield.endIncognito();
    expect(shield.shouldBlockPopup("https://px.tracker.net/p", page, 2, true).block).toBe(true);
  });

  it("a normal allow still persists, and status reflects incognito allows as allowed", async () => {
    const { shield, incog, handle } = await makeShield("");
    shield.allowTracker(NEWS, "px.tracker.net", false);
    shield.learned.flush();
    expect(JSON.parse(fs.readFileSync(learnedFile(), "utf8")).allow).toEqual({ "example.com": ["tracker.net"] });
    incog.stats.hosts.set("px.tracker.net", { n: 1, reason: "learned" });
    shield.allowTracker("https://private.example.org/", "px.tracker.net", true);
    expect(shield.status("https://private.example.org/", incog).top[0]?.allowed).toBe(true);
    expect(shield.status("https://private.example.org/", handle).top).toEqual([]);
  });

  it("resetLearned clears learned trackers and allow-lists on disk right away", async () => {
    const { shield } = await makeShield("");
    for (const site of ["a.com", "b.com", "c.com"]) shield.learned.observe("tracker.net", site, true);
    shield.allowTracker(NEWS, "px.tracker.net");
    shield.learned.flush();
    shield.allowTracker("https://private.example.org/", "px.tracker.net", true);
    shield.resetLearned();
    expect(shield.learned.learned()).toEqual([]);
    const saved = JSON.parse(fs.readFileSync(learnedFile(), "utf8"));
    expect(saved.trackers).toEqual({});
    expect(saved.allow).toEqual({});
    expect(shield.shouldBlockPopup("https://px.tracker.net/p", "https://private.example.org/", 2, true).block).toBe(false);
  });
});

describe("Shield tab lifecycle", () => {
  it("register/unregister attach and remove exactly the page listeners it added", async () => {
    const { shield } = await makeShield("");
    const c = fakeContents(9);
    shield.register(c as never, { stats: emptyStats(), incognito: false, changed: () => undefined });
    expect([c.count("did-start-navigation"), c.count("dom-ready"), c.count("did-frame-finish-load")]).toEqual([1, 1, 1]);
    shield.unregister(c as never);
    expect([c.count("did-start-navigation"), c.count("dom-ready"), c.count("did-frame-finish-load")]).toEqual([0, 0, 0]);
  });
});

describe("cosmetic cleanup", () => {
  it("keys blocked URLs by origin + path so a changing query still matches", () => {
    expect(cleanupKey("https://ads.example.net/banner.png?cb=123#x")).toBe("https://ads.example.net/banner.png");
    expect(cleanupKey("garbage")).toBe("garbage");
  });

  it("generates a script that is valid JavaScript and carries the keys, without leaking raw queries", () => {
    const script = cleanupScript(["https://ads.example.net/banner.png?secret=1", 'https://x.example/"quote']);
    expect(() => new vm.Script(script)).not.toThrow();
    expect(script).toContain("https://ads.example.net/banner.png");
    expect(script).not.toContain("secret=1");
  });

  it("pushes the blocked URLs into every frame once, debounced, and stops after forget()", () => {
    vi.useFakeTimers();
    try {
      const ran: string[] = [];
      const frames = [{ executeJavaScript: (c: string) => { ran.push(`main:${c.includes("banner.png")}`); return Promise.resolve(); } },
        { executeJavaScript: (c: string) => { ran.push(`sub:${c.includes("banner.png")}`); return Promise.resolve(); } }];
      const contents = { isDestroyed: () => false, mainFrame: { framesInSubtree: frames } };
      const pusher = new CleanupPusher(() => contents as never);
      pusher.push(5, "https://ads.example.net/banner.png?a=1");
      pusher.push(5, "https://ads.example.net/banner.png?a=2");
      expect(ran).toEqual([]);
      vi.advanceTimersByTime(200);
      expect(ran).toEqual(["main:true", "sub:true"]);
      pusher.forget(5);
      pusher.replay(5);
      vi.advanceTimersByTime(500);
      expect(ran).toHaveLength(2);
    } finally { vi.useRealTimers(); }
  });

  it("skips destroyed pages without throwing", () => {
    vi.useFakeTimers();
    try {
      const pusher = new CleanupPusher(() => ({ isDestroyed: () => true, mainFrame: { framesInSubtree: [] } }) as never);
      pusher.push(1, "https://a.example/x.png");
      expect(() => vi.advanceTimersByTime(300)).not.toThrow();
    } finally { vi.useRealTimers(); }
  });
});
