import * as fs from "node:fs";
import { protocol } from "electron";
import type { Session } from "electron";

import { FONT_SCHEME, resolveFont } from "./fontAssets";

/**
 * Read-only font scheme for web pages. Minimum privileges: standard (so the URL parses), secure (an https page may load it),
 * corsEnabled (fonts are fetched cross-origin) and bypassCSP (a strict font-src must not block the theme's type).
 * It can only ever answer with one of the bundled woff2 files, never a path, so it is not a file reader or a probe for local data.
 * Must run before the app is ready.
 */
export function registerFontScheme(): void {
  protocol.registerSchemesAsPrivileged([{ scheme: FONT_SCHEME, privileges: { standard: true, secure: true, corsEnabled: true, bypassCSP: true } }]);
}

const cache = new Map<string, Buffer>();
const installed = new WeakSet<Session>();

/** Idempotent. Call for the shared profile and for every incognito session. */
export function installFontProtocol(ses: Session): void {
  if (installed.has(ses)) return;
  installed.add(ses);
  ses.protocol.handle(FONT_SCHEME, (req) => {
    const file = resolveFont(req.url);
    if (!file || req.method !== "GET") return new Response("not found", { status: 404 });
    let body = cache.get(file);
    if (!body) { body = fs.readFileSync(file); cache.set(file, body); }
    return new Response(new Uint8Array(body), { headers: { "content-type": "font/woff2", "access-control-allow-origin": "*", "cache-control": "public, max-age=31536000, immutable" } });
  });
}
