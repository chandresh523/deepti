import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import type { WebContents } from "electron";
import {
  BrowserState, CookieRecord, DOM_READ_SCRIPT, STORAGE_READ_SCRIPT, cookieUrl, cookiesToRemove, isCheckpointId,
  isFlowStepId, sanitizeState, storageSeedScript, webOrigin,
} from "../domain/browserState";
import { userDir } from "./userDir";

/**
 * Time-travel state: saves a tab's cookies, storage and URL next to a code checkpoint (or a flow step) and
 * puts them back. Snapshots hold live session cookies, so they are encrypted with the OS keychain
 * (Electron safeStorage) when it is available, always written 0600 in a 0700 folder, and never served
 * over the HTTP control server as raw data, only as summaries.
 */

export interface Cipher {
  available(): boolean;
  encrypt(plain: string): Buffer;
  decrypt(data: Buffer): string;
}

export const plainCipher: Cipher = {
  available: () => false,
  encrypt: (s) => Buffer.from(s, "utf8"),
  decrypt: (b) => b.toString("utf8"),
};

interface Envelope { v: 1; enc: "safeStorage" | "none"; data: string }

export class StateStore {
  constructor(private readonly root = path.join(userDir(), "states"), private readonly cipher: Cipher = plainCipher) {}

  private dir(projectDir: string): string {
    const hash = crypto.createHash("sha256").update(projectDir).digest("hex").slice(0, 16);
    return path.join(this.root, hash);
  }

  private file(projectDir: string, key: string): string {
    if (!isCheckpointId(key) && !(key.startsWith("flow-") && isFlowStepId(key.slice(5)))) throw new Error("Invalid state id");
    return path.join(this.dir(projectDir), `${key}.json`);
  }

  save(projectDir: string, key: string, state: BrowserState): void {
    const file = this.file(projectDir, key);
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    const json = JSON.stringify(state);
    const enc = this.cipher.available();
    const envelope: Envelope = { v: 1, enc: enc ? "safeStorage" : "none", data: (enc ? this.cipher.encrypt(json) : Buffer.from(json, "utf8")).toString("base64") };
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(envelope), { mode: 0o600 });
    fs.renameSync(tmp, file);
    fs.chmodSync(file, 0o600);
  }

  load(projectDir: string, key: string): BrowserState | null {
    let raw: string;
    try { raw = fs.readFileSync(this.file(projectDir, key), "utf8"); } catch { return null; }
    const env = JSON.parse(raw) as Envelope;
    const buf = Buffer.from(String(env.data ?? ""), "base64");
    if (env.enc === "safeStorage" && !this.cipher.available()) throw new Error("This snapshot was encrypted with the system keychain, which is not available now");
    return sanitizeState(JSON.parse(env.enc === "safeStorage" ? this.cipher.decrypt(buf) : buf.toString("utf8")));
  }

  has(projectDir: string, key: string): boolean {
    try { return fs.existsSync(this.file(projectDir, key)); } catch { return false; }
  }

  remove(projectDir: string, key: string): void {
    try { fs.rmSync(this.file(projectDir, key), { force: true }); } catch { /* invalid id: nothing to remove */ }
  }

  /** Drops snapshots whose checkpoint no longer exists. */
  prune(projectDir: string, liveIds: Set<string>): number {
    let removed = 0;
    let names: string[] = [];
    try { names = fs.readdirSync(this.dir(projectDir)); } catch { return 0; }
    for (const name of names) {
      const id = name.replace(/\.json$/u, "");
      if (isCheckpointId(id) && !liveIds.has(id)) { fs.rmSync(path.join(this.dir(projectDir), name), { force: true }); removed += 1; }
    }
    return removed;
  }
}

const toRecord = (c: Electron.Cookie): CookieRecord => ({
  name: c.name, value: c.value, domain: c.domain ?? "", path: c.path ?? "/", secure: c.secure === true,
  httpOnly: c.httpOnly === true, sameSite: (c.sameSite ?? "unspecified") as CookieRecord["sameSite"],
  ...(typeof c.expirationDate === "number" ? { expirationDate: c.expirationDate } : {}),
});

/** Reads the tab's state. Throws for non-web pages. */
export async function captureState(contents: WebContents, opts: { dom?: boolean } = {}): Promise<BrowserState> {
  const url = contents.getURL();
  if (!webOrigin(url)) throw new Error("Only http(s) pages have browser state to save");
  const storage = JSON.parse(String(await contents.executeJavaScript(STORAGE_READ_SCRIPT, true))) as Record<string, unknown>;
  const cookies = (await contents.session.cookies.get({ url })).map(toRecord);
  const dom = opts.dom === false ? null : String(await contents.executeJavaScript(DOM_READ_SCRIPT, true).catch(() => ""));
  return sanitizeState({ ...storage, url, cookies, dom, capturedAt: Date.now() });
}

export interface ApplyResult { url: string; cookiesSet: number; cookiesRemoved: number; storageKeys: number; failed: string[] }

/**
 * Puts a snapshot back: cookies for the site first, then the page is loaded with a one-shot script that
 * writes the saved storage before any of the app's own code runs. The DOM is not replayed: the app
 * re-renders it from the restored state, which is the honest rewind.
 */
export async function applyState(contents: WebContents, state: BrowserState): Promise<ApplyResult> {
  const failed: string[] = [];
  const jar = contents.session.cookies;
  const current = (await jar.get({ url: state.url })).map(toRecord);
  const stale = cookiesToRemove(current, state.cookies);
  for (const c of stale) await jar.remove(cookieUrl(c), c.name).catch(() => failed.push(`remove ${c.name}`));
  let set = 0;
  for (const c of state.cookies) {
    await jar.set({
      url: cookieUrl(c), name: c.name, value: c.value, domain: c.domain.startsWith(".") ? c.domain : undefined, path: c.path,
      secure: c.secure, httpOnly: c.httpOnly, sameSite: c.sameSite, expirationDate: c.expirationDate,
    }).then(() => { set += 1; }, () => failed.push(`set ${c.name}`));
  }
  const dbg = contents.debugger;
  const nonce = crypto.randomBytes(8).toString("hex");
  let scriptId: string | null = null;
  if (dbg.isAttached()) {
    const res = await dbg.sendCommand("Page.addScriptToEvaluateOnNewDocument", { source: storageSeedScript(state, nonce) }) as { identifier: string };
    scriptId = res.identifier;
  }
  try {
    await contents.loadURL(state.url);
    if (!scriptId) {
      // No debugger (should not happen for Deepti tabs): seed after load, then reload once so the app reads it.
      await contents.executeJavaScript(storageSeedScript(state, nonce), true);
      await contents.loadURL(state.url);
    }
    if (state.scrollY > 0) await contents.executeJavaScript(`window.scrollTo(0, ${Math.round(state.scrollY)})`, true).catch(() => undefined);
  } finally {
    if (scriptId) await dbg.sendCommand("Page.removeScriptToEvaluateOnNewDocument", { identifier: scriptId }).catch(() => undefined);
  }
  return {
    url: state.url, cookiesSet: set, cookiesRemoved: stale.length,
    storageKeys: Object.keys(state.localStorage).length + Object.keys(state.sessionStorage).length, failed,
  };
}
