// Copies the Monaco editor (AMD build) into ui/vendor/monaco so the app loads it from disk: no CDN, works offline.
// Workers get stable names because the package's own file names carry content hashes.
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = path.join(root, "node_modules", "monaco-editor", "min", "vs");
const out = path.join(root, "ui", "vendor", "monaco");
if (!fs.existsSync(src)) { console.log("vendor-monaco: monaco-editor is not installed, skipping"); process.exit(0); }

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, "workers"), { recursive: true });
fs.cpSync(src, path.join(out, "vs"), { recursive: true });

const assets = path.join(src, "assets");
const names = { editor: /^editor\.worker-.*\.js$/u, json: /^json\.worker-.*\.js$/u, css: /^css\.worker-.*\.js$/u, html: /^html\.worker-.*\.js$/u, ts: /^ts\.worker-.*\.js$/u };
for (const [label, pattern] of Object.entries(names)) {
  const file = fs.readdirSync(assets).find((f) => pattern.test(f));
  if (!file) throw new Error(`vendor-monaco: no ${label} worker found in ${assets}`);
  fs.copyFileSync(path.join(assets, file), path.join(out, "workers", `${label}.worker.js`));
}
console.log("vendor-monaco: copied Monaco into ui/vendor/monaco");
