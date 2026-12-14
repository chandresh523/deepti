import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { cookieUrl, cookiesToRemove, sanitizeState, STATE_LIMITS, storageSeedScript, summarizeState, webOrigin } from "../src/domain/browserState";
import { StateStore, type Cipher } from "../src/main/browserState";

const base = {
  url: "http://localhost:3000/app?x=1",
  cookies: [{ name: "sid", value: "abc", domain: "localhost", path: "/", secure: false, httpOnly: true, sameSite: "lax" }],
  localStorage: { theme: "dark" },
  sessionStorage: { step: "4" },
  scrollY: 120,
  dom: "<html></html>",
};

describe("sanitizeState", () => {
  it("keeps a valid web-page snapshot", () => {
    const s = sanitizeState(base);
    expect(s.origin).toBe("http://localhost:3000");
    expect(s.cookies[0]).toMatchObject({ name: "sid", httpOnly: true, sameSite: "lax" });
    expect(s.localStorage).toEqual({ theme: "dark" });
    expect(s.truncated).toEqual([]);
  });

  it("refuses non-web pages", () => {
    for (const url of ["file:///etc/passwd", "about:blank", "data:text/html,x", "chrome://settings"]) {
      expect(() => sanitizeState({ ...base, url })).toThrow(/http/);
    }
  });

  it("drops malformed cookies and non-string storage values", () => {
    const s = sanitizeState({
      ...base,
      cookies: [{ name: "a" }, { name: "b", value: "1", domain: "evil/path" }, { name: "c", value: "2", domain: ".x.test", sameSite: "bogus" }],
      localStorage: { ok: "1", num: 5, obj: {} },
    });
    expect(s.cookies.map((c) => c.name)).toEqual(["c"]);
    expect(s.cookies[0]!.sameSite).toBe("unspecified");
    expect(s.localStorage).toEqual({ ok: "1" });
  });

  it("enforces limits and records what it cut", () => {
    const big = "x".repeat(STATE_LIMITS.valueChars + 1);
    const s = sanitizeState({ ...base, localStorage: { big, small: "y" }, dom: "d".repeat(STATE_LIMITS.domChars + 10) });
    expect(s.localStorage).toEqual({ small: "y" });
    expect(s.dom!.length).toBe(STATE_LIMITS.domChars);
    expect(s.truncated.join(" ")).toMatch(/big too large/);
    expect(s.truncated.join(" ")).toMatch(/dom/);
  });
});

describe("cookies", () => {
  it("builds the set-URL from domain, path and secure", () => {
    expect(cookieUrl({ domain: ".example.com", path: "/a", secure: true })).toBe("https://example.com/a");
    expect(cookieUrl({ domain: "localhost", path: "", secure: false })).toBe("http://localhost/");
  });

  it("removes cookies the snapshot did not have, ignoring a leading dot", () => {
    const snap = sanitizeState({ ...base, cookies: [{ name: "a", value: "1", domain: ".x.test", path: "/" }] }).cookies;
    const now = sanitizeState({ ...base, cookies: [
      { name: "a", value: "2", domain: "x.test", path: "/" },
      { name: "b", value: "3", domain: "x.test", path: "/" },
    ] }).cookies;
    expect(cookiesToRemove(now, snap).map((c) => c.name)).toEqual(["b"]);
  });
});

describe("storageSeedScript", () => {
  it("seeds storage once, only on its origin", () => {
    const state = sanitizeState(base);
    const run = (origin: string, session: Map<string, string>) => {
      const local = new Map<string, string>([["stale", "1"]]);
      const store = (m: Map<string, string>) => ({ clear: () => m.clear(), setItem: (k: string, v: string) => m.set(k, v), getItem: (k: string) => m.get(k) ?? null });
      const win: Record<string, unknown> = {};
      win.top = win;
      new Function("location", "window", "localStorage", "sessionStorage", storageSeedScript(state, "n1"))({ origin }, win, store(local), store(session));
      return local;
    };
    const session = new Map<string, string>();
    expect(Object.fromEntries(run("http://localhost:3000", session))).toEqual({ theme: "dark" });
    expect(session.get("step")).toBe("4");
    expect(Object.fromEntries(run("http://localhost:3000", session))).toEqual({ stale: "1" }); // nonce seen: no second wipe
    expect(Object.fromEntries(run("https://other.test", new Map()))).toEqual({ stale: "1" });
  });
});

describe("StateStore", () => {
  const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "states-"));
  const xor: Cipher = {
    available: () => true,
    encrypt: (s) => Buffer.from([...Buffer.from(s)].map((b) => b ^ 0x5a)),
    decrypt: (b) => Buffer.from([...b].map((x) => x ^ 0x5a)).toString(),
  };

  it("round-trips encrypted, private snapshots", () => {
    const root = tmp();
    const store = new StateStore(root, xor);
    const id = "20261214104500000-ab12";
    store.save("/proj", id, sanitizeState(base));
    const files = fs.readdirSync(root, { recursive: true }).map(String).filter((f) => f.endsWith(".json"));
    expect(files).toHaveLength(1);
    const file = path.join(root, files[0]!);
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    expect(fs.readFileSync(file, "utf8")).not.toContain("abc"); // the cookie value is not readable on disk
    expect(store.load("/proj", id)?.cookies[0]?.value).toBe("abc");
    expect(store.load("/other", id)).toBeNull();
  });

  it("refuses ids that could escape the folder", () => {
    const store = new StateStore(tmp());
    for (const id of ["../x", "flow-../../x", "abc", ""]) expect(() => store.save("/p", id, sanitizeState(base))).toThrow(/Invalid state id/);
    expect(() => store.save("/p", "flow-login.step_4", sanitizeState(base))).not.toThrow();
  });

  it("will not read a keychain-encrypted snapshot without the keychain", () => {
    const root = tmp();
    new StateStore(root, xor).save("/p", "20261214104500000-ab12", sanitizeState(base));
    expect(() => new StateStore(root).load("/p", "20261214104500000-ab12")).toThrow(/keychain/);
  });

  it("prunes snapshots of deleted checkpoints but keeps flow points", () => {
    const store = new StateStore(tmp());
    store.save("/p", "20261214104500000-aaaa", sanitizeState(base));
    store.save("/p", "20261214104500000-bbbb", sanitizeState(base));
    store.save("/p", "flow-x.n1", sanitizeState(base));
    expect(store.prune("/p", new Set(["20261214104500000-aaaa"]))).toBe(1);
    expect(store.has("/p", "20261214104500000-bbbb")).toBe(false);
    expect(store.has("/p", "flow-x.n1")).toBe(true);
  });
});

it("summarizes and reads origins", () => {
  expect(summarizeState(sanitizeState(base))).toBe("http://localhost:3000: 1 cookie, 1 localStorage and 1 sessionStorage keys");
  expect(webOrigin("https://a.test/x")).toBe("https://a.test");
});
