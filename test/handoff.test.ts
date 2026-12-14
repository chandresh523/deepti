import * as fs from "node:fs";
import { describe, expect, it } from "vitest";
import { clampWait, handoffReason, HANDOFF_LIMITS, HUMAN_NEEDED_SCRIPT, parseHumanNeeded } from "../src/domain/handoff";

describe("handoff", () => {
  it("clamps the wait under the bridge timeout", () => {
    expect(clampWait(undefined)).toBe(HANDOFF_LIMITS.defaultMs);
    expect(clampWait(1)).toBe(5_000);
    expect(clampWait(10_000_000)).toBe(280_000);
  });
  it("prefers the agent's reason and falls back to what the page needs", () => {
    expect(handoffReason("  Enter the   code ", "one-time code")).toBe("Enter the code");
    expect(handoffReason("", "captcha")).toBe("This page needs a captcha");
    expect(handoffReason(undefined, null)).toBe("The agent needs you for a moment");
  });
  it("only accepts known needs from the page", () => {
    expect(parseHumanNeeded('"captcha"')).toBe("captcha");
    expect(parseHumanNeeded('"rm -rf"')).toBeNull();
    expect(parseHumanNeeded("null")).toBeNull();
  });
});

const CHROME = ["/usr/bin/google-chrome", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"].find((p) => fs.existsSync(p));
describe.skipIf(!CHROME)("HUMAN_NEEDED_SCRIPT in Chrome", () => {
  it("spots one-time codes, captchas and passwords", async () => {
    const { chromium } = await import("playwright-core");
    const browser = await chromium.launch({ executablePath: CHROME, args: ["--no-sandbox"] });
    try {
      const page = await browser.newPage();
      const check = async (html: string) => { await page.setContent(html); return parseHumanNeeded(await page.evaluate(HUMAN_NEEDED_SCRIPT)); };
      expect(await check('<input autocomplete="one-time-code">')).toBe("one-time code");
      expect(await check('<input name="otp_code">')).toBe("one-time code");
      expect(await check('<div class="g-recaptcha" data-sitekey="x"></div>')).toBe("captcha");
      expect(await check('<input type="password">')).toBe("password");
      expect(await check('<input name="q"><p>Search</p>')).toBeNull();
    } finally { await browser.close(); }
  }, 30_000);
});
