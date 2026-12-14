import * as fs from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { analyze, blend, contrastRatio, effectiveBackground, issuesMarkdown, overlapRatio, parseColor, requiredRatio, type PageMeasure } from "../src/domain/visualQa";

describe("colour maths", () => {
  it("parses computed colours", () => {
    expect(parseColor("rgb(255, 0, 10)")).toEqual({ r: 255, g: 0, b: 10, a: 1 });
    expect(parseColor("rgba(0, 0, 0, 0.5)")).toEqual({ r: 0, g: 0, b: 0, a: 0.5 });
    expect(parseColor("rgb(1 2 3 / 50%)")).toEqual({ r: 1, g: 2, b: 3, a: 0.5 });
    expect(parseColor("transparent")?.a).toBe(0);
    expect(parseColor("oklch(0.5 0.1 20)")).toBeNull();
  });
  it("computes WCAG contrast", () => {
    const white = parseColor("rgb(255, 255, 255)")!;
    const black = parseColor("rgb(0, 0, 0)")!;
    expect(contrastRatio(black, white)).toBeCloseTo(21, 0);
    expect(contrastRatio(parseColor("rgb(119, 119, 119)")!, white)).toBeCloseTo(4.48, 1);
  });
  it("flattens translucent backgrounds onto white", () => {
    expect(effectiveBackground(["rgba(0, 0, 0, 0)", "rgba(0, 0, 0, 0.5)"])).toMatchObject({ r: 127.5, g: 127.5, b: 127.5 });
    expect(blend({ r: 0, g: 0, b: 0, a: 1 }, { r: 255, g: 255, b: 255, a: 1 })).toMatchObject({ r: 0 });
  });
  it("relaxes the ratio for large text", () => {
    expect(requiredRatio(16, 400)).toBe(4.5);
    expect(requiredRatio(24, 400)).toBe(3);
    expect(requiredRatio(19, 700)).toBe(3);
  });
  it("measures overlap against the smaller box", () => {
    expect(overlapRatio({ x: 0, y: 0, w: 10, h: 10 }, { x: 5, y: 0, w: 10, h: 10 })).toBe(0.5);
    expect(overlapRatio({ x: 0, y: 0, w: 10, h: 10 }, { x: 20, y: 0, w: 10, h: 10 })).toBe(0);
  });
});

const empty: PageMeasure = { viewport: { w: 800, h: 600 }, scrollWidth: 800, texts: [], overlaps: [], offRight: [], clipped: [], brokenImages: [], clickables: [] };
const r = { x: 0, y: 0, w: 100, h: 20 };

describe("analyze", () => {
  it("flags low contrast but not text over images", () => {
    const issues = analyze({ ...empty, texts: [
      { sel: "p.faint", rect: r, color: "rgb(200, 200, 200)", bgChain: ["rgb(255, 255, 255)"], bgImage: false, fontSize: 14, fontWeight: 400, text: "Faint" },
      { sel: "p.hero", rect: r, color: "rgb(200, 200, 200)", bgChain: [], bgImage: true, fontSize: 14, fontWeight: 400, text: "Hero" },
      { sel: "p.ok", rect: r, color: "rgb(0, 0, 0)", bgChain: ["rgb(255, 255, 255)"], bgImage: false, fontSize: 14, fontWeight: 400, text: "Fine" },
    ] });
    expect(issues.map((i) => i.selector)).toEqual(["p.faint"]);
    expect(issues[0]!.message).toMatch(/needs 4.5:1/);
  });
  it("flags real overlaps but not fixed headers", () => {
    const issues = analyze({ ...empty, overlaps: [
      { a: "#a", b: "#b", ra: r, rb: { ...r, x: 10 }, fixed: false, textA: "Buy", textB: "Price" },
      { a: "#h", b: "#c", ra: r, rb: r, fixed: true, textA: "", textB: "" },
      { a: "#x", b: "#y", ra: r, rb: { ...r, x: 95 }, fixed: false, textA: "", textB: "" },
    ] });
    expect(issues.map((i) => i.selector)).toEqual(["#a"]);
  });
  it("reports sideways scroll, clipped text, broken images and blocked or dead clicks", () => {
    const issues = analyze({ ...empty, scrollWidth: 1000, offRight: [{ sel: "div.wide", rect: { x: 0, y: 0, w: 1000, h: 10 } }],
      clipped: [{ sel: "h2", rect: r, text: "A very long title" }], brokenImages: [{ sel: "img", rect: r, src: "/missing.png" }],
      clickables: [
        { sel: "#pay", rect: r, label: "Pay", covered: "div.modal", native: true },
        { sel: "div.card", rect: r, label: "Card", covered: null, native: false, hasHandler: false },
        { sel: "div.live", rect: r, label: "Live", covered: null, native: false, hasHandler: true },
        { sel: "div.unknown", rect: r, label: "?", covered: null, native: false },
      ] });
    const kinds = issues.map((i) => `${i.kind}:${i.selector}`);
    expect(kinds).toEqual(expect.arrayContaining(["overflow:div.wide", "clipped:h2", "broken-image:img", "covered-click:#pay", "dead-click:div.card"]));
    expect(kinds.join()).not.toMatch(/div\.live|div\.unknown/);
    expect(issues[0]!.severity).toBe("error");
    expect(issuesMarkdown(issues)).toMatch(/visual issues/);
  });
});

// ---- the page script and listener check, in real Chrome when it is installed --------------------------
const CHROME = ["/usr/bin/google-chrome", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"].find((p) => fs.existsSync(p));

describe.skipIf(!CHROME)("runVisualQa in Chrome", () => {
  let browser: import("playwright-core").Browser;
  beforeAll(async () => {
    const { chromium } = await import("playwright-core");
    browser = await chromium.launch({ executablePath: CHROME, args: ["--no-sandbox"] });
  }, 30_000);
  afterAll(async () => { await browser?.close(); });

  it("finds the planted problems on a real page", async () => {
    const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
    await page.setContent(`<!doctype html><html><body style="margin:0;font:16px sans-serif">
      <p id="faint" style="color:#ccc">Hard to read</p>
      <div style="position:relative;height:40px"><span id="one" style="position:absolute;left:0">Overlapping label</span><span id="two" style="position:absolute;left:20px">Another label</span></div>
      <div id="wide" style="width:1200px;height:10px"></div>
      <div id="dead" style="cursor:pointer;width:100px">Click me</div>
      <div id="live" style="cursor:pointer;width:100px">Works</div>
      <button id="blocked" style="position:relative">Pay</button><div id="cover" style="position:absolute;left:0;top:170px;width:300px;height:200px;background:rgba(0,0,0,.01)"></div>
      <img id="img" src="data:image/png;base64,AAAA">
      <script>document.getElementById("live").addEventListener("click", () => {});</script>
    </body></html>`);
    const cdp = await page.context().newCDPSession(page);
    const contents = { debugger: { isAttached: () => true, sendCommand: (m: string, p?: object) => cdp.send(m as never, p as never) }, getURL: () => page.url() };
    const { runVisualQa } = await import("../src/main/visualQa");
    const report = await runVisualQa(contents as never, null);
    const found = report.issues.map((i) => `${i.kind}:${i.selector}`).join("\n");
    expect(found).toContain("contrast:#faint");
    expect(found).toMatch(/overlap:#(one|two)/);
    expect(found).toContain("overflow:");
    expect(found).toContain("dead-click:#dead");
    expect(found).not.toContain("dead-click:#live");
    expect(found).toContain("broken-image:#img");
    await page.close();
  }, 30_000);
});
