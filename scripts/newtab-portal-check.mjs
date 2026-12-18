// Browser check for the New Tab game portal (ui/newtab.html + ui/games/portal.js) in every theme that has a game.
// The hero must open only from its title words, the CTA line or the live preview; empty hero area must do nothing.
// Run: node scripts/newtab-portal-check.mjs     (serve ui/ first, e.g. on port 8792)
//      BASE_URL=http://127.0.0.1:8792/newtab.html node scripts/newtab-portal-check.mjs
import { chromium } from "playwright-core";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:8792/newtab.html";
const SHOTS = process.env.SHOTS_DIR ?? path.join(os.tmpdir(), "deepti-newtab-check");
fs.mkdirSync(SHOTS, { recursive: true });
const THEMES = ["manga", "claw", "dada", "oryzo", "abduction", "aday", "atelier", "geode", "lenticular", "spec", "glyph", "atlas"];
const GPU_NOISE = /GL Driver|WebGL|GPU|swiftshader|ANGLE|GroupMarker|Automatic fallback|Feature .* disabled|ReadPixels|KHR_parallel/i;

function installedChromium() {
  if (process.env.CHROMIUM_PATH) return process.env.CHROMIUM_PATH;
  const cache = path.join(os.homedir(), "Library/Caches/ms-playwright");
  const builds = fs.existsSync(cache) ? fs.readdirSync(cache).filter((d) => /^chromium-\d+$/.test(d)).sort((a, b) => Number(b.slice(9)) - Number(a.slice(9))) : [];
  for (const d of builds) {
    const app = path.join(cache, d, "chrome-mac-arm64", "Google Chrome for Testing.app", "Contents/MacOS/Google Chrome for Testing");
    if (fs.existsSync(app)) return app;
  }
  return undefined;
}

let passes = 0, failures = 0;
const check = (name, ok, detail = "") => {
  ok ? passes++ : failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `  ${detail}`}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// rect centres of the things that should open the game, in viewport coordinates
const targets = () => {
  const c = (r) => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
  const textRect = (sel) => {
    const n = document.querySelector(sel); if (!n) return null;
    const range = document.createRange(); range.selectNodeContents(n);
    const q = [...range.getClientRects()].find((r) => r.width > 2 && r.height > 2);
    return q ? c(q) : null;
  };
  const out = {};
  out.title = textRect("#g-title b");
  out.subtitle = textRect("#g-title span");
  out.cta = textRect(".cta");
  const pv = document.getElementById("g-preview").getBoundingClientRect();
  out.preview = pv.width > 2 ? c(pv) : null;
  return out;
};

// points that must do nothing: hero corners and blank areas, plus the kicker and subline text (not part of the trigger)
const blanks = () => {
  const hero = document.getElementById("portal").getBoundingClientRect();
  const cta = document.querySelector(".cta").getBoundingClientRect();
  const kicker = document.querySelector(".kicker")?.getBoundingClientRect();
  const sub = document.getElementById("g-sub")?.getBoundingClientRect();
  const pts = {
    topLeftPad: { x: hero.left + 10, y: hero.top + 10 },
    topRightPad: { x: hero.right - 10, y: hero.top + 10 },
    bottomLeftPad: { x: hero.left + 10, y: hero.bottom - 10 },
    belowCta: { x: cta.left + 4, y: cta.bottom + 34 },
    emptyRightOfTitle: { x: hero.left + hero.width * 0.6, y: hero.top + hero.height * 0.3 },
  };
  if (kicker && kicker.width > 2 && kicker.height > 2) pts.kicker = { x: kicker.left + 6, y: kicker.top + kicker.height / 2 };
  if (sub && sub.height > 2) pts.subline = { x: sub.left + 6, y: sub.top + sub.height / 2 };
  // only points that are not on any title word, the CTA or the preview (those are the trigger)
  const onTrigger = (x, y) => {
    const inText = (sel) => { const n = document.querySelector(sel); if (!n) return false; const g = document.createRange(); g.selectNodeContents(n); return [...g.getClientRects()].some((q) => x >= q.left && x <= q.right && y >= q.top && y <= q.bottom); };
    const pv = document.getElementById("g-preview").getBoundingClientRect();
    return inText("#g-title b") || inText("#g-title span") || inText(".cta") || (x >= pv.left && x <= pv.right && y >= pv.top && y <= pv.bottom);
  };
  for (const k of Object.keys(pts)) if (onTrigger(pts[k].x, pts[k].y)) delete pts[k];
  return pts;
};

async function openPage(browser, width = 1440, height = 900) {
  const ctx = await browser.newContext({ viewport: { width, height } });
  const page = await ctx.newPage();
  const log = { errors: [], pageErrors: [] };
  page.on("console", (m) => { if ((m.type() === "error" || m.type() === "warning") && !GPU_NOISE.test(m.text())) log.errors.push(`${m.type()}: ${m.text()}`); });
  page.on("pageerror", (e) => log.pageErrors.push(String(e)));
  page.on("response", (r) => { if (r.status() >= 400) log.pageErrors.push(`HTTP ${r.status()} ${r.url()}`); });
  await page.goto(BASE, { waitUntil: "load" });
  await page.waitForFunction(() => typeof window.__abTheme === "function" && !!window.__abPortal, null, { timeout: 30000 });
  return { ctx, page, log };
}

async function setTheme(page, name) {
  await page.evaluate((n) => {
    window.__abTheme(n);
    if (document.documentElement.dataset.theme !== n) { document.documentElement.dataset.theme = n; window.__abPortal.theme(n); }
  }, name);
  await page.waitForFunction((n) => document.getElementById("portal").dataset.game && document.documentElement.dataset.theme === n, name, { timeout: 8000 }).catch(() => {});
  await sleep(1200);
}

// a view transition overlays the page while it runs and takes the pointer: wait until the point under the pointer is the hero again
const ready = (page, p) => page.waitForFunction(([x, y]) => { const h = document.elementFromPoint(x, y); return !!h && !!h.closest("#portal"); }, [p.x, p.y], { timeout: 8000 }).catch(() => {});
const collapsed = (page) => page.waitForFunction(() => !document.getElementById("portal").classList.contains("expanded"), null, { timeout: 8000 }).catch(() => {});
const waitState = (page, want) => page.waitForFunction((w) => document.getElementById("portal").classList.contains("expanded") === w, want, { timeout: 15000 }).then(() => true, () => false);
const expanded = (page) => page.evaluate(() => document.getElementById("portal").classList.contains("expanded"));

async function themeFlow(browser, theme, width = 1440, height = 900) {
  const tag = `[${theme} ${width}]`;
  const { ctx, page, log } = await openPage(browser, width, height);
  try {
    await setTheme(page, theme);
    const gameId = await page.evaluate(() => document.getElementById("portal").dataset.game);
    check(`${tag} hero shows this theme's game (${gameId})`, !!gameId && gameId !== "undefined", String(gameId));
    const hidden = await page.evaluate(() => getComputedStyle(document.getElementById("portal")).display === "none");
    check(`${tag} hero is visible`, !hidden);

    const t = await page.evaluate(targets);
    const b = await page.evaluate(blanks);
    for (const [name, p] of Object.entries(b)) {
      await ready(page, p);
      await page.mouse.move(p.x, p.y); await sleep(120);
      await page.mouse.click(p.x, p.y); await sleep(450);
      check(`${tag} empty hero area (${name}) does not open the game`, !(await expanded(page)), JSON.stringify(p));
    }
    // a keyboard press on a focused hero opens it, Escape closes it
    await page.evaluate(() => document.getElementById("portal").focus());
    await page.keyboard.press("Enter");
    check(`${tag} Enter on the focused hero opens the game`, await waitState(page, true));
    await page.keyboard.press("Escape"); await collapsed(page);
    check(`${tag} Escape closes the game`, await waitState(page, false));
    check(`${tag} focus returns to the hero after Escape`, await page.evaluate(() => document.activeElement?.id === "portal"), await page.evaluate(() => document.activeElement?.id || document.activeElement?.tagName));
    await page.keyboard.press("Space");
    check(`${tag} Space on the focused hero opens the game`, await waitState(page, true));
    await page.keyboard.press("Escape"); await collapsed(page);

    for (const [name, p] of Object.entries(t)) {
      if (!p) { check(`${tag} ${name} target is on screen`, false, "no rect"); continue; }
      await ready(page, p);
      await page.mouse.move(p.x, p.y); await sleep(150);
      await page.mouse.click(p.x, p.y);
      await page.waitForFunction(() => document.getElementById("portal").classList.contains("expanded"), null, { timeout: 15000 }).catch(() => {});
      const opened = await expanded(page);
      check(`${tag} clicking the ${name} opens the game`, opened, JSON.stringify(p));
      if (opened) {
        await page.locator("#g-exit").click();
        await collapsed(page);
      }
    }
    if (process.env.SCREENSHOTS === "1") await page.screenshot({ path: path.join(SHOTS, `${theme}-${width}.png`) });
    check(`${tag} no console errors or page errors`, log.errors.length + log.pageErrors.length === 0, [...log.errors, ...log.pageErrors].slice(0, 3).join(" | "));
  } finally { await ctx.close(); }
}

const browser = await chromium.launch({ headless: true, executablePath: installedChromium(), args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const t0 = Date.now();
const only = process.env.THEMES ? process.env.THEMES.split(",") : null;
try {
  // glass has no game: the hero is hidden there
  const { ctx, page } = await openPage(browser);
  await setTheme(page, "glass");
  check("[glass] no game portal (hero hidden)", await page.evaluate(() => getComputedStyle(document.getElementById("portal")).display === "none"));
  await ctx.close();
  for (const th of THEMES) {
    if (only && !only.includes(th)) continue;
    try { await themeFlow(browser, th); } catch (e) { check(`[${th}] flow ran to the end`, false, String(e.message).split("\n")[0]); }
  }
} finally { await browser.close(); }
console.log(`\n${passes} passed, ${failures} failed in ${((Date.now() - t0) / 1000).toFixed(0)}s`);
process.exit(failures ? 1 : 0);
