import { generateKeyPairSync, sign } from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { allowedTheme, cleanDonateUrl, isPremiumTheme, LicenseManager, lockedThemes, parseLicenseKey, PREMIUM_THEMES, readEdition } from "../src/main/licensing";

const pair = generateKeyPairSync("ed25519");
const PUB = pair.publicKey.export({ type: "spki", format: "der" }).toString("base64");
const NOW = 1_800_000_000_000;
function issue(over: Record<string, unknown> = {}, key = pair.privateKey): string {
  const body = Buffer.from(JSON.stringify({ v: 1, tier: "themepack", sub: "ada@example.com", iat: NOW - 1000, ...over })).toString("base64url");
  return `ABTP-1.${body}.${sign(null, Buffer.from(body), key).toString("base64url")}`;
}
const scratch = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "ab-lic-")), "sub", "license.json");

describe("parseLicenseKey", () => {
  it("accepts a correctly signed key", () => {
    expect(parseLicenseKey(issue(), { publicKey: PUB, now: NOW })).toMatchObject({ ok: true, kind: "signed", payload: { sub: "ada@example.com" } });
  });
  it("rejects a key signed by someone else, or edited after signing", () => {
    const other = generateKeyPairSync("ed25519").privateKey;
    expect(parseLicenseKey(issue({}, other), { publicKey: PUB, now: NOW })).toMatchObject({ ok: false, error: expect.stringMatching(/signature/u) });
    const [pre, body, sig] = issue().split(".");
    const forged = Buffer.from(JSON.stringify({ v: 1, tier: "themepack", sub: "mallory", iat: NOW })).toString("base64url");
    expect(parseLicenseKey(`${pre}.${forged}.${sig}`, { publicKey: PUB, now: NOW })).toMatchObject({ ok: false });
    void body;
  });
  it("honours expiry", () => {
    expect(parseLicenseKey(issue({ exp: NOW - 1 }), { publicKey: PUB, now: NOW })).toMatchObject({ ok: false, error: expect.stringMatching(/expired/u) });
    expect(parseLicenseKey(issue({ exp: NOW + 1000 }), { publicKey: PUB, now: NOW })).toMatchObject({ ok: true });
  });
  it.each(["", "   ", "hello", "ABTP-1.x", "ABTP-1.a.b.c", "ABTP-2.a.b", null, 5, "A".repeat(2000)])("rejects junk %j", (k) => {
    expect(parseLicenseKey(k, { publicKey: PUB, now: NOW }).ok).toBe(false);
  });
  it("rejects a payload of the wrong tier", () => {
    expect(parseLicenseKey(issue({ tier: "other" }), { publicKey: PUB, now: NOW }).ok).toBe(false);
  });
  it("accepts the dev key format only when dev keys are allowed", () => {
    expect(parseLicenseKey("ABTP-DEV-test1", { allowDev: true })).toMatchObject({ ok: true, kind: "dev" });
    expect(parseLicenseKey("ABTP-DEV-test1", { allowDev: false })).toMatchObject({ ok: false, error: expect.stringMatching(/development/iu) });
    expect(parseLicenseKey("ABTP-DEV-x", { allowDev: true }).ok).toBe(false);
  });
  it("the shipped public key does not accept a key signed by an unrelated key", () => {
    expect(parseLicenseKey(issue(), { now: NOW }).ok).toBe(false);
  });
});

describe("LicenseManager storage", () => {
  it("stores the key at 0600 and re-verifies it on the next start", () => {
    const file = scratch();
    const m = new LicenseManager(file, { publicKey: PUB, allowDev: false, now: () => NOW });
    expect(m.status()).toMatchObject({ unlocked: false });
    m.activate(issue());
    if (process.platform !== "win32") expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    expect(fs.readdirSync(path.dirname(file)).filter((f) => f.endsWith(".tmp"))).toEqual([]);
    const again = new LicenseManager(file, { publicKey: PUB, allowDev: false, now: () => NOW });
    expect(again.status()).toMatchObject({ unlocked: true, kind: "signed", holder: "ada@example.com" });
  });
  it("does not trust a hand-edited licence file", () => {
    const file = scratch();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ key: "ABTP-1.e30.AAAA", unlocked: true }));
    const m = new LicenseManager(file, { publicKey: PUB, allowDev: false, now: () => NOW });
    expect(m.unlocked).toBe(false);
    expect(m.status().error).toBeTruthy();
  });
  it("a rejected key changes nothing, and clear() removes it", () => {
    const file = scratch();
    const m = new LicenseManager(file, { publicKey: PUB, allowDev: true, now: () => NOW });
    expect(() => m.activate("nonsense")).toThrow();
    expect(m.unlocked).toBe(false);
    m.activate("ABTP-DEV-abcd");
    expect(m.status()).toMatchObject({ unlocked: true, kind: "dev" });
    expect(m.clear().unlocked).toBe(false);
    expect(new LicenseManager(file, { publicKey: PUB, allowDev: true }).unlocked).toBe(false);
  });
  it("keeps a configured donate link across activation and prefers the environment", () => {
    const file = scratch();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ donateUrl: "https://ko-fi.com/someone" }));
    const m = new LicenseManager(file, { publicKey: PUB, allowDev: true, env: {} });
    expect(m.status().donateUrl).toBe("https://ko-fi.com/someone");
    m.activate("ABTP-DEV-abcd");
    expect(JSON.parse(fs.readFileSync(file, "utf8")).donateUrl).toBe("https://ko-fi.com/someone");
    expect(new LicenseManager(file, { env: { AGENT_BROWSER_DONATE_URL: "https://polar.sh/me" } }).status().donateUrl).toBe("https://polar.sh/me");
  });
});

describe("cleanDonateUrl", () => {
  it.each(["https://polar.sh/me", "https://ko-fi.com/me", "https://rzp.io/l/abc", "https://pages.razorpay.com/x", "https://razorpay.me/@me", "https://github.com/sponsors/me"])("accepts %s", (u) => expect(cleanDonateUrl(u)).toBe(new URL(u).href));
  it.each(["http://ko-fi.com/me", "https://evil.example/ko-fi.com", "https://ko-fi.com.evil.example", "javascript:alert(1)", "https://u:p@ko-fi.com", "file:///etc/passwd", "", null])("rejects %s", (u) => expect(cleanDonateUrl(u)).toBeNull());
});

const PACK = ["oryzo", "abduction", "aday", "atelier", "geode", "lenticular", "spec", "glyph", "atlas"];

describe("collector pack gating", () => {
  it("the nine collector themes are paid; Glass, Manga, Claw and Dada are free", () => {
    expect([...PREMIUM_THEMES].sort()).toEqual([...PACK].sort());
    for (const id of PACK) expect(isPremiumTheme(id)).toBe(true);
    for (const id of ["glass", "manga", "claw", "dada"]) expect(isPremiumTheme(id)).toBe(false);
    expect(isPremiumTheme("crt")).toBe(false);
    expect(isPremiumTheme(undefined)).toBe(false);
  });
  it("free themes always pass; a locked pack theme falls back to Glass, an unlocked one passes", () => {
    for (const id of ["glass", "manga", "claw", "dada"]) { expect(allowedTheme(id, false)).toBe(id); expect(allowedTheme(id, true)).toBe(id); }
    for (const id of PACK) { expect(allowedTheme(id, false)).toBe("glass"); expect(allowedTheme(id, true)).toBe(id); }
  });
  it("status exposes the premium list so the UI can lock the right entries", () => {
    expect(new LicenseManager(scratch(), { publicKey: PUB, allowDev: false }).status().premiumThemes).toEqual([...PREMIUM_THEMES]);
  });

  describe("editions", () => {
    it("reads only known editions", () => {
      expect(readEdition("standard")).toBe("standard");
      expect(readEdition("beta")).toBe("beta");
      expect(readEdition("pro")).toBeUndefined();
      expect(readEdition(undefined)).toBeUndefined();
    });
    it("standard keeps only Glass, Manga and Claw open; beta opens every theme", () => {
      const all = ["glass", "manga", "claw", "dada", ...PREMIUM_THEMES];
      const std = new LicenseManager(scratch(), { publicKey: PUB, allowDev: false, edition: "standard" });
      expect(std.unlocked).toBe(false);
      expect(all.filter((id) => std.status().premiumThemes.includes(id))).toEqual(["dada", ...PREMIUM_THEMES]);
      for (const id of ["glass", "manga", "claw"]) expect(allowedTheme(id, std.unlocked, std.locked)).toBe(id);
      for (const id of ["dada", ...PREMIUM_THEMES]) expect(allowedTheme(id, std.unlocked, std.locked)).toBe("glass");
      const beta = new LicenseManager(scratch(), { publicKey: PUB, allowDev: false, edition: "beta" });
      expect(beta.unlocked).toBe(true);
      expect(beta.status()).toMatchObject({ unlocked: true, kind: "beta", error: null });
      for (const id of all) expect(allowedTheme(id, beta.unlocked, beta.locked)).toBe(id);
    });
    it("without an edition the original split stays (Dada free, Collector Pack locked)", () => {
      expect(lockedThemes()).toEqual([...PREMIUM_THEMES]);
      expect(new LicenseManager(scratch(), { publicKey: PUB, allowDev: false }).unlocked).toBe(false);
    });
  });
});
