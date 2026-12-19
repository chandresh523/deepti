// Browser check for the Deepti marketing page (site/): all five looks at 1440 and 390 wide.
// Run: node scripts/site-check.mjs            (serve site/ first, e.g. on port 8791)
//      BASE_URL=http://127.0.0.1:8791/index.html SHOTS_DIR=/some/dir node scripts/site-check.mjs
// Chromium: the newest build in ~/Library/Caches/ms-playwright, or CHROMIUM_PATH to point at a binary (macOS layout).
// Exits 1 when any check fails. Browser-level GPU notices (headless software WebGL) are reported apart from page errors.
import { chromium } from "playwright-core";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
const DMG = `Deepti-${JSON.parse((await import("node:fs")).readFileSync(new URL("../package.json", import.meta.url), "utf8")).version}-arm64.dmg`;

// the newest Chromium that Playwright has installed here (the bundled build may be missing); CHROMIUM_PATH overrides it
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

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:8791/index.html";
const SHOTS = process.env.SHOTS_DIR ?? path.join(os.tmpdir(), "deepti-site-check");
fs.mkdirSync(SHOTS, { recursive: true });
const LOOKS = ["night", "glass", "manga", "claw", "dada"];
const WORDS = ["glass", "manga", "claw", "dada"];
const WIDTHS = [1440, 390];
const GPU_NOISE = /GL Driver|WebGL|GPU|swiftshader|ANGLE|GroupMarker|Automatic fallback|Feature .* disabled|ReadPixels/i;

let failures = 0, passes = 0;
const envNotes = new Set();
const check = (name, ok, detail = "") => {
  ok ? passes++ : failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `  ${detail}`}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function open(browser, { width = 1440, height = 900, reduced = false, look = null } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, reducedMotion: reduced ? "reduce" : "no-preference" });
  const page = await ctx.newPage();
  const log = { errors: [], pageErrors: [], failed: [] };
  page.on("console", (m) => {
    if (m.type() !== "error" && m.type() !== "warning") return;
    if (GPU_NOISE.test(m.text())) { envNotes.add(m.text().slice(0, 140)); return; }
    log.errors.push(`${m.type()}: ${m.text()}`);
  });
  page.on("pageerror", (e) => log.pageErrors.push(String(e)));
  page.on("response", (r) => { if (r.status() >= 400) log.failed.push(`${r.status()} ${r.url()}`); });
  page.on("requestfailed", (r) => { if (!r.url().startsWith("https://github.com/")) log.failed.push(`${r.url()} ${r.failure()?.errorText}`); });
  if (look) await page.addInitScript((l) => { try { if (!localStorage.getItem("deepti.seen-check")) { localStorage.setItem("deepti.look", l); localStorage.setItem("deepti.seen-check", "1"); } } catch {} }, look);
  await page.goto(BASE, { waitUntil: "load" });
  await page.waitForFunction(() => document.documentElement.classList.contains("booted"), null, { timeout: 45000 });
  await sleep(400);
  return { ctx, page, log };
}

const state = (page) => page.evaluate(() => ({
  look: document.documentElement.dataset.look, home: window.Deepti?.home,
  stored: localStorage.getItem("deepti.look"), toast: document.getElementById("toast").classList.contains("on"),
  toastText: document.getElementById("toast").textContent,
}));

async function lookFlow(browser, look, width) {
  const tag = `[${look} ${width}]`;
  const { ctx, page, log } = await open(browser, { width, look });
  try {
    const s = await state(page);
    check(`${tag} loads in its look`, s.look === look, `data-look=${s.look}`);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    check(`${tag} no horizontal overflow at top`, overflow <= 0, `overflow ${overflow}px`);
    const H = await page.evaluate(() => document.documentElement.scrollHeight - innerHeight);
    await page.evaluate((h) => window.scrollTo({ top: h, behavior: "instant" }), H);
    await sleep(300);
    const overflowBottom = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    check(`${tag} no horizontal overflow at bottom`, overflowBottom <= 0, `overflow ${overflowBottom}px`);
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    await sleep(200);

    // the worlds band is only in the Night look
    const worldsDisplay = await page.evaluate(() => getComputedStyle(document.querySelector(".worlds")).display);
    check(`${tag} theme dive ${look === "night" ? "shown" : "hidden"} (only Night)`, look === "night" ? worldsDisplay !== "none" : worldsDisplay === "none", `display=${worldsDisplay}`);

    // custom square cursor
    await page.mouse.move(width / 2, 300); await page.mouse.move(width / 2 + 4, 302);
    await sleep(250);
    const cur = await page.evaluate(() => ({
      has: document.documentElement.classList.contains("has-cursor"),
      disp: getComputedStyle(document.getElementById("cursor")).display,
      body: getComputedStyle(document.body).cursor,
      ring: !!document.querySelector("#cursor .c-ring"), dot: !!document.querySelector("#cursor .c-dot"),
    }));
    check(`${tag} custom cursor present and active`, cur.has && cur.disp === "block" && cur.body === "none" && cur.ring && cur.dot, JSON.stringify(cur));
    await page.screenshot({ path: path.join(SHOTS, `${look}-${width}-top.png`) });

    // header menu: open, close with Escape, focus returns to the button
    const menuBtn = page.locator("#menu-btn");
    await menuBtn.click(); await sleep(500);
    const opened = await page.evaluate(() => ({ hidden: document.getElementById("menu").hidden, open: document.getElementById("menu").classList.contains("open"), expanded: document.getElementById("menu-btn").getAttribute("aria-expanded") }));
    check(`${tag} menu opens from the header button`, !opened.hidden && opened.open && opened.expanded === "true", JSON.stringify(opened));

    // theme switching from the menu's theme grid
    const target = look === "glass" ? "manga" : "glass";
    await page.locator(`#look-grid button[data-id="${target}"]`).click();
    await page.waitForFunction((t) => document.documentElement.dataset.look === t, target, { timeout: 5000 }).catch(() => {});
    const sw = await state(page);
    const checked = await page.getAttribute(`#look-grid button[data-id="${target}"]`, "aria-checked");
    check(`${tag} theme switches from the menu to ${target}`, sw.look === target && sw.stored === target && checked === "true", JSON.stringify(sw) + " checked=" + checked);

    // keyboard in the theme grid: arrow keys move and apply the theme
    await page.locator(`#look-grid button[data-id="${target}"]`).focus();
    await page.keyboard.press("ArrowRight");
    await page.waitForFunction((t) => document.documentElement.dataset.look !== t, target, { timeout: 8000 }).catch(() => {});
    const kb = await state(page);
    check(`${tag} arrow keys in the theme grid change the theme`, kb.look !== target && kb.stored === kb.look, JSON.stringify(kb));
    await page.keyboard.press("Escape"); await sleep(1000);
    const closed = await page.evaluate(() => ({ hidden: document.getElementById("menu").hidden, focus: document.activeElement?.id }));
    check(`${tag} Escape closes the menu and returns focus to its button`, closed.hidden && closed.focus === "menu-btn", JSON.stringify(closed));

    // downloads: real release links, never actually downloaded (github answers 204, so the page stays put)
    const dmg = [];
    await page.route("https://github.com/**", (r) => { dmg.push(r.request().url()); r.fulfill({ status: 204, body: "" }); });
    const pill = page.locator("#download .go a.pill");
    const href = await pill.getAttribute("href");
    check(`${tag} download button points at the .dmg`, (href ?? "").endsWith(DMG), href);
    await pill.click(); await sleep(700);
    check(`${tag} download button requests the .dmg (aborted)`, dmg.some((u) => u.endsWith(DMG)), JSON.stringify(dmg));
    await page.locator("#download .caret-btn").first().click().catch(() => {});
    await page.locator("#dl-menu").first().waitFor({ state: "visible", timeout: 3000 }).catch(() => {});
    const sums = await page.getAttribute("#dl-menu [data-sums]", "href").catch(() => null);
    check(`${tag} download menu lists the checksum file`, /SHA256SUMS$/.test(sums ?? ""), String(sums));
    await page.keyboard.press("Escape"); await sleep(200);
    const srcHref = await page.getAttribute("#rel", "href").catch(() => null);
    check(`${tag} release link is shown and points at GitHub`, /^https:\/\/github\.com\/chandresh523\/deepti\/releases$/.test(srcHref ?? ""), String(srcHref));
    await page.unroute("https://github.com/**");

    // FAQ accordion: mouse and keyboard
    const sum = page.locator(".qs details").first().locator("summary");
    const settled = (want) => page.waitForFunction((w) => { const d = document.querySelector(".qs details"); return d.open === w && !d.dataset.busy; }, want, { timeout: 8000 }).then(() => true, () => false);
    await sum.click(); const opened2 = await settled(true);
    await sum.click(); const closed2 = await settled(false);
    check(`${tag} FAQ opens and closes on click`, opened2 && closed2, `opened=${opened2} closed=${closed2}`);
    await sum.focus(); await page.keyboard.press("Enter");
    check(`${tag} FAQ opens with Enter on its summary`, await settled(true));

    // the receipt replay
    await page.locator("#replay").scrollIntoViewIfNeeded();
    await page.locator("#replay").click(); await sleep(200);
    const playing = await page.evaluate(() => document.getElementById("stage").classList.contains("anim"));
    await page.waitForFunction(() => !document.getElementById("stage").classList.contains("anim"), null, { timeout: 15000 }).catch(() => {});
    const done = await page.evaluate(() => !document.getElementById("stage").classList.contains("anim"));
    check(`${tag} "Print it again" replays and finishes`, playing && done, `playing=${playing} done=${done}`);

    // nothing in the page opens from a blank click (Night has the scroll dive; other looks have none)
    const beforeBlank = await state(page);
    await page.mouse.click(width / 2, 620); await sleep(300);
    const blank = await state(page);
    check(`${tag} a blank click does nothing`, blank.home === beforeBlank.home && blank.stored === beforeBlank.stored && blank.toastText === beforeBlank.toastText && blank.look === beforeBlank.look, JSON.stringify(blank));

    const errs = log.errors.length + log.pageErrors.length;
    check(`${tag} no console errors, warnings or page errors`, errs === 0, [...log.errors, ...log.pageErrors].slice(0, 5).join(" | "));
    const bad = log.failed.filter((f) => !f.includes("github.com"));
    check(`${tag} no failed requests or HTTP errors`, bad.length === 0, bad.slice(0, 5).join(" | "));
    await page.screenshot({ path: path.join(SHOTS, `${look}-${width}-end.png`) });
  } finally { await ctx.close(); }
}

// Night only: the dive. Only a click on a letter of the live word enters that world.
async function diveFlow(browser, word, width) {
  const tag = `[dive ${word} ${width}]`;
  const i = WORDS.indexOf(word);
  const { ctx, page, log } = await open(browser, { width, look: "night" });
  try {
    await page.evaluate((i) => {
      const r = document.getElementById("dive").getBoundingClientRect();
      const span = r.height - innerHeight;
      window.scrollTo({ top: r.top + scrollY + span * (i + 0.6) / 4, behavior: "instant" });
    }, i);
    await page.waitForFunction((w) => { const el = document.querySelector(`.w-name[data-id="${w}"]`); return !!el && el.classList.contains("live") && document.documentElement.dataset.look === w; }, word, { timeout: 12000 }).catch(() => {});
    await sleep(500);
    const live = await page.evaluate((w) => document.querySelector(`.w-name[data-id="${w}"]`).classList.contains("live") && document.documentElement.dataset.look === w, word);
    check(`${tag} word is live and the page borrows its look`, live);
    if (!live) { await ctx.close(); return; }

    // the empty part of the scaled word box, the note and the stage: none of them may enter the world
    const blankPts = await page.evaluate(() => {
      const box = document.querySelector(".w-name.live").getBoundingClientRect();
      const pts = [];
      for (let fx = 0.04; fx < 1; fx += 0.12) for (let fy = 0.1; fy < 1; fy += 0.2) {
        const x = box.left + box.width * fx, y = box.top + box.height * fy;
        if (x < 1 || y < 1 || x > innerWidth - 1 || y > innerHeight - 1) continue;
        const hit = document.elementFromPoint(x, y);
        if (hit && !hit.closest(".ch") && !hit.closest(".top") && !hit.closest(".toast")) pts.push({ x, y, hit: hit.className || hit.tagName });
      }
      const note = document.querySelector(".worlds-note").getBoundingClientRect();
      pts.push({ x: note.left + 20, y: note.top + note.height / 2, hit: "note" });
      return pts.slice(0, 6);
    });
    // letters lean and grow toward the pointer, so each blank point is re-tested once the pointer rests on it
    let clicked = 0;
    for (const p of blankPts) {
      await page.mouse.move(p.x, p.y); await sleep(350);
      const stillBlank = await page.evaluate(([x, y]) => { const h = document.elementFromPoint(x, y); return !!h && !h.closest(".ch") && !h.closest(".top"); }, [p.x, p.y]);
      if (!stillBlank) continue;
      await page.mouse.down(); await page.mouse.up(); clicked++; await sleep(120);
    }
    await sleep(400);
    const afterBlank = await state(page);
    check(`${tag} clicks on empty space or the note do nothing (${clicked} points)`, clicked >= 3 && !afterBlank.toast && afterBlank.home === "night" && afterBlank.stored === "night", JSON.stringify(afterBlank) + " clicked=" + clicked);

    // the glyph itself
    const glyph = await page.evaluate(() => {
      for (const c of document.querySelectorAll(".w-name.live .ch")) {
        const r = c.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
        if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) continue;
        const hit = document.elementFromPoint(x, y);
        if (hit && hit.closest(".w-name.live .ch") === c) return { x, y };
      }
      return null;
    });
    check(`${tag} a letter of the word is hit-testable`, !!glyph);
    if (!glyph) { await ctx.close(); return; }
    await page.mouse.move(glyph.x, glyph.y); await sleep(150);
    const hover = await page.evaluate(() => document.getElementById("cursor").classList.contains("labelled") ? document.querySelector(".c-label").textContent : "");
    check(`${tag} hovering the letter shows the custom cursor label`, /^Stay in /.test(hover), `label="${hover}"`);
    await page.mouse.click(glyph.x, glyph.y); await sleep(400);
    const entered = await state(page);
    check(`${tag} clicking the letter keeps the world for the page`, entered.home === word && entered.stored === word, JSON.stringify(entered));
    check(`${tag} toast names the world`, entered.toast && entered.toastText.toLowerCase().includes(word) && entered.toastText.includes("for the whole page"), entered.toastText);
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    await sleep(1500);
    const kept = await state(page);
    check(`${tag} the world stays after scrolling back to the top`, kept.look === word, `look=${kept.look}`);
    const errs = log.errors.length + log.pageErrors.length;
    check(`${tag} no console errors or page errors`, errs === 0, [...log.errors, ...log.pageErrors].slice(0, 4).join(" | "));
  } finally { await ctx.close(); }
}

async function reducedFlow(browser, look) {
  const tag = `[reduced ${look}]`;
  const { ctx, page, log } = await open(browser, { width: 1440, reduced: true, look });
  try {
    const flat = await page.evaluate(() => ({ flat: document.documentElement.classList.contains("worlds-flat"), cursor: document.documentElement.classList.contains("has-cursor") }));
    check(`${tag} plain theme row replaces the pinned dive`, flat.flat && !flat.cursor, JSON.stringify(flat));
    if (look === "night") {
      const vis = await page.evaluate(() => ({ dive: getComputedStyle(document.querySelector(".dive")).display, row: getComputedStyle(document.querySelector(".worlds-static")).display, portals: document.querySelectorAll("#portals .portal").length }));
      check(`${tag} dive hidden, theme row shown`, vis.dive === "none" && vis.row === "block" && vis.portals === 4, JSON.stringify(vis));
      await page.locator('#portals .portal[data-id="manga"]').click();
      await page.waitForFunction(() => document.documentElement.dataset.look === "manga", null, { timeout: 4000 }).catch(() => {});
      check(`${tag} a theme row button switches the theme`, (await state(page)).look === "manga");
    }
    check(`${tag} no console errors or page errors`, log.errors.length + log.pageErrors.length === 0, [...log.errors, ...log.pageErrors].slice(0, 3).join(" | "));
  } finally { await ctx.close(); }
}

async function keyboardFlow(browser) {
  const { ctx, page, log } = await open(browser, { width: 1440, look: "night" });
  try {
    const seq = [];
    for (let k = 0; k < 14; k++) {
      await page.keyboard.press("Tab");
      seq.push(await page.evaluate(() => { const a = document.activeElement; return a.id || a.className || a.tagName; }));
    }
    check("keyboard: first Tab lands on the skip link", seq[0] === "skip", seq.slice(0, 3).join(", "));
    check("keyboard: header controls are reachable in order", seq.indexOf("menu-btn") > 0 && seq.indexOf("menu-btn") < 13, seq.join(", "));
    await page.evaluate(() => document.getElementById("menu-btn").focus());
    await page.keyboard.press("Enter"); await sleep(500);
    check("keyboard: Enter opens the menu", await page.evaluate(() => !document.getElementById("menu").hidden));
    await page.keyboard.press("Escape"); await sleep(1000);
    check("keyboard: Escape closes the menu", await page.evaluate(() => document.getElementById("menu").hidden));
    check("keyboard page errors", log.pageErrors.length === 0, log.pageErrors.join(" | "));
  } finally { await ctx.close(); }
}

const browser = await chromium.launch({ headless: true, executablePath: installedChromium(), args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const t0 = Date.now();
try {
  const guard = async (name, fn) => { try { await fn(); } catch (e) { check(name + " ran to the end", false, String(e.message).split("\n")[0]); } };
  for (const width of WIDTHS) for (const look of LOOKS) await guard(`[${look} ${width}]`, () => lookFlow(browser, look, width));
  for (const width of WIDTHS) for (const w of WORDS) await guard(`[dive ${w} ${width}]`, () => diveFlow(browser, w, width));
  for (const look of LOOKS) await guard(`[reduced ${look}]`, () => reducedFlow(browser, look));
  await guard("[keyboard]", () => keyboardFlow(browser));
} finally { await browser.close(); }
console.log(`\n${passes} passed, ${failures} failed in ${((Date.now() - t0) / 1000).toFixed(0)}s`);
if (envNotes.size) console.log(`environment notes (headless GPU, not page errors): ${envNotes.size} unique\n  ${[...envNotes].join("\n  ")}`);
process.exit(failures ? 1 : 0);
