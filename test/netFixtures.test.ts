import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import {
  addExchange, emptyFixture, FIXTURE_LIMITS, FixtureReplayer, fulfillHeaders, hashBody, normalizeUrl, parseFixture, SCRUBBED, scrubBody, scrubHeaders,
} from "../src/domain/netFixtures";
import { FixtureStore } from "../src/main/networkMock";

const json = (v: unknown) => Buffer.from(JSON.stringify(v));
const ex = (over: Partial<Parameters<typeof addExchange>[1]> = {}) => ({
  method: "GET", url: "http://localhost:3000/api/items?b=2&a=1&_=123", status: 200,
  headers: { "content-type": "application/json", "set-cookie": "sid=1", "x-request-id": "r1" }, mimeType: "application/json",
  body: json({ items: [1, 2] }), ...over,
});

describe("normalizeUrl", () => {
  it("sorts the query, drops cache-busters and fragments", () => {
    expect(normalizeUrl("http://localhost:3000/api?b=2&a=1&_=99&ts=5#x")).toBe("http://localhost:3000/api?a=1&b=2");
  });
  it("masks credential-looking parameters", () => {
    expect(normalizeUrl("https://api.test/x?token=abc&page=2")).toContain("token=[redacted]");
  });
});

describe("scrubbing", () => {
  it("replaces token-like JSON fields and keeps the shape", () => {
    const out = JSON.parse(scrubBody(json({ access_token: "s3cret", user: { name: "a", password: "p" }, list: [{ apiKey: "k" }], count: 2 }), "application/json").toString());
    expect(out).toEqual({ access_token: SCRUBBED, user: { name: "a", password: SCRUBBED }, list: [{ apiKey: SCRUBBED }], count: 2 });
  });
  it("masks bearer tokens and JWTs in text", () => {
    const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U";
    const out = scrubBody(Buffer.from(`Authorization: Bearer abcdefghijkl ${jwt}`), "text/plain").toString();
    expect(out).not.toContain("abcdefghijkl");
    expect(out).not.toContain(jwt);
  });
  it("leaves binary bodies alone", () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
    expect(scrubBody(png, "image/png")).toEqual(png);
  });
  it("drops cookies, auth and volatile headers", () => {
    expect(scrubHeaders({ "Set-Cookie": "a", "Content-Type": "x", "X-Auth-Token": "t", Date: "d", "Cache-Control": "no-store" }))
      .toEqual({ "content-type": "x", "cache-control": "no-store" });
  });
});

describe("addExchange", () => {
  it("stores a scrubbed, normalized entry", () => {
    const fx = emptyFixture("login");
    addExchange(fx, ex({ postData: "q=1" }));
    expect(fx.entries).toHaveLength(1);
    const e = fx.entries[0]!;
    expect(e.url).toBe("http://localhost:3000/api/items?a=1&b=2");
    expect(e.headers["set-cookie"]).toBeUndefined();
    expect(e.bodyHash).toBe(hashBody("q=1"));
    expect(JSON.parse(Buffer.from(e.body, "base64").toString())).toEqual({ items: [1, 2] });
  });
  it("skips oversized bodies and full fixtures with a reason", () => {
    const fx = emptyFixture("x");
    addExchange(fx, ex({ body: Buffer.alloc(FIXTURE_LIMITS.bodyBytes + 1) }));
    expect(fx.entries).toHaveLength(0);
    expect(fx.skipped[0]).toMatch(/too large/);
  });
});

describe("FixtureReplayer", () => {
  const fx = emptyFixture("poll");
  addExchange(fx, ex({ url: "http://localhost:3000/api/status", body: json({ n: 1 }) }));
  addExchange(fx, ex({ url: "http://localhost:3000/api/status", body: json({ n: 2 }) }));
  addExchange(fx, ex({ method: "POST", url: "http://localhost:3000/api/save", postData: '{"a":1}', body: json({ saved: "a" }) }));
  addExchange(fx, ex({ method: "POST", url: "http://localhost:3000/api/save", postData: '{"a":2}', body: json({ saved: "b" }) }));
  const body = (e: { body: string } | null) => (e ? JSON.parse(Buffer.from(e.body, "base64").toString()) : null);

  it("serves repeated requests in order, then keeps the last", () => {
    const r = new FixtureReplayer(fx);
    expect(body(r.match("GET", "http://localhost:3000/api/status?_=1"))).toEqual({ n: 1 });
    expect(body(r.match("GET", "http://localhost:3000/api/status?_=2"))).toEqual({ n: 2 });
    expect(body(r.match("GET", "http://localhost:3000/api/status"))).toEqual({ n: 2 });
  });
  it("matches by body first, then falls back to method and URL", () => {
    const r = new FixtureReplayer(fx);
    expect(body(r.match("POST", "http://localhost:3000/api/save", '{"a":2}'))).toEqual({ saved: "b" });
    expect(body(r.match("POST", "http://localhost:3000/api/save", '{"a":99}'))).toEqual({ saved: "a" });
  });
  it("reports misses", () => {
    const r = new FixtureReplayer(fx);
    expect(r.match("DELETE", "http://localhost:3000/api/save")).toBeNull();
    expect(r.misses).toEqual(["DELETE http://localhost:3000/api/save"]);
  });
  it("always sends a content type and a fixture marker", () => {
    const h = fulfillHeaders({ ...fx.entries[0]!, headers: {} });
    expect(h).toContainEqual({ name: "content-type", value: "application/json" });
    expect(h).toContainEqual({ name: "x-deepti-fixture", value: "1" });
  });
});

describe("parseFixture and FixtureStore", () => {
  it("rejects junk and keeps only valid entries", () => {
    expect(() => parseFixture({ version: 2, entries: [] })).toThrow(/version/);
    const f = parseFixture({ version: 1, name: "n", entries: [{ method: "get", url: "u", body: "", status: 200 }, { method: "GET", url: "u", body: "", status: 999 }, null] });
    expect(f.entries).toHaveLength(1);
    expect(f.entries[0]!.method).toBe("GET");
  });
  it("saves privately without a project and lists fixtures", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fx-"));
    const store = new FixtureStore(null, dir);
    const fx = emptyFixture("Login Flow");
    addExchange(fx, ex());
    expect(store.save(fx)).toBe("login-flow");
    expect(fs.statSync(path.join(dir, "login-flow.json")).mode & 0o777).toBe(0o600);
    expect(store.list()).toEqual([expect.objectContaining({ name: "Login Flow", slug: "login-flow", entries: 1 })]);
    expect(store.load("Login Flow").entries).toHaveLength(1);
    expect(() => store.load("missing")).toThrow(/Record one first/);
  });
});
