// Makes node-pty usable after `npm install` on every OS.
//  - macOS/Windows: node-pty ships N-API prebuilds (work in Electron as-is). npm drops the exec bit on
//    spawn-helper, which makes every spawn fail on macOS, so restore it.
//  - Linux (or any platform without a matching prebuild): compile against Electron with @electron/rebuild.
import { chmodSync, existsSync, readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const pty = join(root, "node_modules", "node-pty");
if (!existsSync(pty)) process.exit(0);

const prebuilds = join(pty, "prebuilds");
if (existsSync(prebuilds)) {
  for (const dir of readdirSync(prebuilds)) {
    const helper = join(prebuilds, dir, "spawn-helper");
    if (existsSync(helper)) chmodSync(helper, 0o755);
  }
}
const key = `${process.platform}-${process.arch}`;
const hasPrebuild = existsSync(join(prebuilds, key, "pty.node"));
const hasBuild = existsSync(join(pty, "build", "Release", "pty.node"));
if (!hasPrebuild && !hasBuild) {
  console.log(`[ensure-pty] no node-pty prebuild for ${key}; rebuilding against Electron`);
  const r = spawnSync(process.execPath, [join(root, "node_modules", "@electron/rebuild", "lib", "cli.js"), "-f", "-w", "node-pty"], { stdio: "inherit", cwd: root });
  if (r.status !== 0) console.warn("[ensure-pty] rebuild failed: the embedded terminal will report an error until node-pty builds (needs a C++ toolchain)");
}
