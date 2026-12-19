import { execFile } from "node:child_process";

const MARK = "__DEEPTI_PATH__";

/** The login shell's PATH entries first, then anything this process already had that the shell did not list. */
export function mergePath(shellOutput: string, current: string): string {
  const found = shellOutput.split(MARK)[1] ?? "";
  if (!found.includes("/")) return current;
  return [...new Set([...found.split(":"), ...current.split(":")].filter(Boolean))].join(":");
}

/**
 * An app opened from Finder or the Dock gets only the system's bare PATH, so node, npm, git from Homebrew and the
 * agents' hooks would all be "not found". Ask the person's own shell once, at startup. Any failure leaves PATH alone.
 */
export function adoptShellPath(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): Promise<void> {
  if (platform === "win32") return Promise.resolve();
  const shell = env.SHELL || (platform === "darwin" ? "/bin/zsh" : "/bin/sh");
  return new Promise((done) => {
    const child = execFile(shell, ["-ilc", `printf '${MARK}%s${MARK}' "$PATH"`], { env, timeout: 5000, encoding: "utf8" }, (_error, stdout) => {
      env.PATH = mergePath(String(stdout ?? ""), env.PATH ?? "");
      done();
    });
    child.stdin?.end();
  });
}
