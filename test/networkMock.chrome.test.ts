import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FixtureStore, NetworkLab } from "../src/main/networkMock";

const CHROME = ["/usr/bin/google-chrome", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"].find((p) => fs.existsSync(p));
const EVENTS = ["Network.requestWillBeSent", "Network.responseReceived", "Network.loadingFinished", "Network.loadingFailed", "Fetch.requestPaused"];

/** Just enough of Electron's WebContents.debugger over a Playwright CDP session. */
function fakeContents(cdp: import("playwright-core").CDPSession, url: () => string) {
  const wrapped = new Map<unknown, Array<[string, (p: unknown) => void]>>();
  return {
    getURL: url,
    debugger: {
      isAttached: () => true,
      sendCommand: (m: string, p?: object) => cdp.send(m as never, p as never),
      on(_e: string, fn: (ev: unknown, method: string, params: unknown) => void) {
        const list = EVENTS.map((name) => [name, (p: unknown) => fn(null, name, p)] as [string, (p: unknown) => void]);
        for (const [name, h] of list) cdp.on(name as never, h as never);
        wrapped.set(fn, list);
      },
      removeListener(_e: string, fn: unknown) {
        for (const [name, h] of wrapped.get(fn) ?? []) cdp.off(name as never, h as never);
        wrapped.delete(fn);
      },
    },
  };
}

describe.skipIf(!CHROME)("Freeze & Mock Network in Chrome", () => {
  let browser: import("playwright-core").Browser;
  let server: http.Server;
  let base = "";
  let counter = 0;
  beforeAll(async () => {
    server = http.createServer((req, res) => {
      if (req.url === "/") { res.setHeader("content-type", "text/html"); res.end("<!doctype html><title>t</title>"); return; }
      if (!req.url?.startsWith("/api/")) { res.statusCode = 404; res.end(); return; }
      counter += 1;
      res.setHeader("content-type", "application/json");
      res.setHeader("set-cookie", "sid=live");
      res.end(JSON.stringify({ n: counter, access_token: "real-secret" }));
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const { chromium } = await import("playwright-core");
    browser = await chromium.launch({ executablePath: CHROME, args: ["--no-sandbox"] });
  }, 30_000);
  afterAll(async () => { await browser?.close(); server?.close(); });

  it("records scrubbed responses, then serves them while the backend is down", async () => {
    const page = await browser.newPage();
    await page.goto(base);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Network.enable");
    const contents = fakeContents(cdp, () => page.url());
    const lab = new NetworkLab();
    const store = new FixtureStore(null, fs.mkdtempSync(path.join(os.tmpdir(), "fx-")));

    lab.startRecording("t1", contents as never, "Counter");
    const live = await page.evaluate(async (u) => (await fetch(`${u}/api/count?_=1`)).json(), base);
    expect(live.access_token).toBe("real-secret");
    await new Promise((r) => setTimeout(r, 300));
    const saved = await lab.stopRecording("t1", store);
    expect(saved).toMatchObject({ slug: "counter", entries: 1 });
    const fx = store.load("counter");
    expect(Buffer.from(fx.entries[0]!.body, "base64").toString()).toContain("fixture-redacted");
    expect(fx.entries[0]!.headers["set-cookie"]).toBeUndefined();

    server.close(); // backend gone: only the fixture can answer now
    await lab.mock("t1", contents as never, fx, true);
    const mocked = await page.evaluate(async (u) => (await fetch(`${u}/api/count?_=999`)).json(), base);
    expect(mocked).toEqual({ n: live.n, access_token: "fixture-redacted" });
    const strictMiss = await page.evaluate(async (u) => { try { await fetch(`${u}/api/other`); return "ok"; } catch { return "failed"; } }, base);
    expect(strictMiss).toBe("failed");
    expect(lab.status("t1").mocking).toMatchObject({ hits: 1, misses: [`GET ${base}/api/other`] });
    await lab.unmock("t1");
    await page.close();
  }, 30_000);
});
