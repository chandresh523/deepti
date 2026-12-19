// End-to-end check: launches the real Electron app and exercises every feature.
// Run: npm run build && node scripts/e2e.mjs
import { _electron as electron } from "playwright-core";
import { execFileSync, spawn } from "node:child_process";
import * as fs from "node:fs";
import { createFixture } from "./e2eFixture.mjs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const shots = process.env.SHOTS_DIR ?? path.join(os.tmpdir(), "agent-browser-shots");
fs.mkdirSync(shots, { recursive: true });
let failures = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `  ${detail}`}`);
  if (!ok) failures++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// fixture site ---------------------------------------------------------------
const fixture = createFixture();
// A throwaway profile: the run must not depend on (or change) the developer's saved theme, tabs or licence.
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "agent-browser-e2e-"));
// own port + token folder: the run never touches a Deepti you have open
const PORT = 3300 + (process.pid % 500);
const tokenDir = fs.mkdtempSync(path.join(os.tmpdir(), "agent-browser-e2e-token-"));
process.env.AB_CONTROL_PORT = String(PORT); process.env.AB_CONTROL_TOKEN_DIR = tokenDir; // inherited by every child (the MCP client too)
// Studio project (a static site in a git repo) and a Shield filter, seeded before launch.
const studioProject = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agent-browser-e2e-proj-")));
fs.writeFileSync(path.join(studioProject, "index.html"), "<!doctype html><title>Studio e2e</title><h1>Studio e2e</h1>");
const gitIn = (...a) => execFileSync("git", ["-c", "user.email=e2e@example.com", "-c", "user.name=e2e", ...a], { cwd: studioProject });
gitIn("init", "-q", "-b", "main"); gitIn("add", "-A"); gitIn("commit", "-qm", "init");
fs.writeFileSync(path.join(profile, "projects.json"), JSON.stringify({ version: 1, recent: [{ path: studioProject, openedAt: Date.now() }] }), { mode: 0o600 });
fs.writeFileSync(path.join(profile, "shield-filters.txt"), "||adhost.test^\n##.ad-slot\n");
const app = await electron.launch({ args: [root, `--user-data-dir=${profile}`], cwd: root, env: { ...process.env, AB_CONTROL_PORT: String(PORT), AB_CONTROL_TOKEN_DIR: tokenDir, AB_E2E: "1", AB_REQUIRE_SCRIPT_APPROVAL: "1", E2E_FLOW_TOKEN: "tok-from-env-8f3a9c", AGENT_BROWSER_HOME: profile, AGENT_BROWSER_SHIELD_LISTS: "off" } });
const mainErr = [];
app.process().stderr.on("data", (d) => { mainErr.push(String(d)); if (process.env.E2E_VERBOSE) process.stderr.write("[main] " + String(d)); });
app.process().on("exit", (c) => { if (process.env.E2E_VERBOSE) console.log("[main exit]", c); });
const win = await app.firstWindow();
const chromeErrors = [];
win.on("console", (m) => { if (["error", "warning"].includes(m.type())) chromeErrors.push(m.text()); });
win.on("pageerror", (e) => chromeErrors.push(String(e)));
await win.waitForSelector(".tab.active");
if (process.env.E2E_VERBOSE) await app.evaluate(({ app: a }) => { a.on("child-process-gone", (_e, d) => console.error("CPG " + JSON.stringify(d))); a.on("render-process-gone", (_e, wc, d) => console.error("RPG " + wc.getURL() + " " + JSON.stringify(d))); process.on("uncaughtException", (e) => console.error("UNCAUGHT " + (e && e.stack))); });
if (process.env.E2E_GLASS_CSS) { await win.evaluate(() => localStorage.setItem("ab.glass", "css")); await win.reload(); await win.waitForSelector(".tab.active"); await new Promise((r) => setTimeout(r, 1500)); }
await win.waitForFunction(() => document.documentElement.dataset.theme);
check("Glass is the default theme on a fresh profile", (await win.evaluate(() => document.documentElement.dataset.theme)) === "glass");
check("the theme menu lists Glass first", (await win.evaluate(() => document.querySelector(".theme-opt")?.dataset.id)) === "glass");
const gl = await win.evaluate(() => {
  const cs = (q) => getComputedStyle(document.querySelector(q));
  const alpha = (c) => { const m = c.match(/[\d.]+/g).map(Number); return m.length > 3 ? m[3] : 1; };
  const root = getComputedStyle(document.documentElement);
  const ed = document.querySelector(".ed") ?? document.querySelector(".term-host");
  return { onRed: root.getPropertyValue("--on-red").trim().toLowerCase(), onInk: root.getPropertyValue("--on-ink").trim().toLowerCase(),
    tabsR: parseFloat(cs(".tabs").borderTopLeftRadius), tabR: parseFloat(cs(".tab").borderTopLeftRadius), pad: parseFloat(cs(".tabs").paddingLeft),
    cursor: document.getElementById("ab-cursor") ? getComputedStyle(document.getElementById("ab-cursor")).display : "none",
    meterNum: cs(".meter-label").fontVariantNumeric, termA: ed ? alpha(getComputedStyle(ed).backgroundColor) : 1 };
});
check("Glass never uses pure #000/#fff for on-colour tokens", !["#000", "#000000", "#fff", "#ffffff"].includes(gl.onRed) && !["#000", "#000000", "#fff", "#ffffff"].includes(gl.onInk), JSON.stringify(gl));
check("Glass tab radius is concentric with its capsule (outer - padding)", Math.abs(gl.tabsR - gl.pad - gl.tabR) <= 0.5, JSON.stringify(gl));
check("Glass hides the droplet cursor", gl.cursor === "none", JSON.stringify(gl));
check("Glass numbers use tabular figures", gl.meterNum.includes("tabular-nums"), JSON.stringify(gl));
check("Glass code/terminal panes are at least 92% opaque", gl.termA >= 0.92, JSON.stringify(gl));
process.env.E2E_THEME ||= "manga"; // the older page-theme checks below were written against Manga
if (process.env.E2E_THEME) { await win.evaluate((t) => { localStorage.setItem("ab.theme", t); }, process.env.E2E_THEME).catch(() => {}); await win.click("#themes-btn"); await win.click(`.theme-opt[data-id="${process.env.E2E_THEME}"]`); await new Promise((r) => setTimeout(r, 900)); }
const setSize = (w, h) => app.evaluate(({ BrowserWindow }, [a, b]) => BrowserWindow.getAllWindows()[0].setSize(a, b), [w, h]);
const snap = async (name) => {
  await win.screenshot({ path: path.join(shots, `${name}-chrome.png`) });
  const png = await app.evaluate(async ({ BrowserWindow }) => {
    const v = BrowserWindow.getAllWindows()[0].getBrowserView();
    return v ? (await Promise.race([v.webContents.capturePage(), new Promise((r) => setTimeout(() => r(null), 3000))]))?.toPNG().toString("base64") ?? null : null;
  });
  if (png) fs.writeFileSync(path.join(shots, `${name}-page.png`), Buffer.from(png, "base64"));
};
const ctl = async (method, p, body, headers = {}) => {
  if (process.env.E2E_VERBOSE) console.log("[ctl]", method, p, body ? JSON.stringify(body).slice(0, 80) : "");
  const token = fs.readFileSync(path.join(tokenDir, "control-token"), "utf8").trim();
  const r = await fetch(`http://127.0.0.1:${PORT}${p}`, {
    method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, json: await r.json().catch(() => ({})) };
};
const viewWidth = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getBrowserView()?.getBounds().width);
const menuClick = (label) => app.evaluate(({ Menu }, l) => {
  const find = (items) => { for (const i of items) { if (i.label === l) return i; const f = i.submenu && find(i.submenu.items); if (f) return f; } };
  find(Menu.getApplicationMenu().items).click();
}, label);
const tabsNow = async () => (await ctl("GET", "/tabs")).json;
await setSize(1440, 900);
await sleep(600);
await snap("01-newtab");
check("starts on new-tab page", (await tabsNow()).tabs[0].isNewTab);
// navigation ------------------------------------------------------------------
await win.fill("#url", "localhost:4567");
await win.press("#url", "Enter");
await win.waitForFunction(() => document.querySelector(".tab.active .tab-title")?.textContent === "Fixture", null, { timeout: 8000 }).catch(() => {});
await sleep(800);
let { tabs, activeId } = await tabsNow();
check("omnibox navigates localhost", tabs[0].url === "http://localhost:4567/" && tabs[0].title === "Fixture", JSON.stringify(tabs[0]));
check("url bar reflects page", (await win.inputValue("#url")).includes("localhost:4567"));
// security ---------------------------------------------------------------------
const noTok = await fetch(`http://127.0.0.1:${PORT}/tabs`);
check("control API rejects missing token", noTok.status === 401);
const origin = await ctl("GET", "/tabs", undefined, { origin: "http://evil.test" });
check("control API rejects Origin header", origin.status === 403);
const file = await ctl("POST", `/tabs/${activeId}/navigate`, { url: "file:///etc/passwd" });
check("file:// navigation blocked", file.status === 400, JSON.stringify(file));
const tokenMode = fs.statSync(path.join(tokenDir, "control-token")).mode & 0o777;
check("token file is 0600", tokenMode === 0o600, tokenMode.toString(8));
// console/network capture ---------------------------------------------------------
const consoleRes = (await ctl("GET", `/tabs/${activeId}/console`)).json.records;
check("captures console.error", consoleRes.some((r) => r.level === "error" && r.text.includes("boom")));
check("captures uncaught exceptions", consoleRes.some((r) => r.level === "exception" && r.text.includes("uncaught fixture")));
const net = (await ctl("GET", `/tabs/${activeId}/network-errors`)).json.records;
check("network error has real url + method", net.some((r) => r.status === 404 && r.url.endsWith("/missing.json") && r.method === "GET"), JSON.stringify(net));
// agent view / click / approval ---------------------------------------------------
const view = (await ctl("GET", `/tabs/${activeId}/agent-view`)).json;
const saveRef = view.nodes.find((n) => n.name === "Save")?.ref;
const delRef = view.nodes.find((n) => n.name === "Delete account")?.ref;
check("agent view exposes refs", Boolean(saveRef && delRef), view.markdown);
const clicked = await ctl("POST", `/tabs/${activeId}/click`, { ref: saveRef });
await sleep(300);
check("agent click works", clicked.json.status === "clicked" && (await tabsNow()).tabs[0].title === "Saved", JSON.stringify(clicked.json));
const blocked = await ctl("POST", `/tabs/${activeId}/click`, { ref: delRef });
check("destructive click pauses for human", blocked.json.status === "paused_for_human");
await win.waitForSelector("#approval-dialog[open]", { timeout: 3000 });
check("approval dialog opens", true);
await snap("02-approval");
check("page view hidden (0 width) while approval modal open", (await viewWidth()) === 0);
await win.click("button[value=approve]");
await sleep(500);
await sleep(200);
check("page view restored after modal", (await viewWidth()) > 0);
check("approve performs the click", (await tabsNow()).tabs[0].title === "Deleted");
const bp = (await ctl("GET", `/tabs/${activeId}/bugpack`)).json.bugpack;
check("bugpack sealed", bp?.canonicalSha256?.length === 64);
await ctl("POST", `/tabs/${activeId}/navigate`, { url: "localhost:4567" });
await sleep(700);
const v2 = (await ctl("GET", `/tabs/${activeId}/agent-view`)).json;
await ctl("POST", `/tabs/${activeId}/click`, { ref: v2.nodes.find((n) => n.name === "Delete account").ref });
await win.waitForSelector("#approval-dialog[open]");
await win.click("button[value=deny]");
await sleep(400);
check("deny leaves page untouched", (await tabsNow()).tabs[0].title !== "Deleted");
// popups -> tabs --------------------------------------------------------------------
const before = (await tabsNow()).tabs.length;
await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getBrowserView().webContents.executeJavaScript("document.querySelector('a').click()"));
for (let i = 0; i < 30 && (await tabsNow()).tabs.length === before; i++) await sleep(150);
console.log('tabs after popup', (await tabsNow()).tabs.length, 'before', before, 'windows', app.windows().length);
check("target=_blank opens a tab, not a window", (await tabsNow()).tabs.length === before + 1 && (await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)) === 1);
// panel ------------------------------------------------------------------------------
await win.keyboard.press("Escape");
await win.click("#agent-toggle");
await sleep(700);
await snap("03-panel-view");
for (const pane of ["console", "network", "dom", "bugpack", "limits"]) {
  await win.click(`#panel-tabs button[data-pane=${pane}]`);
  await sleep(600);
  await snap(`04-panel-${pane}`);
}
const rect = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getBrowserView().getBounds());
const slot = await win.evaluate(() => { const r = document.querySelector("#viewport-slot").getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) }; });
check("page view bounds equal the docked slot", JSON.stringify(rect) === JSON.stringify(slot), `${JSON.stringify(rect)} vs ${JSON.stringify(slot)}`);
// limits / hibernate / lifecycle -----------------------------------------------------------
const id2 = (await tabsNow()).activeId;
check("cpu throttle rejects bad input", (await ctl("POST", `/tabs/${id2}/cpu`, { rate: 99 })).status === 400);
check("cpu throttle applies", (await ctl("POST", `/tabs/${id2}/cpu`, { rate: 4 })).status === 200);
await ctl("POST", `/tabs/${id2}/cpu`, { rate: 1 });
check("dom complexity", (await ctl("GET", `/tabs/${activeId}/dom-complexity`)).json.nodeCount > 0);
await ctl("POST", `/tabs/${activeId}/activate`);
await sleep(400);
await win.click("#freeze-tab");
await sleep(500);
check("freeze hibernates active tab + shows placeholder", (await tabsNow()).tabs.find((t) => t.id === activeId).state === "HIBERNATED" && await win.isVisible("#frozen"));
await snap("05-frozen");
await win.click("#wake-tab");
await sleep(1200);
check("wake restores tab", (await tabsNow()).tabs.find((t) => t.id === activeId).state !== "HIBERNATED" && !(await win.isVisible("#frozen")));
await win.click("#chaos-test");
await sleep(400);
check("chaos fuzz reports", (await win.textContent("#st-msg")).includes("fuzz"));
await win.click("#paint-heatmap");
await sleep(400);
check("heatmap toggles", (await win.getAttribute("#paint-heatmap", "aria-pressed")) === "true");
// close behaviour ----------------------------------------------------------------------------
for (const t of (await tabsNow()).tabs) await ctl("POST", `/tabs/${t.id}/close`);
await sleep(600);
const after = await tabsNow();
check("closing every tab leaves one live new tab", after.tabs.length === 1 && after.activeId === after.tabs[0].id && after.tabs[0].isNewTab);
await snap("06-final");
// menu accelerators / palette ----------------------------------------------------------------------
let n0 = (await tabsNow()).tabs.length;
await menuClick("New Tab");
await sleep(500);
check("menu: New Tab", (await tabsNow()).tabs.length === n0 + 1);
await menuClick("Close Tab");
await sleep(500);
check("menu: Close Tab closes the tab, not the window", (await tabsNow()).tabs.length === n0 && (await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)) === 1);
await menuClick("Command Palette");
await win.waitForSelector("#palette[open]");
check("palette: page view hidden while open", (await viewWidth()) === 0);
await win.fill("#palette-input", "new tab");
await win.press("#palette-input", "Enter");
await sleep(600);
check("palette: runs command", (await tabsNow()).tabs.length === n0 + 1 && (await viewWidth()) > 0);
const panelBefore = await win.isVisible("#agent-panel");
await menuClick("Toggle Agent Panel");
await sleep(300);
check("menu: toggles agent panel", (await win.isVisible("#agent-panel")) !== panelBefore);
await menuClick("Toggle Agent Panel");
// memory governor -----------------------------------------------------------------------------------
const gov = (await tabsNow()).activeId;
await ctl("POST", `/tabs/${gov}/memory`, { bytes: 64 * 1048576 });
void ctl("POST", `/tabs/${gov}/navigate`, { url: "localhost:4567/leak" }).catch(() => {}); // pauses mid-load by design
await win.waitForSelector("#oom-banner:not([hidden])", { timeout: 15000 }).catch(() => {});
check("governor: OOM banner appears", await win.isVisible("#oom-banner"));
check("governor: tab paused", (await tabsNow()).tabs.find((t) => t.id === gov).state === "PAUSED");
await snap("07-oom");
await ctl("POST", `/tabs/${gov}/memory`, { bytes: 2048 * 1048576 });
await win.click("#oom-resume");
await sleep(600);
check("governor: resume returns tab to ACTIVE", (await tabsNow()).tabs.find((t) => t.id === gov).state === "ACTIVE" && !(await win.isVisible("#oom-banner")));
await win.evaluate(() => window.agentBrowser.createTab(""));
await sleep(300);
check("ipc createTab", (await tabsNow()).tabs.length >= 2);
// OAuth-style popup + shared session ---------------------------------------------------------------
const pid = (await tabsNow()).activeId;
await ctl("POST", `/tabs/${pid}/navigate`, { url: "localhost:4567/popup-parent" });
await sleep(900);
await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getBrowserView().webContents.executeJavaScript("document.querySelector('button').click()", true));
for (let i = 0; i < 30 && (await tabsNow()).tabs.find((t) => t.id === pid).title !== "got-signin"; i++) await sleep(200);
check("window.open popup keeps window.opener (OAuth/2FA popups work)", (await tabsNow()).tabs.find((t) => t.id === pid).title === "got-signin");
await ctl("POST", `/tabs/${pid}/navigate`, { url: "localhost:4567/setcookie" });
await sleep(500);
const cid = (await ctl("POST", "/tabs", { url: "localhost:4567/whoami" })).json.id;
await sleep(1200);
const who = (await tabsNow()).tabs.find((t) => t.id === cid);
check("a new tab shares the login session", who.title === "cookie-shared", who.title);
const uaPage = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getBrowserView().webContents.executeJavaScript("navigator.userAgent"));
check("user agent no longer says Electron", !/Electron/u.test(uaPage), uaPage);
// agent typing / keys / scroll / find -----------------------------------------------------------------
const fid = (await tabsNow()).activeId;
await ctl("POST", `/tabs/${fid}/navigate`, { url: "localhost:4567/form" });
await sleep(900);
const fview = (await ctl("GET", `/tabs/${fid}/agent-view`)).json;
const box = fview.nodes.find((n) => n.name === "Search box");
const pw = fview.nodes.find((n) => n.name === "Secret");
check("agent view lists textboxes", Boolean(box && pw), JSON.stringify(fview.nodes.slice(0, 4)));
const typed = (await ctl("POST", `/tabs/${fid}/type`, { ref: box.ref, text: "hello agent", submit: true })).json;
await sleep(300);
const ftitle = (await tabsNow()).tabs.find((t) => t.id === fid).title;
check("agent can type into a field and press Enter", typed.status === "typed" && ftitle === "typed:hello agent|enter", `${JSON.stringify(typed)} ${ftitle}`);
const pwResult = (await ctl("POST", `/tabs/${fid}/type`, { ref: pw.ref, text: "hunter2" })).json;
check("agent cannot type into password fields", pwResult.status === "blocked_sensitive_field", JSON.stringify(pwResult));
await ctl("POST", `/tabs/${fid}/scroll`, { dy: 800 });
await sleep(300);
const sy = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getBrowserView().webContents.executeJavaScript("scrollY"));
check("agent can scroll the page", sy >= 700, String(sy));
check("unsupported keys are rejected", (await ctl("POST", `/tabs/${fid}/key`, { key: "F13" })).json.status === "unsupported_key");
// screenshots + mouse (canvas games) --------------------------------------------------------------------
await ctl("POST", `/tabs/${fid}/navigate`, { url: "localhost:4567/canvas" });
await sleep(900);
const shot = (await ctl("GET", `/tabs/${fid}/screenshot`)).json;
const jpeg = Buffer.from(shot.image ?? "", "base64");
check("screenshot returns a real JPEG sized to the page", shot.mimeType === "image/jpeg" && jpeg[0] === 0xff && jpeg[1] === 0xd8 && jpeg.length > 1000 && shot.width > 300, `${shot.width}x${shot.height} ${jpeg.length}B`);
await ctl("POST", `/tabs/${fid}/mouse`, { action: "click", x: 120, y: 80 });
await sleep(250);
check("mouse click lands at page coordinates", (await tabsNow()).tabs.find((t) => t.id === fid).title === "click:120,80");
await ctl("POST", `/tabs/${fid}/mouse`, { action: "drag", x: 50, y: 100, toX: 250, toY: 140, holdMs: 400 });
await sleep(300);
check("mouse drag with hold presses, moves and releases", (await tabsNow()).tabs.find((t) => t.id === fid).title === "drag:50>250:held", (await tabsNow()).tabs.find((t) => t.id === fid).title);
const strip = (await ctl("GET", `/tabs/${fid}/screenshot?frames=3&intervalMs=100`)).json;
check("filmstrip returns several timed frames", strip.frames?.length === 3 && strip.frames[2].at === "+200ms" && strip.frames.every((f) => f.image.length > 1000), JSON.stringify(strip).slice(0, 120));
check("mouse outside the page is rejected", (await ctl("POST", `/tabs/${fid}/mouse`, { action: "click", x: 99999, y: 5 })).json.status === "out_of_bounds");
// agent view diff ----------------------------------------------------------------------------------
await ctl("POST", `/tabs/${fid}/navigate`, { url: "localhost:4567/form" });
await sleep(900);
const dv0 = (await ctl("GET", `/tabs/${fid}/agent-view`)).json;
check("plain agent view still returns nodes and markdown", Boolean(dv0.nodes?.length) && dv0.markdown.includes("## Actions"));
await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getBrowserView().webContents.executeJavaScript("document.body.insertAdjacentHTML('afterbegin','<button>Brand new</button>')"));
await sleep(500);
const dv1 = (await ctl("GET", `/tabs/${fid}/agent-view?diff=1`)).json;
check("second diff request returns only the added button", !dv1.nodes && dv1.diff?.added.some((n) => n.name === "Brand new") && dv1.diff.removed.length === 0 && dv1.estimatedTokens < dv0.estimatedTokens + 50, JSON.stringify(dv1.diff)?.slice(0, 160));
const dv2 = (await ctl("GET", `/tabs/${fid}/agent-view?diff=1`)).json;
check("unchanged page gives an empty diff", dv2.diff?.added.length === 0 && dv2.diff?.changed.length === 0, JSON.stringify(dv2.diff)?.slice(0, 120));
const stale = (await ctl("POST", `/tabs/${fid}/click`, { ref: dv1.diff.added[0].ref })).json;
check("diff mode keeps refs clickable", stale.status === "clicked", JSON.stringify(stale));
await ctl("POST", `/tabs/${fid}/navigate`, { url: "localhost:4567/setcookie" });
await sleep(700);
const dv3 = (await ctl("GET", `/tabs/${fid}/agent-view?diff=1`)).json;
check("diff after navigation returns the full view", Boolean(dv3.nodes) && /navigated/u.test(dv3.diffBaseline?.reason ?? ""), JSON.stringify(dv3.diffBaseline));
// scoped screenshots ---------------------------------------------------------------------------------
await ctl("POST", `/tabs/${fid}/navigate`, { url: "localhost:4567/swatch" });
await sleep(1000);
const sview = (await ctl("GET", `/tabs/${fid}/agent-view`)).json;
const swatch = sview.nodes.find((n) => n.name === "Red swatch");
const pixel = (b64) => app.evaluate(({ nativeImage }, data) => {
  const img = nativeImage.createFromBuffer(Buffer.from(data, "base64"));
  const { width, height } = img.getSize();
  const bmp = img.toBitmap();
  const i = (Math.floor(height / 2) * width + 8) * 4;
  return { width, height, r: bmp[i + 2], g: bmp[i + 1], b: bmp[i] };
}, b64);
const elShot = (await ctl("GET", `/tabs/${fid}/screenshot?ref=${encodeURIComponent(swatch.ref)}&format=png`)).json;
const px = await pixel(elShot.image);
check("ref screenshot captures just that element (off-screen element scrolled into view)", elShot.mimeType === "image/png" && Math.abs(elShot.width - 200) <= 2 && Math.abs(elShot.height - 100) <= 2 && px.r > 150 && px.g < 90, JSON.stringify({ w: elShot.width, h: elShot.height, px }));
const clipShot = (await ctl("GET", `/tabs/${fid}/screenshot?clip=0,0,120,60&quality=40`)).json;
check("clip screenshot is exactly the requested size at 1x", clipShot.width === 120 && clipShot.height === 60 && clipShot.origin?.x === 0, JSON.stringify({ w: clipShot.width, h: clipShot.height }));
const full = (await ctl("GET", `/tabs/${fid}/screenshot`)).json;
const fullImg = await app.evaluate(({ nativeImage }, d) => nativeImage.createFromBuffer(Buffer.from(d, "base64")).getSize(), full.image);
check("full screenshot is downscaled to CSS pixels (not 2x)", fullImg.width === full.width && fullImg.height === full.height, JSON.stringify(fullImg));
check("a tiny clip costs far fewer bytes than the full page", clipShot.image.length * 5 < full.image.length, `${clipShot.image.length} vs ${full.image.length}`);
check("bad clip / ref are rejected", (await ctl("GET", `/tabs/${fid}/screenshot?clip=9999,9999,10,10`)).status >= 400 && (await ctl("GET", `/tabs/${fid}/screenshot?ref=nope`)).status >= 400);
// bugpack report ---------------------------------------------------------------------------------------
await ctl("POST", `/tabs/${fid}/navigate`, { url: "localhost:4567/bugs" });
await sleep(1500);
const bug = (await ctl("GET", `/tabs/${fid}/bugpack-report`)).json;
const md = bug.markdown ?? "";
check("bugpack report has failed requests, console, DOM and page-state sections", ["## Failed network requests", "## Console errors & warnings", "## DOM / layout warnings", "## Page state (compact agent view)", "## Memory"].every((h) => md.includes(h)), md.slice(0, 200));
check("bugpack includes the 500 with response + request headers and body", /- 500 POST .*\/api\/boom/u.test(md) && md.includes("x-trace=ok") && md.includes('"name":"ann"'), md.slice(0, 600));
check("bugpack flags CORS and refused connections", md.includes("CORS:") && /FAILED GET http:\/\/localhost:1\/refused/u.test(md), md);
check("bugpack collapses repeated console errors", /×3 Widget exploded/u.test(md), md);
check("bugpack redacts tokens, cookies and passwords", !/abc123|sekret-token|hunter2/u.test(md) && md.includes("authorization=[redacted]"), md.split("\n").filter((l) => /500|authorization|boom/u.test(l)).join(" | "));
const bugJson = (await ctl("GET", `/tabs/${fid}/bugpack-report?format=json&profile=0`)).json;
check("bugpack JSON format matches the schema", bugJson.schema === "agent-browser.bugpack.report" && bugJson.summary.failedRequests >= 3 && bugJson.agentView.url.includes("/bugs"), JSON.stringify(bugJson.summary));
// chess board reader --------------------------------------------------------------------------------
await ctl("POST", `/tabs/${fid}/navigate`, { url: "localhost:4567/lichess" });
await sleep(900);
const cb = (await ctl("GET", `/tabs/${fid}/chess-board`)).json;
const byName = Object.fromEntries((cb.pieces ?? []).map((p) => [p.piece, p.square]));
check("chess board is read from lichess DOM (black orientation)", cb.site === "lichess" && cb.orientation === "black" && byName.K === "e1" && byName.k === "d8" && byName.R === "a1", JSON.stringify(cb).slice(0, 200));
const { squareCenter } = await import("../dist/mcp/chess.js");
const target = squareCenter(cb, "e1");
await ctl("POST", `/tabs/${fid}/mouse`, { action: "click", ...target });
await sleep(250);
check("clicking a square's computed centre hits that square", (await tabsNow()).tabs.find((t) => t.id === fid).title === "3,0", (await tabsNow()).tabs.find((t) => t.id === fid).title);
await ctl("POST", `/tabs/${fid}/navigate`, { url: "localhost:4567/form" });
await sleep(700);
check("non-chess pages give a clear error", (await ctl("GET", `/tabs/${fid}/chess-board`)).status >= 400);
// structured DOM + rendering diagnostics ---------------------------------------------------------------
await ctl("POST", `/tabs/${fid}/navigate`, { url: "localhost:4567/heavy" });
await sleep(1200);
const dom = (await ctl("GET", `/tabs/${fid}/dom-complexity`)).json;
const glow = dom.heavyElements?.find((h) => h.selector === "#glow");
check("DOM report flags layered shadows with selector + bbox", Boolean(glow) && glow.reasons.some((r) => /layered box-shadows/u.test(r)) && glow.bbox.width === 100, JSON.stringify(dom.heavyElements)?.slice(0, 200));
check("DOM report flags blur filters", dom.heavyElements?.some((h) => h.reasons.some((r) => /expensive filter/u.test(r))), "");
check("DOM report finds the large flex subtree", dom.largeSubtrees?.some((s) => s.selector === "#big" && s.descendants >= 220), JSON.stringify(dom.largeSubtrees)?.slice(0, 160));
const prof = (await ctl("GET", `/tabs/${fid}/rendering-profile?durationMs=1500`)).json;
const spin = prof.repaint?.hotspots?.find((h) => h.selector === "#spinner");
check("profiler finds the repaint hotspot by selector", Boolean(spin) && spin.paintsPerSec > 10 && spin.bbox?.width === 60, JSON.stringify(prof.repaint)?.slice(0, 220));
check("profiler reports layout shifts with the offending selector", prof.layoutShifts?.cls > 0 && prof.layoutShifts.topOffenders.some((o) => o.selector === "#content"), JSON.stringify(prof.layoutShifts)?.slice(0, 200));
check("profiler gives actionable advice", prof.advice?.some((a) => a.includes("#spinner")) && prof.advice?.some((a) => a.includes("CLS")), JSON.stringify(prof.advice)?.slice(0, 200));
check("profiling does not inject the page skin while it is off (the default)", (await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getBrowserView().webContents.executeJavaScript("typeof window.__abTheme"))) === "undefined", "");
// workspace presets + dual memory telemetry -------------------------------------------------------------
const tdesc = () => tabsNow().then((t) => t.tabs.find((x) => x.id === fid));
let st = (await ctl("POST", `/tabs/${fid}/preset`, { preset: "strict-mobile" })).json;
check("preset strict-mobile sets 256 MB and 4x CPU", st.memoryLimitBytes === 256 * 1048576 && st.cpuLimitPercent === 4 && st.preset === "strict-mobile", JSON.stringify([st.memoryLimitBytes, st.cpuLimitPercent, st.preset]));
st = (await ctl("POST", `/tabs/${fid}/preset`, { preset: "heavy-sandbox" })).json;
check("preset heavy-sandbox sets 2048 MB and 1x CPU", st.memoryLimitBytes === 2048 * 1048576 && st.cpuLimitPercent === 1, JSON.stringify([st.memoryLimitBytes, st.cpuLimitPercent]));
check("unknown preset is rejected", (await ctl("POST", `/tabs/${fid}/preset`, { preset: "__proto__" })).status >= 400);
await ctl("POST", `/tabs/${fid}/preset`, { preset: "balanced" });
await sleep(2200);
const td = await tdesc();
check("tab reports both JS heap and OS process memory", td.jsHeapUsedBytes > 0 && td.rssBytes > td.jsHeapUsedBytes && td.rssWarnBytes > 0 && td.preset === "balanced", JSON.stringify([td.jsHeapUsedBytes, td.rssBytes, td.preset]));
await win.click("#meter");
await win.waitForSelector("text=WORKSPACE PRESET");
const meterText = await win.evaluate(() => document.querySelector("#meter").textContent);
check("toolbar meter shows JS heap and OS process memory", /JS .* MB \/ .* MB/u.test(meterText) && /OS \d+ MB/u.test(meterText), meterText);
check("Limits pane lists presets and both memory readouts", (await win.locator("text=OS process (renderer RSS)").count()) > 0 && (await win.locator("button:has-text('Strict Mobile')").count()) > 0);
await win.click("button:has-text('Strict Mobile')");
await sleep(600);
check("clicking a preset in the UI applies it", (await tdesc()).preset === "strict-mobile");
await ctl("POST", `/tabs/${fid}/preset`, { preset: "balanced" });
const pageEval2 = (code) => app.evaluate(({ BrowserWindow }, c) => BrowserWindow.getAllWindows()[0].getBrowserView().webContents.executeJavaScript(c), code);
// agent page scripts: off by default, human-approved every time ----------------------------------------
await ctl("POST", `/tabs/${fid}/navigate`, { url: "localhost:4567/form" });
await sleep(800);
const off = (await ctl("POST", `/tabs/${fid}/script`, { script: "return 1" })).json;
check("page scripts are disabled by default", off.status === "disabled", JSON.stringify(off));
await win.evaluate(() => window.agentBrowser.setScriptsEnabled(true));
check("oversized scripts are rejected", (await ctl("POST", `/tabs/${fid}/script`, { script: "x".repeat(20001) })).status >= 400);
const botScript = "window.__ticks = 0; abLog('bot start'); abEvery(() => { window.__ticks++; }, 20); return { answer: 6 * 7 };";
const runPromise = ctl("POST", `/tabs/${fid}/script`, { script: botScript });
await win.waitForSelector("#script-dialog[open]");
const dialogText = await win.evaluate(() => document.querySelector("#script-dialog").textContent);
check("approval dialog shows the origin and the full script", dialogText.includes("localhost:4567") && dialogText.includes("window.__ticks = 0"), dialogText.slice(0, 160));
const bounds = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getBrowserView().getBounds());
check("page view is hidden while the script dialog is open", bounds.width === 0 && bounds.height === 0, JSON.stringify(bounds));
const guesses = await Promise.all(["/script/approve", `/tabs/${fid}/script/approve`, `/tabs/${fid}/script-approval`, "/script/resolve", `/tabs/${fid}/approve`, "/approval"].map((p2) => ctl("POST", p2, { approved: true, id: "x" })));
check("the agent cannot approve its own script over HTTP", guesses.every((g) => g.status === 404 || g.status === 400));
await sleep(300);
const stillPending = await Promise.race([runPromise.then(() => "resolved"), sleep(300).then(() => "pending")]);
check("script stays pending until the human decides", stillPending === "pending");
await win.click("#script-dialog button[value=approve]");
const ran = (await runPromise).json;
check("approved script runs in the page and returns its value", ran.status === "ran" && ran.value === '{"answer":42}' && ran.logs?.includes("bot start"), JSON.stringify(ran));
await sleep(200);
const t1 = await pageEval2("window.__ticks");
await sleep(200);
const t2 = await pageEval2("window.__ticks");
check("script loops keep running after the call returns", t2 > t1 && t1 > 0, `${t1} -> ${t2}`);
const out = (await ctl("GET", `/tabs/${fid}/script-output`)).json;
check("script output is readable", out.logs?.includes("bot start"), JSON.stringify(out));
await ctl("POST", `/tabs/${fid}/script-stop`);
await sleep(100);
const s1 = await pageEval2("window.__ticks");
await sleep(250);
check("stop tool cancels the script's loops", (await pageEval2("window.__ticks")) === s1);
const denyPromise = ctl("POST", `/tabs/${fid}/script`, { script: "window.__pwned = true; return 1" });
await win.waitForSelector("#script-dialog[open]");
await win.click("#script-dialog button[value=deny]");
check("denied script does not run", (await denyPromise).json.status === "denied" && (await pageEval2("window.__pwned === undefined")) === true);
const escPromise = ctl("POST", `/tabs/${fid}/script`, { script: "window.__pwned2 = true" });
await win.waitForSelector("#script-dialog[open]");
await win.keyboard.press("Escape");
check("closing the dialog (Esc) counts as deny", (await escPromise).json.status === "denied" && (await pageEval2("window.__pwned2 === undefined")) === true);
await win.evaluate(() => window.agentBrowser.setScriptsEnabled(false));
check("turning the setting off blocks scripts again", (await ctl("POST", `/tabs/${fid}/script`, { script: "return 1" })).json.status === "disabled");
// living dot background ---------------------------------------------------------------------------------
const dotHash = () => win.evaluate(() => { const u = document.getElementById("ab-dots").toDataURL("image/png"); let h = 0; for (let i = 0; i < u.length; i += 7) h = (h * 31 + u.charCodeAt(i)) | 0; return h; });
await win.evaluate(() => window.__dots.cursor(null));
await sleep(1500);
const dotsRest = await dotHash();
await win.evaluate(() => window.__dots.cursor(300, 40));
await sleep(400);
check("dots (incl. tab/toolbar area) react to the cursor", (await dotHash()) !== dotsRest);
await win.evaluate(() => window.__dots.cursor(null));
await sleep(1200);
const settled = await dotHash(), idleNow = await win.evaluate(() => window.__dots.stats().running);
check("dots settle back and the loop sleeps when idle", settled === dotsRest && !idleNow, `same=${settled === dotsRest} running=${idleNow}`);
// manga page theme ------------------------------------------------------------------------------------
const pageEval = (code) => app.evaluate(({ BrowserWindow }, c) => BrowserWindow.getAllWindows()[0].getBrowserView().webContents.executeJavaScript(c), code);
const PROBE = "JSON.stringify({bg:(getComputedStyle(document.documentElement).backgroundColor!=='rgba(0, 0, 0, 0)'?getComputedStyle(document.documentElement):getComputedStyle(document.body)).backgroundColor,fg:getComputedStyle(document.querySelector('p')).color,link:getComputedStyle(document.querySelector('a')).color,font:getComputedStyle(document.querySelector('p')).fontFamily,img:getComputedStyle(document.querySelector('img')).filter,btn:getComputedStyle(document.querySelector('button')).backgroundColor})";
check("the page skin is off by default (websites render as their authors made them)", (await win.getAttribute("#theme-toggle", "aria-pressed")) === "false");
await win.click("#theme-toggle"); // the checks below are about the skin, so opt in
await sleep(300);
await ctl("POST", `/tabs/${fid}/navigate`, { url: "localhost:4567/themed" });
await sleep(1500);
const themed = JSON.parse(await pageEval(PROBE));
const creamish = (c) => { const m = /rgb\((\d+), (\d+), (\d+)\)/.exec(c); return !!m && +m[1] > 210 && +m[1] < 250 && +m[3] < +m[1] - 20; };
check("page background becomes cream", creamish(themed.bg), JSON.stringify(themed));
check("page text becomes dark warm ink", themed.fg === "rgb(51, 49, 45)", themed.fg);
check("links and saturated buttons become the red accent", themed.link === "rgb(215, 38, 30)" && themed.btn === "rgb(215, 38, 30)", JSON.stringify(themed));
check("page font matches the browser", /Hiragino/u.test(themed.font), themed.font);
check("images are left untouched", themed.img === "none" && (await pageEval("document.querySelector('img').style.cssText")) === "", themed.img);
const dotsCanvas = "(() => { const c = [...document.documentElement.children].find((e) => e.tagName === 'CANVAS' && e.style.pointerEvents === 'none'); if (!c) return null; const u = c.toDataURL(); return { z: c.style.zIndex, pos: c.style.position, h: u.length, hash: [...u].reduce((a, ch, i) => (i % 11 ? a : (a * 31 + ch.charCodeAt(0)) | 0), 0), bodyBg: getComputedStyle(document.body).backgroundColor }; })()";
const pageMouse = (x, y) => app.evaluate(({ BrowserWindow }, p) => BrowserWindow.getAllWindows()[0].getBrowserView().webContents.sendInputEvent({ type: "mouseMove", x: p.x, y: p.y }), { x, y });
const dotsRestState = await pageEval(dotsCanvas);
check("website gets a fixed dot canvas BEHIND the page (z-index -1) with a see-through body", dotsRestState?.z === "-1" && dotsRestState.pos === "fixed" && dotsRestState.bodyBg === "rgba(0, 0, 0, 0)", JSON.stringify(dotsRestState));
await pageMouse(200, 150);
await pageMouse(210, 155);
await sleep(300);
const dotsMoved = await pageEval(dotsCanvas);
check("website dots react to the cursor", dotsMoved && dotsMoved.hash !== dotsRestState.hash, JSON.stringify(dotsMoved));
const inkInLink = "(() => { const c = [...document.documentElement.children].find((e) => e.tagName === 'CANVAS' && e.style.pointerEvents === 'none'); const r = document.querySelector('a').getBoundingClientRect(); const k = c.width / innerWidth; const d = c.getContext('2d').getImageData(Math.floor(r.left * k), Math.floor(r.top * k), Math.ceil(r.width * k), Math.ceil(r.height * k)).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i] - 241) + Math.abs(d[i + 1] - 232) + Math.abs(d[i + 2] - 208) > 12) n++; return n; })()";
const linkBox = JSON.parse(await pageEval("JSON.stringify((() => { const r = document.querySelector('a').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })())"));
await pageMouse(900, 600);
await sleep(1200);
const dotsRestInLink = await pageEval(inkInLink);
await pageMouse(linkBox.x - 2, linkBox.y);
await pageMouse(linkBox.x, linkBox.y);
await sleep(700);
const dotsOnLink = await pageEval(inkInLink);
check("dots clear out of the word the cursor is over", dotsRestInLink > 0 && dotsOnLink < dotsRestInLink * 0.1, `rest=${dotsRestInLink} hover=${dotsOnLink}`);
check("dark-page rule: buttons keep their own background over the dots", (await pageEval("getComputedStyle(document.querySelector('button')).backgroundColor")) !== "rgba(0, 0, 0, 0)");
await win.click("#theme-toggle");
await sleep(600);
const plain = JSON.parse(await pageEval(PROBE));
check("website dot overlay is removed when the theme is off", (await pageEval(dotsCanvas)) === null);
check("theme off restores original colours and fonts", plain.bg === "rgb(255, 255, 255)" && plain.link === "rgb(0, 0, 238)" && !/Hiragino/u.test(plain.font), JSON.stringify(plain));
await win.click("#theme-toggle");
await sleep(1200);
check("theme toggles back on", creamish(JSON.parse(await pageEval(PROBE)).bg));
await pageEval("document.body.appendChild(Object.assign(document.createElement('div'),{id:'late',textContent:'late',style:'background:#fff;color:#00f'}))");
await sleep(500);
check("dynamically added content is themed", (await pageEval("getComputedStyle(document.getElementById('late')).backgroundColor")) === "rgb(241, 232, 208)");
await ctl("POST", `/tabs/${fid}/navigate`, { url: "localhost:4567/setcookie" });
await sleep(900);
check("theme persists across navigation", (await pageEval("getComputedStyle(document.body).fontFamily")).includes("Hiragino"));
// embedded terminal --------------------------------------------------------------------------------
await win.click("#term-toggle");
await win.waitForSelector("#terminal-dock:not([hidden])");
await sleep(1200);
const termText = () => win.evaluate(() => document.querySelector(".term-pane:not([hidden]) .xterm-rows")?.innerText ?? "");
await win.keyboard.type("echo hello-$((2+3))");
await win.keyboard.press("Enter");
for (let i = 0; i < 40 && !(await termText()).includes("hello-5"); i++) await sleep(150);
check("terminal runs commands in a real shell", (await termText()).includes("hello-5"), (await termText()).slice(-200));
await win.keyboard.type("stty size | tr ' ' x");
await win.keyboard.press("Enter");
for (let i = 0; i < 30 && !/^\d+x\d+$/mu.test(await termText()); i++) await sleep(150);
const dims = /^(\d+)x(\d+)$/mu.exec(await termText());
check("pty size matches the dock", Boolean(dims) && Number(dims[2]) > 20 && Number(dims[1]) >= 5, JSON.stringify(dims));
const slot2 = await win.evaluate(() => { const r = document.querySelector("#viewport-slot").getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) }; });
const rect2 = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getBrowserView().getBounds());
check("page view shrinks to fit above the terminal", JSON.stringify(slot2) === JSON.stringify(rect2) && slot2.height < 700, `${JSON.stringify(slot2)} ${JSON.stringify(rect2)}`);
check("terminal is not reachable over HTTP", (await ctl("POST", "/term/write", { data: "x" })).status === 404);
await snap("08-terminal");
// terminal tabs: two shells that do not share anything
const typeLine = async (line, want) => { await win.keyboard.type(line); await win.keyboard.press("Enter"); for (let i = 0; i < 40 && !(await termText()).includes(want); i++) await sleep(150); };
await win.click("#term-new");
await sleep(1200);
await typeLine("echo second-$((40+2))", "second-42");
check("a second terminal tab runs its own shell", (await termText()).includes("second-42") && !(await termText()).includes("hello-5"));
await win.click(".term-pick >> nth=0");
await sleep(300);
check("the first tab kept its output", (await termText()).includes("hello-5") && !(await termText()).includes("second-42"));
await win.click(".term-x >> nth=1");
await sleep(400);
await typeLine("echo alive-$((6*7))", "alive-42");
check("closing one tab leaves the other running", (await win.locator(".term-pick").count()) === 1 && (await termText()).includes("alive-42"));
await win.click("#term-toggle");
await sleep(400);
check("terminal dock closes", !(await win.isVisible("#terminal-dock")));
// New Tab arcade + leaderboard + supporter themes ----------------------------------------------------
{
  await win.evaluate(() => window.agentBrowser.createTab(""));
  await sleep(1200);
  const nt = (code) => app.evaluate(({ BrowserWindow }, c) => BrowserWindow.getAllWindows()[0].getBrowserView().webContents.executeJavaScript(c), code);
  const key = (code) => nt(`window.dispatchEvent(new KeyboardEvent("keydown",{code:${JSON.stringify(code)},bubbles:true}));window.dispatchEvent(new KeyboardEvent("keyup",{code:${JSON.stringify(code)},bubbles:true}))`);
  await win.evaluate(() => document.querySelector('.theme-opt[data-id="manga"]')?.click());
  await sleep(500);
  check("new tab hero is the active theme's game (manga: KAGE SLASH)", (await nt(`document.getElementById("g-title").innerText.replace(/\\s+/g," ")`)) === "KAGE SLASH");
  check("game bridge exists on the New Tab page", (await nt(`typeof window.abGames`)) === "object");
  // the game opens only from the game itself: a click on the empty panel does nothing
  await nt(`document.getElementById("portal").dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 3, clientY: 3 }))`);
  await sleep(300);
  check("clicking empty hero space does not open the game", (await nt(`document.getElementById("portal").classList.contains("expanded")`)) === false);
  await nt(`document.getElementById("g-preview").click()`);
  await sleep(900);
  const box = await nt(`(() => { const r = document.getElementById("g-canvas").getBoundingClientRect(); return { w: r.width, h: r.height, vw: innerWidth, vh: innerHeight, ex: document.getElementById("portal").classList.contains("expanded") }; })()`);
  check("hero expands to fill the New Tab viewport", box.ex && box.w >= box.vw - 2 && box.h >= box.vh - 60, JSON.stringify(box));
  check("other tabs and agents keep running (tab list intact)", (await tabsNow()).tabs.length >= 2);
  await win.evaluate(() => window.agentBrowser && 0);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send("agent:notify", { kind: "done", title: "Test agent finished", detail: "3 browser actions completed", calls: 3 }));
  await sleep(700);
  const pillBox = await win.evaluate(() => { const p = document.getElementById("agent-pill"); const r = p.getBoundingClientRect(); const slot = document.getElementById("viewport-slot").getBoundingClientRect(); return { shown: !p.hidden, top: r.top, slotBottom: slot.bottom }; });
  check("agent:notify pill stays visible outside the expanded game", pillBox.shown && pillBox.top >= pillBox.slotBottom - 1, JSON.stringify(pillBox));
  await key("Space");
  await sleep(500);
  check("game starts and is ranked on a seed", (await nt(`document.getElementById("portal").dataset.state`)) === "playing");
  await key("Space"); // one real input: a run with none is (correctly) not ranked
  for (let i = 0; i < 40 && (await nt(`document.getElementById("portal").dataset.state`)) === "playing"; i++) await sleep(300); // no input: runs into the first obstacle
  const over = await nt(`document.querySelector(".g-overlay").innerText.replace(/\\s+/g," ")`);
  check("run ends and the score is ranked locally", /GAME OVER/u.test(over) && /RANK #1 · LOCAL · HUMAN|Survive 3 seconds|Unranked/u.test(over), over);
  await nt(`document.getElementById("g-ranks").click()`);
  await sleep(500);
  check("leaderboard drawer opens with Human / AI Agent boards", (await nt(`!document.getElementById("g-drawer").hidden && document.querySelectorAll(".lb-tabs button").length === 2`)));
  await key("Escape");
  await nt(`window.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true}))`);
  await sleep(300);
  await nt(`window.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true}))`);
  await sleep(800);
  check("Esc closes the drawer, then collapses back to the grid", !(await nt(`document.getElementById("portal").classList.contains("expanded")`)));
  // a normal website must not get the game bridge
  await ctl("POST", `/tabs/${(await tabsNow()).activeId}/navigate`, { url: "localhost:4567" });
  await sleep(900);
  check("web pages do not receive the game bridge", (await nt(`typeof window.abGames`)) === "undefined");
  // supporter plumbing: no theme is locked today, but the donate/unlock flow works
  await win.click("#themes-btn");
  await sleep(250);
  check("the menu lists the four free themes and the nine-theme Collector Pack, which is locked", (await win.locator(".theme-opt.locked").count()) === 9 && (await win.locator(".theme-opt[data-id]").count()) === 13);
  check("a locked theme cannot be forced through the control channel (falls back to Glass)", await (async () => { await win.evaluate(() => window.agentBrowser.setUiTheme?.("oryzo")); await sleep(300); return (await win.evaluate(() => document.documentElement.dataset.theme)) !== "oryzo"; })());
  await win.click(".theme-donate");
  await sleep(500);
  check("Buy me a treat opens the Support dialog with GitHub Sponsors and UPI", await win.evaluate(() => document.getElementById("support-dialog").open && !!document.getElementById("support-donate") && document.getElementById("upi-id").textContent === "chandreshbisht523@okicici"));
  check("the Support dialog has no licence key field", (await win.locator("#support-key, .support-licence").count()) === 0);
  await win.click("#support-donate");
  await sleep(700);
  check("GitHub Sponsors opens in a tab here, with the dialog closed", (await tabsNow()).tabs.some((t) => t.url.startsWith("https://github.com/")) && !(await win.evaluate(() => document.getElementById("support-dialog").open)));
  await win.click("#rail-support");
  await sleep(400);
  check("the heart button opens the Support dialog", await win.evaluate(() => document.getElementById("support-dialog").open));
  await win.keyboard.press("Escape");
  await win.evaluate(() => window.agentBrowser.activateLicense("ABTP-DEV-e2e1"));
  check("licence file is private (0600)", process.platform === "win32" || (fs.statSync(path.join(profile, "license.json")).mode & 0o777) === 0o600);
  await win.reload();
  await sleep(1500);
  for (const id of ["claw", "dada", "oryzo", "abduction", "aday", "atelier", "geode", "lenticular", "spec", "glyph", "atlas", "glass"]) {
    if (!(await win.evaluate(() => document.getElementById("theme-menu").hidden === false))) await win.click("#themes-btn");
    await sleep(250);
    await win.click(`.theme-opt[data-id="${id}"]`);
    await sleep(900);
    check(`theme ${id} applies to the chrome`, (await win.evaluate(() => document.documentElement.dataset.theme)) === id);
    if (!["claw", "dada"].includes(id)) check(`theme ${id} is a collector theme with a live scene canvas`, await win.evaluate(() => document.documentElement.dataset.fam === "x" && !!document.getElementById("ab-scene")));
    if (id === "glass") {
      await sleep(1500);
      check("glass: WebGL lens canvas runs (or the frosted CSS fallback is on)", await win.evaluate(() => ["gl", "css"].includes(document.documentElement.dataset.glass || "") && (document.documentElement.dataset.glass === "css" || !!document.getElementById("ab-glass"))));
      check("glass: light/dark comes from the device, not a toggle", await win.evaluate(() => ["light", "dark"].includes(document.documentElement.dataset.scheme || "")));
    }
  }
  await win.evaluate(() => window.agentBrowser.createTab(""));
  await sleep(1200);
  check("New Tab follows the chosen theme", (await nt(`document.documentElement.dataset.theme`)) === "glass");
  if (!(await win.evaluate(() => document.getElementById("theme-menu").hidden === false))) await win.click("#themes-btn");
  await sleep(250);
  await win.click('.theme-opt[data-id="manga"]');
  await sleep(700);
  check("back to Manga after the theme tour", (await win.evaluate(() => document.documentElement.dataset.theme)) === "manga");
}
// MCP stdio ---------------------------------------------------------------------------------------
const mcp = spawn("node", [path.join(root, "dist/mcp/stdio.js")]);
const lines = [];
mcp.stdout.on("data", (d) => lines.push(...String(d).split("\n").filter(Boolean)));
const send = (o) => mcp.stdin.write(`${JSON.stringify(o)}\n`);
send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { clientInfo: { name: "e2e-agent" } } });
send({ jsonrpc: "2.0", method: "notifications/initialized" });
send({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "browser_list_tabs", arguments: {} } });
send({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "browser_create_tab", arguments: { url: "localhost:4567" } } });
// three requests with ids, so three replies; opening a tab can take a few seconds on a busy machine
for (let i = 0; i < 100 && lines.length < 3; i++) await sleep(150);
await sleep(300);
const replies = lines.map((l) => JSON.parse(l));
check("MCP: no reply to notification", replies.length === 3 && replies.every((r) => r.id !== undefined && r.id !== null));
check("MCP: list tabs works", JSON.stringify(replies.find((r) => r.id === 2)).includes("tab-"));
check("MCP: create tab works", JSON.stringify(replies.find((r) => r.id === 3)).includes("tab-"));
const chipText = () => win.evaluate(() => document.querySelector("#st-bridge").textContent);
check("status chip shows the MCP client as connected", /(E2E-)?AGENT CONNECTED/u.test(await chipText()), await chipText());
send({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "browser_profile_rendering", arguments: { durationMs: 1500 } } });
let sawTool = "";
for (let i = 0; i < 12 && !sawTool; i++) { await sleep(100); const t = await chipText(); if (/profile_rendering/u.test(t)) sawTool = t; }
check("status chip shows the active tool name during an MCP call", /(E2E-)?AGENT · profile_rendering/u.test(sawTool), sawTool);
check("status chip pulses only while working", (await win.evaluate(() => getComputedStyle(document.querySelector("#st-bridge")).animationName)) !== "none" || sawTool === "", "");
await sleep(2200);
check("status chip settles back to connected", /(E2E-)?AGENT CONNECTED/u.test(await chipText()), await chipText());
mcp.kill();
await sleep(1200);
const afterKill = await win.evaluate(() => document.querySelector("#st-bridge").textContent);
check("status chip updates when the MCP bridge exits", !/E2E-AGENT/u.test(afterKill), afterKill);
// privacy shield + incognito ------------------------------------------------------------------
check("shield button is in the toolbar", (await win.locator("#shield-btn").count()) === 1);
const shieldTab = (await tabsNow()).activeId;
await ctl("POST", `/tabs/${shieldTab}/navigate`, { url: "localhost:4567/?utm_source=ad&fbclid=zz&keep=1" });
await sleep(900);
let sUrl = (await tabsNow()).tabs.find((t) => t.id === shieldTab).url;
check("shield leaves local dev pages alone by default", sUrl.includes("utm_source=ad") && sUrl.includes("keep=1"), sUrl);
await win.click("#shield-btn");
await win.waitForSelector("#shield-pop:not([hidden])");
check("shield popover opens with a 'Test Shield on this local site' toggle", (await win.locator("#shield-pop").innerText()).includes("Test Shield on this local site"));
await snap("shield-popover");
await win.keyboard.press("Escape");
await win.evaluate((id) => window.agentBrowser.shieldToggleLocal(id), shieldTab);
await sleep(300);
await ctl("POST", `/tabs/${shieldTab}/navigate`, { url: "localhost:4567/?utm_source=ad&fbclid=zz&keep=1" });
await sleep(1200);
sUrl = (await tabsNow()).tabs.find((t) => t.id === shieldTab).url;
check("with the local override on, tracking params are stripped but app params survive", !sUrl.includes("utm_source") && !sUrl.includes("fbclid") && sUrl.includes("keep=1"), sUrl);
const sStatus = await win.evaluate((id) => window.agentBrowser.shieldStatus(id), shieldTab);
check("shield status counts the stripped params", sStatus.stats.params >= 2 && sStatus.localOn === true, JSON.stringify(sStatus.stats));
await win.evaluate((id) => window.agentBrowser.shieldToggleLocal(id), shieldTab);
const nets = (await ctl("GET", `/tabs/${shieldTab}/network-errors`)).json.records;
check("shield activity never appears as a network error", !nets.some((r) => r.blockedByShield || /ERR_BLOCKED_BY_CLIENT/u.test(r.failure ?? "")));
// incognito
const incog = (await ctl("POST", "/tabs", { url: "localhost:4567", incognito: true })).json;
await sleep(900);
const incTab = (await tabsNow()).tabs.find((t) => t.id === incog.id || t.incognito);
check("MCP/HTTP create-tab with incognito:true makes an incognito tab", incTab?.incognito === true, JSON.stringify(incTab));
const part = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getBrowserView()?.webContents.session.storagePath ?? null);
check("incognito session is in-memory (no storage path on disk)", part === null);
check("incognito tab uses a non-persistent partition", /^incognito-/u.test(incTab.partition ?? "") && !String(incTab.partition).startsWith("persist:"), incTab?.partition);
check("normal tabs keep the persistent partition", (await tabsNow()).tabs.filter((t) => !t.incognito).every((t) => (t.partition ?? "persist:agent-browser").startsWith("persist:")));
check("<html data-incognito> is set while the incognito tab is active", (await win.evaluate(() => document.documentElement.dataset.incognito)) === "true");
check("INCOGNITO badge is visible in the status bar", await win.locator("#st-incog").isVisible());
await snap("incognito");
const cookiesBefore = await app.evaluate(async ({ session }) => (await session.fromPartition("persist:agent-browser").cookies.get({})).length);
await ctl("POST", `/tabs/${incTab.id}/navigate`, { url: "localhost:4567/setcookie" });
await sleep(800);
const cookiesAfter = await app.evaluate(async ({ session }) => (await session.fromPartition("persist:agent-browser").cookies.get({})).length);
check("incognito cookies never reach the persistent profile", cookiesAfter === cookiesBefore, `${cookiesBefore} -> ${cookiesAfter}`);
await ctl("POST", `/tabs/${incTab.id}/close`);
await sleep(600);
const afterClose = await tabsNow();
check("closing the incognito tab removes it and clears the dark room", !afterClose.tabs.some((t) => t.incognito) && (await win.evaluate(() => document.documentElement.dataset.incognito)) !== "true");
await menuClick("New Incognito Tab");
await sleep(800);
check("File > New Incognito Tab opens an incognito tab", (await tabsNow()).tabs.some((t) => t.incognito));
for (const t of (await tabsNow()).tabs.filter((x) => x.incognito)) await ctl("POST", `/tabs/${t.id}/close`);
await sleep(400);
// shield: popups, broken ad images, cosmetic filters, reset learned ------------------------------------------
{
  const id = (await tabsNow()).activeId;
  await ctl("POST", `/tabs/${id}/navigate`, { url: "localhost:4567/adpage" });
  await sleep(600);
  await win.evaluate((t) => window.agentBrowser.shieldToggleLocal(t), id);
  await sleep(1200);
  const probe = (expr) => app.evaluate(async ({ BrowserWindow }, e) => BrowserWindow.getAllWindows()[0].getBrowserView().webContents.executeJavaScript(e), expr);
  const tabsBefore = (await tabsNow()).tabs.length;
  await probe("document.getElementById('pop').click()");
  await sleep(800);
  check("shield denies a popup to a listed ad host (window.open returns null)", (await probe("document.title")) === "popup-null");
  const st = await win.evaluate((t) => window.agentBrowser.shieldStatus(t), id);
  check("blocked popup is counted and recorded in the Shield popover", st.stats.popups >= 1 && JSON.stringify(st.top ?? st.hosts ?? st).includes("adhost.test"), JSON.stringify(st.stats));
  check("no ad tab was opened by the blocked popup", (await tabsNow()).tabs.length === tabsBefore);
  check("cosmetic filter hides .ad-slot (preload fires in the page frame)", (await probe("getComputedStyle(document.querySelector('.ad-slot')).display")) === "none");
  check("blocked ad image's floating wrapper is collapsed", (await probe("getComputedStyle(document.getElementById('float')).display")) === "none");
  check("legitimate content next to ads is untouched", (await probe("getComputedStyle(document.getElementById('real')).display")) !== "none");
  await win.click("#shield-btn");
  await win.waitForSelector("#shield-pop:not([hidden])");
  check("popover has a Reset learned button", (await win.locator("#shield-pop .shield-reset").count()) === 1);
  await win.keyboard.press("Escape");
  await win.evaluate((t) => window.agentBrowser.shieldToggleLocal(t), id);
  await sleep(500);
}
// studio shell ---------------------------------------------------------------------------------------------
{
  const slotRect = () => win.evaluate(() => { const r = document.querySelector("#viewport-slot").getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) }; });
  const viewRect = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getBrowserView()?.getBounds());
  const follows = async (label) => { await sleep(500); const a = await slotRect(); const b = await viewRect(); check(`native page view follows the slot: ${label}`, JSON.stringify(a) === JSON.stringify(b), `${JSON.stringify(a)} vs ${JSON.stringify(b)}`); };
  await setSize(1440, 900); await sleep(500);
  const fullWidth = (await slotRect()).width;
  await win.click('[data-ws="studio"]'); await follows("studio");
  await sleep(400);
  const split = await slotRect();
  check("studio mode narrows the page and keeps the rail", split.width < fullWidth && split.x > 56);
  await win.click("#sp-swap"); await follows("swapped sides");
  check("swapping sides moves the page to the left", (await slotRect()).x === 56, JSON.stringify(await slotRect()) + " theme=" + (await win.evaluate(() => document.documentElement.dataset.theme)));
  await win.click("#sp-swap");
  const sb = await win.locator("#splitter").boundingBox();
  await win.mouse.move(sb.x + 5, sb.y + 200); await win.mouse.down(); await win.mouse.move(sb.x + 155, sb.y + 200, { steps: 6 }); await win.mouse.up();
  await follows("after dragging the splitter");
  await win.click("#sp-full"); await follows("full browser");
  check("full browser restores the whole width", (await slotRect()).width === fullWidth);
  await win.click('[data-ws="code"]'); await sleep(300);
  check("Code workspace is the real editor, not a placeholder", (await win.locator("#sp-body .ed").count()) === 1 && !(await win.locator("#sp-body").innerText()).includes("NOT BUILT YET"));
  await win.click('[data-ws="studio"]');
  await win.click(".sp-recent-open"); await sleep(500);
  await win.click(".sp-sec-project .sp-btn.solid");
  await win.waitForSelector(".sp-chip.url", { timeout: 15000 });
  const projUrl = await win.textContent(".sp-chip.url");
  check("dev server started and its address was detected", /^http:\/\/127\.0\.0\.1:\d+\/$/u.test(projUrl), projUrl);
  const body = await fetch(projUrl).then((r) => r.text()).catch(() => "");
  check("the managed static server really serves the project", body.includes("Studio e2e"));
  await win.click("text=Open in Side Browser"); await sleep(1500);
  check("Open in Side Browser opens the project URL in a tab", (await tabsNow()).tabs.some((t) => t.url.startsWith(projUrl)));
  await win.fill(".sp-sec-time .sp-input", "e2e point"); await win.click(".sp-sec-time button[type=submit]"); await sleep(1200);
  check("Save Checkpoint adds a restore point", (await win.locator(".sp-cps li").count()) === 1);
  fs.writeFileSync(path.join(studioProject, "index.html"), "changed");
  await win.click(".sp-cps li button >> text=Restore"); await win.waitForSelector("#confirm-dialog[open]");
  await win.click("#confirm-cancel"); await sleep(300);
  check("Restore asks first and Cancel changes nothing", fs.readFileSync(path.join(studioProject, "index.html"), "utf8") === "changed");
  await win.click(".sp-cps li button >> text=Restore"); await win.waitForSelector("#confirm-dialog[open]"); await win.click("#confirm-ok"); await sleep(1500);
  check("confirming Restore puts the files back", fs.readFileSync(path.join(studioProject, "index.html"), "utf8").includes("Studio e2e"));
  check("the checkpoint never touched the user's branch", execFileSync("git", ["log", "--oneline"], { cwd: studioProject }).toString().trim().split("\n").length === 1);
  await win.click("text=■ Stop"); await sleep(1500);
  check("Stop shuts the dev server down", !(await fetch(projUrl).then(() => true, () => false)));
  // ENG | VIBE
  await win.click('#mode-seg [data-mode="vibe"]'); await follows("VIBE mode");
  check("VIBE hides the meter, DevTools and terminal toggle", await win.evaluate(() => ["#meter", "#devtools", "#term-toggle", "#agent-toggle"].every((q) => getComputedStyle(document.querySelector(q)).display === "none")));
  check("VIBE shows the Studio bar with its five actions", (await win.locator("#vibe-bar .vibe-btn:visible").count()) >= 5);
  check("mode persists in localStorage", (await win.evaluate(() => localStorage.getItem("ab.mode"))) === "vibe");
  await win.click('#mode-seg [data-mode="eng"]'); await follows("ENG mode");
  check("ENG brings the cockpit back", await win.locator("#meter").isVisible());
  await win.click('[data-ws="browser"]'); await follows("back to browser");
  await setSize(900, 700); await sleep(400);
  await win.click('[data-ws="studio"]'); await follows("studio at the minimum window width");
  check("page keeps a usable width at 900px", (await slotRect()).width >= 360);
  await win.click('[data-ws="browser"]');
  await setSize(1440, 900); await sleep(400);
}
// Code workspace (Wave 5) -----------------------------------------------------------------------------
{
  await win.click('[data-ws="code"]');
  await win.waitForSelector(".ed-row", { timeout: 20000 });
  check("Code workspace lists the project's files", (await win.locator('.ed-row[title="index.html"]').count()) === 1);
  await win.click('.ed-row[title="index.html"]');
  await win.waitForSelector(".monaco-editor .view-line", { timeout: 20000 });
  check("Monaco opens a file (offline, vendored)", (await win.locator(".monaco-editor").count()) >= 1);
  await win.click(".monaco-editor .view-lines");
  await win.keyboard.press("Meta+End"); await win.keyboard.type("\n<!-- e2e -->");
  check("edit marks the tab dirty", (await win.textContent(".ed-tab.on .ed-dot")).includes("●"));
  await win.keyboard.press("Meta+s"); await sleep(700);
  check("Cmd+S writes the file to disk", fs.readFileSync(path.join(studioProject, "index.html"), "utf8").includes("<!-- e2e -->"));
  const denied = await win.evaluate(async () => {
    const out = [];
    for (const p of ["../outside", "/etc/passwd", ".git/config"]) { try { await window.agentBrowser.editorRead(p); out.push("read"); } catch { out.push("denied"); } }
    try { await window.agentBrowser.editorWrite("../escape.txt", "x"); out.push("wrote"); } catch { out.push("denied"); }
    return out;
  });
  check("editor IPC refuses paths outside the project and .git", denied.every((x) => x === "denied"), denied.join(","));
  check("editor and verify are not reachable over HTTP", (await ctl("POST", "/editor/write", {})).status === 404);
  const tools = await ctl("GET", "/tabs");
  check("verify route needs a tab and answers with a receipt", ((await ctl("POST", `/tabs/${(await tabsNow()).tabs[0].id}/verify`, { reload: false })).json?.verdict ?? "").length > 0);
  await win.click('[data-ws="browser"]'); await sleep(300);
}
// Wave 6: incognito Code pane, Graph, Flows ---------------------------------------------------------
{
  const incoTab = await win.evaluate(() => window.agentBrowser.createTab("", true));
  await sleep(600);
  await win.click('[data-ws="code"]');
  await win.waitForSelector(".monaco-editor .view-line", { timeout: 20000 });
  check("a real incognito tab sets data-incognito on the page", (await win.evaluate(() => document.documentElement.dataset.incognito)) === "true");
  const look = await win.evaluate(() => {
    const ed = document.querySelector(".ed"); const r = ed.getBoundingClientRect();
    const parse = (c) => (c.match(/[\d.]+/gu) ?? []).slice(0, 3).map(Number);
    const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
    const bg = parse(getComputedStyle(document.querySelector(".monaco-editor-background") ?? ed).backgroundColor);
    const fg = parse(getComputedStyle(document.querySelector(".view-line span") ?? ed).color);
    const [hi, lo] = [lum(bg), lum(fg)].sort((a, b) => b - a);
    return { overflow: document.documentElement.scrollWidth - window.innerWidth, edOverflow: ed.scrollWidth - Math.ceil(r.width), contrast: (hi + 0.05) / (lo + 0.05) };
  });
  check("Monaco in an incognito tab has no overflow", look.overflow <= 0 && look.edOverflow <= 1, JSON.stringify(look));
  check("Monaco in an incognito tab keeps readable contrast", look.contrast >= 4.5, look.contrast.toFixed(1));
  const hint = await win.locator(".ed-lsp-hint").first().innerText().catch(() => "");
  check("the editor says when only built-in TS/JS support is active", hint.includes("Built-in TS/JS") && hint.includes("typescript-language-server"), hint);
  await win.evaluate((id) => window.agentBrowser.closeTab(id), incoTab.id ?? incoTab);
  await sleep(500);

  fs.writeFileSync(path.join(studioProject, "api.js"), 'const express = require("express");\nconst app = express();\napp.get("/api/ping", (req, res) => res.json({ k: process.env.PING_KEY }));\n');
  fs.writeFileSync(path.join(studioProject, ".env"), "PING_KEY=super-secret-value-123\n");
  await win.click('[data-ws="graph"]');
  await win.waitForSelector(".gr-svg .gn", { timeout: 20000 });
  check("Graph workspace shows the project, not a placeholder", (await win.locator(".gr").count()) === 1 && (await win.locator(".gr-svg .gn").count()) >= 2);
  const g = await win.evaluate(async () => { const r = await window.agentBrowser.graphQuery({ q: "", limit: 250 }); return { labels: r.nodes.map((n) => `${n.type}:${n.label}`), text: JSON.stringify(r) }; });
  check("graph finds the route and the env var NAME", g.labels.some((l) => l.startsWith("ApiRoute:") && l.includes("/api/ping")) && g.labels.includes("EnvVar:PING_KEY"), g.labels.join(" | "));
  check("graph never contains the .env value", !g.text.includes("super-secret-value-123"));
  await win.fill(".gr input[type=search]", "ping"); await sleep(600);
  check("graph search narrows the nodes", (await win.locator(".gr-svg .gn").count()) >= 1);
  await win.locator(".gr-svg .gn").first().click(); await sleep(500);
  check("clicking a node shows its connections", (await win.locator(".gr-detail .gr-head").count()) === 1);
  const gq = await ctl("POST", "/graph/query", { q: "ping", hops: 1 });
  check("MCP graph_query route answers with a subgraph", gq.status === 200 && Array.isArray(gq.json?.nodes) && gq.json.nodes.length > 0);
  const gn = await ctl("POST", "/graph/note", { title: "Express routing", summary: "Use app.get. Authorization: Bearer abcdefghijklmnopqrstuvwxyz0123456789", url: "https://expressjs.com/en/guide/routing.html", links: ["api.js"] });
  check("graph_add_research_note saves a note", gn.status === 200 && gn.json?.saved === true);
  const after = await ctl("POST", "/graph/query", { q: "Express routing" });
  check("saved note is searchable, linked, labelled untrusted and redacted", JSON.stringify(after.json).includes("untrusted") && !JSON.stringify(after.json).includes("abcdefghijklmnopqrstuvwxyz0123456789"));
  check("graph file on disk is private (0600)", (() => { const d = path.join(profile, "graphs"); const f = fs.readdirSync(d)[0]; return (fs.statSync(path.join(d, f)).mode & 0o777) === 0o600; })());
  check("no flow/shell/macro route exists over HTTP", (await ctl("POST", "/flow/run", {})).status === 404 && (await ctl("POST", "/macro/start", {})).status === 404);

  await win.click('[data-ws="flows"]');
  await win.waitForSelector(".fl-palette", { timeout: 10000 });
  check("Flows workspace is real, not a placeholder", (await win.locator(".fl").count()) === 1);
  await win.click('.fl-add >> text=Query graph'); await win.click('.fl-add >> text=Run command');
  await win.fill('.fl-inspector textarea', "echo flow-ran");
  await win.click('.fl-node >> nth=0'); await win.fill('.fl-inspector input[placeholder="login"]', "ping");
  await win.click('.fl-node >> nth=1');
  await win.click(".fl-run"); await win.waitForSelector("#confirm-dialog[open]", { timeout: 15000 });
  check("a shell step asks the human first, showing the command", (await win.textContent("#confirm-body")).includes("echo flow-ran"));
  await win.click("#confirm-ok"); await win.waitForSelector(".fl-banner:has-text('Flow passed')", { timeout: 15000 });
  check("an approved flow runs both steps to pass", (await win.locator(".fl-node.s-pass").count()) === 2);
  await win.click(".fl-run"); await win.waitForSelector("#confirm-dialog[open]", { timeout: 15000 }); await win.click("#confirm-cancel");
  await win.waitForSelector(".fl-banner:has-text('Flow failed')", { timeout: 15000 });
  check("declining the command fails the step and runs nothing", (await win.locator(".fl-node.s-fail").count()) === 1);
  await win.click('.fl-seg button >> text=Timeline'); check("timeline view lists the steps", (await win.locator(".fl-timeline .fl-row").count()) === 2);
  await win.click('.fl-seg button >> text=Canvas');
  for (const w of [1440, 900]) {
    await setSize(w, 800); await sleep(400);
    for (const ws of ["graph", "flows"]) { await win.click(`[data-ws="${ws}"]`); await sleep(300); check(`${ws} has no horizontal page overflow at ${w}px`, await win.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)); }
  }
  await setSize(1440, 900);
  await win.click('[data-ws="browser"]'); await sleep(300);
}
// Wave 6+: live recording, replay, browser and http steps, narrow and incognito sweeps -------------------------
{
  const SECRET = "tok-from-env-8f3a9c";
  const activeTab = async () => (await tabsNow()).activeId;
  const pageText = async (id) => (await ctl("GET", `/tabs/${id}/agent-view`)).json.markdown ?? "";
  const refFor = async (id, role, name) => { const v = (await ctl("GET", `/tabs/${id}/agent-view`)).json; return v.nodes.find((n) => n.role === role && n.name.includes(name))?.ref; };
  await win.click('[data-ws="browser"]'); await sleep(300);
  const tid = (await ctl("POST", "/tabs", { url: "http://127.0.0.1:4567/rec" })).json.id;
  await ctl("POST", `/tabs/${tid}/activate`, {}); await sleep(1500);

  // Studio bar Record Flow -> real page -> Flows
  await win.click('#mode-seg [data-mode="vibe"]'); await sleep(300);
  check("Studio bar has a Record Flow button", await win.locator("#vibe-record").isVisible());
  await win.click("#vibe-record"); await sleep(900);
  check("Record Flow shows an active recording state", (await win.getAttribute("#vibe-record", "aria-pressed")) === "true");
  // The recorder only trusts real user input (agent clicks use element.click() and are ignored on purpose), so drive the page like a person.
  const human = {
    click: async (role, name) => {
      const v = (await ctl("GET", `/tabs/${tid}/agent-view`)).json; const n = v.nodes.find((x) => x.role === role && x.name.includes(name));
      const x = Math.round(n.bbox.x + n.bbox.width / 2), y = Math.round(n.bbox.y + n.bbox.height / 2);
      await app.evaluate(({ BrowserWindow }, [px, py]) => { const wc = BrowserWindow.getAllWindows()[0].getBrowserView().webContents; for (const type of ["mouseDown", "mouseUp"]) wc.sendInputEvent({ type, x: px, y: py, button: "left", clickCount: 1 }); }, [x, y]);
      await sleep(250);
    },
    type: async (text) => { await app.evaluate(({ BrowserWindow }, t) => BrowserWindow.getAllWindows()[0].getBrowserView().webContents.insertText(t), text); await sleep(200); },
  };
  await human.click("textbox", "Nickname"); await human.type("ada");
  await human.click("textbox", "Password"); await human.type("hunter2-secret-value");
  await human.click("textbox", "Verification"); await human.type("424242");
  await human.click("button", "Add item"); await sleep(900);
  check("the recorded page really reacted", (await pageText(tid)).includes("Added 1 for ada"));
  await win.click("#vibe-record"); await sleep(900);
  await win.waitForSelector(".fl-node", { timeout: 10000 });
  check("stopping from the Studio bar opens the recording in Flows", (await win.locator(".fl-node").count()) >= 4 && (await win.getAttribute("#vibe-record", "aria-pressed")) === "false");
  const recorded = await win.evaluate(() => [...document.querySelectorAll(".fl-node")].map((n) => n.textContent).join("|"));
  check("recording captured navigation, typing and the click", /Go to/u.test(recorded) && /Type/u.test(recorded) && /Add item/u.test(recorded), recorded);
  check("password and one-time-code values were never recorded", !recorded.includes("hunter2") && !recorded.includes("424242"));
  await win.click('.fl-seg button >> text=List');
  check("the sensitive-field notice is shown", (await win.locator(".fl-banner").first().innerText()).includes("sensitive"));
  await win.click('.fl-seg button >> text=Canvas');
  await win.fill(".fl-name", "E2E recorded"); await win.click('.fl-top button:text-is("Save")'); await sleep(800);
  const savedPath = path.join(studioProject, ".agent-browser/workflows/e2e-recorded.json");
  check("the flow saves into the project's workflows folder", fs.existsSync(savedPath));
  check("the saved JSON holds no password or code value", !/hunter2|424242/u.test(fs.readFileSync(savedPath, "utf8")));
  await win.click('#mode-seg [data-mode="eng"]');

  // deterministic replay from a clean page
  await ctl("POST", `/tabs/${tid}/navigate`, { url: "http://127.0.0.1:4567/missing.json" }); await sleep(800);
  await win.click(".fl-run");
  await win.waitForSelector(".fl-banner:has-text('Flow passed'), .fl-banner:has-text('Flow failed')", { timeout: 30000 });
  if (await win.locator(".fl-banner:has-text('Flow failed')").count()) console.log("replay failed:", await win.locator(".fl-banner").first().innerText(), await win.locator(".fl-logs").innerText().catch(() => ""));
  check("replaying the recorded flow passes every step", (await win.locator(".fl-node.s-fail").count()) === 0 && (await win.locator(".fl-node.s-pass").count()) >= 4);
  check("replay produced the same page state", (await pageText(tid)).includes("Added 1 for ada"));

  // browser + http steps, ${ENV_VAR} at run time, approve / decline
  const httpFlow = { version: 1, name: "E2E http", nodes: [
    { id: "n1", kind: "browser", op: "navigate", label: "Open", params: { url: "http://127.0.0.1:4567/rec" }, x: 40, y: 40 },
    { id: "n2", kind: "browser", op: "wait_settle", label: "Settle", params: {}, x: 260, y: 40 },
    { id: "n3", kind: "browser", op: "agent_view", label: "Read", params: {}, x: 480, y: 40 },
    { id: "n4", kind: "http", op: "request", label: "Ping", params: { method: "POST", url: "http://127.0.0.1:4567/api/echo", header: "X-Flow-Token: ${E2E_FLOW_TOKEN}", body: "{}" }, x: 40, y: 140 },
  ], edges: [{ from: "n1", to: "n2" }, { from: "n2", to: "n3" }, { from: "n3", to: "n4" }] };
  fs.writeFileSync(path.join(studioProject, ".agent-browser/workflows/e2e-http.json"), JSON.stringify(httpFlow));
  check("workflow JSON on disk contains the ${ENV} name, never its value", !JSON.stringify(httpFlow).includes(SECRET) && JSON.stringify(httpFlow).includes("${E2E_FLOW_TOKEN}"));
  await win.click('[data-ws="studio"]'); await win.click('[data-ws="flows"]'); await sleep(500);
  await win.selectOption(".fl-open", "e2e-http"); await sleep(600);
  const hits = async () => (await fetch("http://127.0.0.1:4567/api/echo-seen").then((r) => r.json()));
  const before = (await hits()).count;
  await win.click(".fl-run"); await win.waitForSelector("#confirm-dialog[open]", { timeout: 20000 });
  const body = await win.textContent("#confirm-body");
  check("the HTTP step asks first, naming the URL and the env var but not its value", body.includes("/api/echo") && body.includes("E2E_FLOW_TOKEN") && !body.includes(SECRET));
  await win.click("#confirm-cancel"); await win.waitForSelector(".fl-banner:has-text('Flow failed')", { timeout: 15000 });
  check("declining sends nothing", (await hits()).count === before);
  check("the browser steps before it still passed", (await win.locator(".fl-node.s-pass").count()) === 3);
  await win.click(".fl-run"); await win.waitForSelector("#confirm-dialog[open]", { timeout: 20000 }); await win.click("#confirm-ok");
  await win.waitForSelector(".fl-banner:has-text('Flow passed')", { timeout: 20000 });
  const seen = await hits();
  check("approving sends the request with the env var resolved at run time", seen.count === before + 1 && seen.seen === SECRET, JSON.stringify(seen));
  await win.click('.fl-node:has-text("Ping")');
  const out = await win.locator(".fl-out").first().innerText().catch(() => "");
  check("the secret is scrubbed from the step output", !out.includes(SECRET));
  await ctl("POST", `/tabs/${tid}/close`, {});
  await win.click('[data-ws="browser"]'); await sleep(300);
}
// 900px / 1440px x Manga, Claw, Dada x Code, Graph, Flows, with a real incognito tab ------------------------------
{
  // the agent panel takes width from the Studio pane; close it so the sweep measures the pane itself
  if (await win.evaluate(() => { const p = document.querySelector("#agent-panel"); return p && !p.hidden && getComputedStyle(p).display !== "none"; })) { await win.click("#agent-toggle"); await sleep(300); }
  const inco = await win.evaluate(() => window.agentBrowser.createTab("", true));
  await sleep(600);
  check("incognito tab is active for the sweep", (await win.evaluate(() => document.documentElement.dataset.incognito)) === "true");
  const measure = (sel) => win.evaluate((s) => {
    const root = document.querySelector(s); if (!root) return null;
    const parse = (c) => (c.match(/[\d.]+/gu) ?? []).slice(0, 4).map(Number);
    const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
    const bgOf = (el) => { for (let e = el; e; e = e.parentElement) { const c = parse(getComputedStyle(e).backgroundColor); if (c.length === 3 || (c.length === 4 && c[3] > 0.9)) return c; } return document.documentElement.dataset.theme === "glass" ? (document.documentElement.dataset.scheme === "dark" ? [26, 28, 40] : [214, 218, 232]) : [255, 255, 255]; };
    let worst = 99;
    for (const el of root.querySelectorAll(".ed-name, .gr-status, .gr-chip, .fl-name, .fl-add, .fl-grp-t, .ed-row, .fl-i-head b")) {
      const r = el.getBoundingClientRect(); if (!r.width || !r.height) continue;
      const [hi, lo] = [lum(bgOf(el)), lum(parse(getComputedStyle(el).color))].sort((a, b) => b - a);
      const cr = (hi + 0.05) / (lo + 0.05); if (cr < worst) { worst = cr; window.__worstEl = `${el.className}|${getComputedStyle(el).color}|${bgOf(el)}`; }
    }
    const rr = root.getBoundingClientRect(); const bad = [...root.querySelectorAll("*")].filter((e) => { const r = e.getBoundingClientRect(); return r.width && r.right > rr.right + 1 && !e.closest(".fl-canvas, .gr-stage, .ed-host, .monaco-editor"); }).slice(0, 4).map((e) => `${e.localName}.${String(e.className?.baseVal ?? e.className).slice(0, 24)}+${Math.round(e.getBoundingClientRect().right - rr.right)}`);
    return { overflow: document.documentElement.scrollWidth - window.innerWidth, inner: root.scrollWidth - Math.ceil(rr.width), width: Math.round(rr.width), bad, contrast: worst, worstEl: window.__worstEl };
  }, sel);
  for (const theme of ["manga", "claw", "dada", "oryzo", "abduction", "aday", "atelier", "geode", "lenticular", "spec", "glyph", "atlas", "glass"]) {
    await win.evaluate((t) => window.agentBrowser.setUiTheme?.(t), theme).catch(() => {});
    if (!(await win.evaluate((t) => document.documentElement.dataset.theme === t, theme))) { await win.click("#themes-btn"); await sleep(200); await win.click(`.theme-opt[data-id="${theme}"]`); await sleep(500); }
    if (theme === "glass") await sleep(1500); // the scene reads the device scheme from main
    for (const w of [1440, 900]) {
      await setSize(w, 800); await sleep(450);
      for (const [ws, sel] of [["code", ".ed"], ["graph", ".gr"], ["flows", ".fl"]]) {
        await win.click(`[data-ws="${ws}"]`); await sleep(theme === "glass" ? 1600 : 500);
        const m = await measure(sel);
        check(`${ws} @${w}px ${theme} (incognito): no horizontal overflow`, m && m.overflow <= 0 && m.inner <= 2, JSON.stringify(m));
        check(`${ws} @${w}px ${theme} (incognito): readable contrast`, m && m.contrast >= 4.5, `${m?.contrast?.toFixed(1)} ${m?.worstEl ?? ""}`);
      }
    }
  }
  await setSize(1440, 900);
  await win.evaluate((id) => window.agentBrowser.closeTab(id), inco.id ?? inco); await sleep(400);
  await win.click('[data-ws="browser"]'); await sleep(300);
}
// verdict -------------------------------------------------------------------------------------------
const noise = (s) => /dist\/main\/(projectFiles|editorIpc)|browser_init:2|^\s*code: ["'](outside|forbidden|invalid)["']|^\}$|Error occurred in handler for .editor:(read|write)..*(ProjectFileError)|DeprecationWarning|ERROR:.*(dbus|gpu|sandbox)|skia_output_device_buffer_queue|ViewsHost|IMKCFRunLoop|representedObject/iu.test(s);
console.log("\nchrome console errors:", chromeErrors);
const realMainErr = mainErr.join("").split("\n").filter((l) => l.trim() && !noise(l));
console.log("main stderr (filtered):", realMainErr);
console.log("main stderr (deprecations):", mainErr.join("").split("\n").filter((l) => /Deprecat|deprecat/u.test(l)));
check("zero chrome console errors", chromeErrors.length === 0);
check("zero main-process errors", realMainErr.length === 0);
console.log(`\nscreenshots: ${shots}\n${failures ? `${failures} FAILED` : "ALL PASSED"}`);
await app.close();
fixture.close();
process.exit(failures ? 1 : 0);
