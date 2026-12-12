import { describe, expect, it } from "vitest";
import {
  clampReferrer, emptyStats, isBypassedPage, isClientBlock, isLocalHostname, isThirdParty, isTrackingParam, localKey,
  looksLikeTrackingCookie, planRequest, recordBlock, resetStats, siteOf, stripTrackingParams, takeHeader, type ShieldSnapshot,
} from "../src/domain/shieldRules";

describe("stripTrackingParams", () => {
  it("removes the known tracking parameters and keeps everything else byte-for-byte", () => {
    const url = "https://shop.example/p?id=42&utm_source=news&utm_medium=email&fbclid=AbC&gclid=1&yclid=2&mc_cid=3&mc_eid=4&igshid=5&_hsenc=6&ref_src=tw&color=red%20blue&size=m#reviews";
    expect(stripTrackingParams(url)).toEqual({
      url: "https://shop.example/p?id=42&color=red%20blue&size=m#reviews",
      removed: ["utm_source", "utm_medium", "fbclid", "gclid", "yclid", "mc_cid", "mc_eid", "igshid", "_hsenc", "ref_src"],
    });
  });
  it("drops the ? when nothing is left and leaves clean URLs untouched", () => {
    expect(stripTrackingParams("https://a.example/x?utm_campaign=z").url).toBe("https://a.example/x");
    const clean = "https://a.example/x?q=a+b&page=2";
    expect(stripTrackingParams(clean)).toEqual({ url: clean, removed: [] });
  });
  it("matches case-insensitively, and never touches look-alike app params", () => {
    expect(stripTrackingParams("https://a.example/?UTM_Source=x&Gclid=1").url).toBe("https://a.example/");
    const app = "https://a.example/?utm=1&utmost=2&ref=home&ref_srcs=3&my_utm_source=4&source=5&fbclidx=6";
    expect(stripTrackingParams(app)).toEqual({ url: app, removed: [] });
  });
  it("keeps repeated and valueless app params in order", () => {
    expect(stripTrackingParams("https://a.example/?tag=a&utm_x=1&tag=b&flag&gclid").url).toBe("https://a.example/?tag=a&tag=b&flag");
  });
  it("only rewrites http(s) URLs", () => {
    for (const u of ["file:///tmp/a.html?utm_source=x", "about:blank", "data:text/html,?utm_source=x", "javascript:void(0)"]) expect(stripTrackingParams(u).url).toBe(u);
  });
  it("is idempotent", () => {
    const once = stripTrackingParams("https://a.example/?a=1&utm_source=x").url;
    expect(stripTrackingParams(once).removed).toEqual([]);
  });
  it("isTrackingParam decodes percent-encoded names", () => {
    expect(isTrackingParam("utm%5Fsource")).toBe(true);
    expect(isTrackingParam("%E0%A4%A")).toBe(false);
  });
});

describe("dev-safe bypass", () => {
  const none = new Set<string>();
  it.each(["http://localhost:3000/", "http://localhost/", "http://app.localhost:8080/", "http://127.0.0.1:4567/x", "http://127.9.9.9/", "http://[::1]:5173/", "about:blank", "file:///Users/me/index.html", "devtools://devtools/x", "data:text/html,hi", "chrome-extension://abc/p.html"])("bypasses %s", (u) => {
    expect(isBypassedPage(u, none)).toBe(true);
  });
  it.each(["https://example.com/", "http://example.com:3000/", "https://localhost.evil.example/", "http://127.0.0.1.evil.example/"])("shields %s", (u) => {
    expect(isBypassedPage(u, none)).toBe(false);
  });
  it("an explicit per-site override turns Shield on for exactly that local host:port", () => {
    const on = new Set(["localhost:3000"]);
    expect(isBypassedPage("http://localhost:3000/a", on)).toBe(false);
    expect(isBypassedPage("http://localhost:3001/a", on)).toBe(true);
    expect(isBypassedPage("http://127.0.0.1:3000/a", on)).toBe(true);
  });
  it("localKey / isLocalHostname", () => {
    expect(localKey("http://LocalHost:3000/x")).toBe("localhost:3000");
    expect(localKey("https://example.com/")).toBeNull();
    expect(isLocalHostname("[::1]")).toBe(true);
    expect(isLocalHostname("notlocalhost")).toBe(false);
  });
});

describe("clampReferrer", () => {
  it("cross-origin referrers shrink to the bare origin", () => {
    expect(clampReferrer("https://news.example/story?id=9#c", "https://cdn.other.example/a.js")).toBe("https://news.example/");
    expect(clampReferrer("https://a.example:8443/p?q=1", "https://a.example/x")).toBe("https://a.example:8443/");
  });
  it("same-origin referrers are untouched", () => {
    const ref = "https://a.example/page?x=1";
    expect(clampReferrer(ref, "https://a.example/other")).toBe(ref);
  });
  it("https to http downgrade sends nothing", () => {
    expect(clampReferrer("https://a.example/p", "http://b.example/")).toBeNull();
  });
  it("passes through missing and unparseable referrers", () => {
    expect(clampReferrer(undefined, "https://a.example/")).toBeUndefined();
    expect(clampReferrer("not a url", "https://a.example/")).toBe("not a url");
  });
});

describe("sites and third parties", () => {
  it("uses the registrable domain", () => {
    expect(siteOf("https://a.b.example.co.uk/x")).toBe("example.co.uk");
    expect(siteOf("http://localhost:3000")).toBe("localhost");
    expect(siteOf("http://127.0.0.1:4567/")).toBe("127.0.0.1");
  });
  it("subdomains are first party; other sites are third party", () => {
    expect(isThirdParty("https://static.example.com/a.js", "https://www.example.com/")).toBe(false);
    expect(isThirdParty("https://tracker.example.net/p.gif", "https://www.example.com/")).toBe(true);
  });
});

describe("headers", () => {
  it("takeHeader deletes case-insensitively and returns the value", () => {
    const h: Record<string, string | string[]> = { cookie: "a=1", Referer: "x" };
    expect(takeHeader(h, "Cookie")).toBe("a=1");
    expect(h).toEqual({ Referer: "x" });
    expect(takeHeader(h, "Cookie")).toBeUndefined();
  });
  it("tells identifier cookies from preference cookies", () => {
    expect(looksLikeTrackingCookie("uid=9f8a7b6c5d4e3f2a1b; Max-Age=31536000; Path=/")).toBe(true);
    expect(looksLikeTrackingCookie("consent=true; Path=/")).toBe(false);
    expect(looksLikeTrackingCookie("lang=en")).toBe(false);
    expect(looksLikeTrackingCookie("aaaaaaaaaaaaaaaa=1")).toBe(false);
  });
});

describe("planRequest", () => {
  const snap = (over: Partial<ShieldSnapshot> = {}): ShieldSnapshot => ({ enabled: true, paused: new Set<string>(), localOverrides: new Set<string>(), ...over });
  it("is active and classifies third parties on normal sites", () => {
    expect(planRequest("https://t.example.net/p", "https://www.example.com/", snap())).toEqual({ active: true, thirdParty: true });
    expect(planRequest("https://cdn.example.com/a.js", "https://www.example.com/", snap())).toEqual({ active: true, thirdParty: false });
  });
  it("does nothing when disabled, paused, or on a local dev page", () => {
    expect(planRequest("https://t.example.net/", "https://www.example.com/", snap({ enabled: false }))).toEqual({ active: false, why: "disabled" });
    expect(planRequest("https://t.example.net/", "https://www.example.com/", snap({ paused: new Set(["example.com"]) }))).toEqual({ active: false, why: "paused" });
    expect(planRequest("https://t.example.net/", "http://localhost:3000/", snap())).toEqual({ active: false, why: "bypass" });
  });
  it("never touches a local backend called from a public page", () => {
    expect(planRequest("http://localhost:8080/api", "https://www.example.com/", snap())).toEqual({ active: false, why: "bypass" });
  });
  it("local override makes Shield act on that dev page", () => {
    const s = snap({ localOverrides: new Set(["localhost:3000"]) });
    expect(planRequest("https://t.example.net/", "http://localhost:3000/", s)).toEqual({ active: true, thirdParty: true });
  });
  it("ignores non-web request schemes", () => {
    expect(planRequest("data:image/png;base64,AAAA", "https://www.example.com/", snap())).toEqual({ active: false, why: "bypass" });
  });
});

describe("stats", () => {
  it("counts by reason, tracks hosts, and resets", () => {
    const s = emptyStats();
    recordBlock(s, "filter", "https://ads.example.net/a.js");
    recordBlock(s, "filter", "https://ads.example.net/b.js");
    recordBlock(s, "learned", "https://px.example.org/p.gif");
    expect([s.filters, s.learned]).toEqual([2, 1]);
    expect(s.hosts.get("ads.example.net")).toEqual({ n: 2, reason: "filter" });
    resetStats(s);
    expect([s.filters, s.learned, s.hosts.size]).toEqual([0, 0, 0]);
  });
  it("bounds the host list", () => {
    const s = emptyStats();
    for (let i = 0; i < 200; i++) recordBlock(s, "filter", `https://h${i}.example.net/`);
    expect(s.hosts.size).toBe(60);
    expect(s.filters).toBe(200);
  });
  it("isClientBlock", () => {
    expect(isClientBlock("net::ERR_BLOCKED_BY_CLIENT")).toBe(true);
    expect(isClientBlock("net::ERR_CONNECTION_REFUSED")).toBe(false);
    expect(isClientBlock(undefined)).toBe(false);
  });
});
