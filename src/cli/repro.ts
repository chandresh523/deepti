#!/usr/bin/env node
import * as fs from "node:fs";
import { storageSeedScript } from "../domain/browserState";
import { FixtureReplayer } from "../domain/netFixtures";
import { parseReproBundle, replay, type ReplayDriver } from "../domain/reproBundle";

/**
 * deepti-repro <bundle.json> [--chrome <path>] [--headed] [--json]
 *
 * Replays a Repro PR Bundle in Chrome: API calls answered from the bundle's frozen responses, storage
 * restored, the flow's browser steps run. Exit code 1 when the recorded bug reproduces, 0 when it does
 * not, 2 when the replay itself could not run. Values like ${TEST_EMAIL} come from the environment.
 */

const CHROME_PATHS = [
  process.env.CHROME_PATH, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable",
  "/usr/bin/chromium", "/usr/bin/chromium-browser", "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
];

function args(argv: string[]) {
  const out = { file: "", chrome: "", headed: false, json: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i]!;
    if (a === "--chrome") out.chrome = argv[++i] ?? "";
    else if (a === "--headed") out.headed = true;
    else if (a === "--json") out.json = true;
    else if (!out.file) out.file = a;
  }
  return out;
}

export async function main(argv = process.argv.slice(2)): Promise<number> {
  const opt = args(argv);
  if (!opt.file) { console.error("usage: deepti-repro <bundle.json> [--chrome <path>] [--headed] [--json]"); return 2; }
  const bundle = parseReproBundle(JSON.parse(fs.readFileSync(opt.file, "utf8")));
  const executablePath = opt.chrome || CHROME_PATHS.find((p) => p && fs.existsSync(p));
  if (!executablePath) { console.error("Chrome was not found. Pass --chrome <path> or set CHROME_PATH."); return 2; }
  const { chromium } = await import("playwright-core");
  const browser = await chromium.launch({ executablePath, headless: !opt.headed });
  try {
    const context = await browser.newContext({ viewport: bundle.page.viewport });
    if (bundle.storage) await context.addInitScript(storageSeedScript(bundle.storage, "repro"));
    if (bundle.fixture) {
      const replayer = new FixtureReplayer(bundle.fixture);
      await context.route("**/*", async (route) => {
        const req = route.request();
        const hit = ["xhr", "fetch"].includes(req.resourceType()) ? replayer.match(req.method(), req.url(), req.postData()) : null;
        if (!hit) return route.continue();
        return route.fulfill({ status: hit.status, headers: { ...hit.headers, "content-type": hit.headers["content-type"] ?? hit.mimeType }, body: Buffer.from(hit.body, "base64") });
      });
    }
    const page = await context.newPage();
    const consoleErrors: string[] = [];
    const failed: string[] = [];
    const pathOf = (u: string) => { try { return new URL(u).pathname; } catch { return u; } };
    page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(m.text()); });
    page.on("pageerror", (e) => consoleErrors.push(`${e.name}: ${e.message}`));
    page.on("requestfailed", (r) => failed.push(`${r.method()} ${pathOf(r.url())} → ${r.failure()?.errorText ?? "failed"}`));
    page.on("response", (r) => { if (r.status() >= 400) failed.push(`${r.request().method()} ${pathOf(r.url())} → ${r.status()}`); });
    const locate = (t: { text?: string; selector?: string }, field = false) => {
      if (t.selector) return page.locator(t.selector).first();
      if (!t.text) throw new Error("The step names no element");
      return field ? page.getByLabel(t.text).or(page.getByPlaceholder(t.text)).first() : page.getByRole("button", { name: t.text }).or(page.getByText(t.text)).first();
    };
    const driver: ReplayDriver = {
      navigate: async (url) => { await page.goto(url, { waitUntil: "load", timeout: 20_000 }); },
      click: async (t) => { await locate(t).click({ timeout: 5_000 }); },
      type: async (t, value, submit) => { const el = locate(t, true); await el.fill(value, { timeout: 5_000 }); if (submit) await el.press("Enter"); },
      settle: async () => { await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => undefined); },
      consoleErrors: () => consoleErrors,
      failedRequests: () => failed,
    };
    const outcome = await replay(bundle, driver, process.env);
    if (opt.json) console.log(JSON.stringify(outcome, null, 2));
    else {
      console.log(`${bundle.title}  (${bundle.page.url})`);
      for (const s of outcome.steps) console.log(`  ${s.ok ? "✓" : "✗"} ${s.label || s.id}${s.error ? `: ${s.error}` : ""}`);
      console.log(outcome.reproduced ? `REPRODUCED: ${outcome.why}` : `NOT REPRODUCED: ${outcome.why}`);
    }
    return outcome.reproduced ? 1 : 0;
  } finally {
    await browser.close();
  }
}

if (require.main === module) {
  main().then((code) => { process.exitCode = code; }, (error: unknown) => { console.error(error instanceof Error ? error.message : error); process.exitCode = 2; });
}
