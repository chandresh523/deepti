import * as fs from "node:fs";
import { describe, expect, it } from "vitest";
import { isRiskyLabel, parseTargetLabels, riskyTarget, riskyWord, targetLabelScript } from "../src/domain/riskGate";
import { isDestructiveLabel } from "../src/main/tabTypes";

describe("riskyWord", () => {
  it("catches the labels the audit found slipping through", () => {
    for (const l of ["Send", "Send message", "Pay", "Pay now", "Post", "Buy now", "Place order", "Purchase", "Publish", "Merge pull request", "Delete repository", "Remove member", "Transfer funds"]) {
      expect(isRiskyLabel(l), l).toBe(true);
    }
  });
  it("leaves navigation and harmless controls alone", () => {
    for (const l of ["Posts", "Payments", "Order history", "Sender settings", "Search", "Next", "Sign in", "Postpone", "Paypal help", ""]) {
      expect(isRiskyLabel(l), l).toBe(false);
    }
  });
  it("names what matched and keeps the old helper working", () => {
    expect(riskyWord("Cancel subscription now")).toBe("cancel subscription");
    expect(riskyWord("Deleting…")).toBe("deleting");
    expect(isRiskyLabel("Dropdown menu")).toBe(false);
    expect(isDestructiveLabel("Drop table")).toBe(true);
  });
  it("judges every label an action would activate", () => {
    expect(riskyTarget(["Message", "Send"])).toBe("Send");
    expect(riskyTarget(["Search"])).toBeNull();
    expect(parseTargetLabels('{"labels":["a",3,"b"]}')).toEqual(["a", "b"]);
    expect(parseTargetLabels("junk")).toEqual([]);
  });
});

const CHROME = ["/usr/bin/google-chrome", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"].find((p) => fs.existsSync(p));

describe.skipIf(!CHROME)("targetLabelScript in Chrome", () => {
  it("finds the control under a point and the form a focused field submits", async () => {
    const { chromium } = await import("playwright-core");
    const browser = await chromium.launch({ executablePath: CHROME, args: ["--no-sandbox"] });
    try {
      const page = await browser.newPage({ viewport: { width: 600, height: 400 } });
      await page.setContent(`<body style="margin:0">
        <button id="pay" style="position:absolute;left:0;top:0;width:100px;height:40px"><span>Pay now</span></button>
        <form style="position:absolute;top:100px"><input id="msg"><button>Send</button></form>
        <form style="position:absolute;top:200px"><input id="q"><button type="submit">Search</button></form></body>`);
      const run = async (src: string) => parseTargetLabels(await page.evaluate(src));
      expect(await run(targetLabelScript("point", 50, 20))).toEqual(["Pay now"]);
      await page.focus("#msg");
      expect(riskyTarget(await run(targetLabelScript("focus")))).toBe("Send");
      await page.focus("#q");
      expect(riskyTarget(await run(targetLabelScript("focus")))).toBeNull();
    } finally {
      await browser.close();
    }
  }, 30_000);
});
