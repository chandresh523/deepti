import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  AUTO_PREFIX, createCheckpoint, gitInfo, lastAiCheckpoint, listCheckpoints, previewRestore, restoreCheckpoint,
} from "../src/main/gitCheckpoints";

let dir: string;
const ENV = { ...process.env, GIT_AUTHOR_NAME: "T", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "T", GIT_COMMITTER_EMAIL: "t@example.com", GIT_CONFIG_GLOBAL: os.devNull, GIT_CONFIG_SYSTEM: os.devNull };
const git = (...args: string[]) => execFileSync("git", args, { cwd: dir, env: ENV, encoding: "utf8" });
const write = (file: string, text: string) => { fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true }); fs.writeFileSync(path.join(dir, file), text); };
const read = (file: string) => fs.readFileSync(path.join(dir, file), "utf8");
const exists = (file: string) => fs.existsSync(path.join(dir, file));

function initRepo(commit = true) {
  git("init", "-q", "-b", "main");
  if (!commit) return;
  write("app.js", "console.log('v1');\n");
  write("styles.css", "body { color: black; }\n");
  write(".gitignore", "ignored.log\nnode_modules/\n");
  git("add", "-A");
  git("commit", "-q", "-m", "initial");
}

beforeEach(() => { dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ab-git-"))); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

describe("gitInfo", () => {
  it("recognises a repository, a plain folder, and a subfolder of a larger repository", async () => {
    expect(await gitInfo(dir)).toMatchObject({ isRepo: false });
    initRepo();
    expect(await gitInfo(dir)).toEqual({ isRepo: true, reason: null, hasCommits: true, dirty: false });
    write("new.txt", "x");
    expect((await gitInfo(dir)).dirty).toBe(true);
    fs.mkdirSync(path.join(dir, "packages/web"), { recursive: true });
    const sub = await gitInfo(path.join(dir, "packages/web"));
    expect(sub.isRepo).toBe(false);
    expect(sub.reason).toMatch(/larger git repository/u);
  });

  it("is happy with a repository that has no commits yet", async () => {
    initRepo(false);
    expect(await gitInfo(dir)).toMatchObject({ isRepo: true, hasCommits: false });
  });
});

describe("createCheckpoint", () => {
  it("snapshots tracked changes AND new files without touching the index, branch, stash or working tree", async () => {
    initRepo();
    write("app.js", "console.log('v2');\n");
    write("src/new.js", "export const n = 1;\n");
    write("ignored.log", "noise");
    const before = { status: git("status", "--porcelain"), head: git("rev-parse", "HEAD"), stash: git("stash", "list"), cached: git("diff", "--cached"), branch: git("branch", "--show-current") };
    const cp = await createCheckpoint(dir, "Saved by hand");
    const after = { status: git("status", "--porcelain"), head: git("rev-parse", "HEAD"), stash: git("stash", "list"), cached: git("diff", "--cached"), branch: git("branch", "--show-current") };
    expect(after).toEqual(before);
    expect(read("app.js")).toContain("v2");
    expect(cp.label).toBe("Saved by hand");
    expect(cp.auto).toBe(false);
    expect(cp.summary).toMatch(/2 files? changed/u);
    const files = git("ls-tree", "-r", "--name-only", cp.commit).split("\n");
    expect(files).toContain("src/new.js");
    expect(files).not.toContain("ignored.log");
    expect(git("show", `${cp.commit}:app.js`)).toContain("v2");
    expect(git("rev-parse", `${cp.commit}^`).trim()).toBe(before.head.trim());
  });

  it("records a clean tree too, with a plain-words summary", async () => {
    initRepo();
    const cp = await createCheckpoint(dir, "Clean");
    expect(cp.summary).toBe("no changes since the last commit");
  });

  it("works in a repository with no commits", async () => {
    initRepo(false);
    write("hello.txt", "hi");
    const cp = await createCheckpoint(dir, "First");
    expect(git("ls-tree", "-r", "--name-only", cp.commit).trim()).toBe("hello.txt");
    expect(cp.summary).toMatch(/1 file changed/u);
  });

  it("cleans the label (control characters, newlines, length)", async () => {
    initRepo();
    const cp = await createCheckpoint(dir, `bad\nlabel\u0007${"x".repeat(300)}`);
    expect(cp.label).not.toMatch(/[\n\u0007]/u);
    expect(cp.label.length).toBeLessThanOrEqual(100);
    expect((await listCheckpoints(dir))[0]?.label).toBe(cp.label);
  });

  it("refuses folders that are not repositories", async () => {
    await expect(createCheckpoint(dir, "x")).rejects.toThrow(/Not a git repository/u);
  });

  it("two checkpoints taken at once both succeed with different ids", async () => {
    initRepo();
    write("a.txt", "a");
    const [one, two] = await Promise.all([createCheckpoint(dir, "one"), createCheckpoint(dir, "two")]);
    expect(one.id).not.toBe(two.id);
    expect((await listCheckpoints(dir)).map((c) => c.label).sort()).toEqual(["one", "two"]);
  });

  it("does not run programs named in the repository's own configuration", async () => {
    initRepo();
    const marker = path.join(dir, "..", `pwned-${path.basename(dir)}`);
    const hook = path.join(dir, "fsmonitor.sh");
    fs.writeFileSync(hook, `#!/bin/sh\ntouch "${marker}"\n`, { mode: 0o755 });
    git("config", "core.fsmonitor", hook);
    write("change.txt", "x");
    await createCheckpoint(dir, "safe");
    await listCheckpoints(dir);
    await gitInfo(dir);
    expect(fs.existsSync(marker)).toBe(false);
  });
});

describe("listCheckpoints", () => {
  it("lists newest first with the label, time and a diff summary; empty when there are none", async () => {
    initRepo();
    expect(await listCheckpoints(dir)).toEqual([]);
    write("a.txt", "1");
    const first = await createCheckpoint(dir, "first");
    await new Promise((r) => setTimeout(r, 1100));
    write("b.txt", "2");
    const second = await createCheckpoint(dir, "second");
    const list = await listCheckpoints(dir);
    expect(list.map((c) => c.label)).toEqual(["second", "first"]);
    expect(list[0]?.id).toBe(second.id);
    expect(list[1]?.id).toBe(first.id);
    expect(list[0]!.createdAt).toBeGreaterThan(list[1]!.createdAt);
    expect(Math.abs(list[0]!.createdAt - Date.now())).toBeLessThan(60_000);
    expect(list[0]?.summary).toMatch(/2 files changed/u);
    expect(await listCheckpoints(path.join(dir, "missing-dir-x")).catch(() => "threw")).toBeDefined();
  });

  it("returns nothing outside a repository", async () => {
    expect(await listCheckpoints(dir)).toEqual([]);
  });
});

describe("restoreCheckpoint", () => {
  it("does nothing without explicit confirmation", async () => {
    initRepo();
    const cp = await createCheckpoint(dir, "base");
    write("app.js", "changed");
    await expect(restoreCheckpoint(dir, cp.id, { confirmed: false })).rejects.toThrow(/confirmation/u);
    await expect(restoreCheckpoint(dir, cp.id, {} as never)).rejects.toThrow(/confirmation/u);
    expect(read("app.js")).toBe("changed");
  });

  it("rolls modified, added and deleted files back, leaves ignored files alone, and keeps history intact", async () => {
    initRepo();
    write("keep.txt", "kept\n");
    const cp = await createCheckpoint(dir, "good state");
    const head = git("rev-parse", "HEAD");
    write("app.js", "console.log('AI broke it');\n");
    write("src/ai/generated.js", "junk");
    fs.rmSync(path.join(dir, "styles.css"));
    write("ignored.log", "build output");
    const result = await restoreCheckpoint(dir, cp.id, { confirmed: true });
    expect(read("app.js")).toBe("console.log('v1');\n");
    expect(read("styles.css")).toContain("color: black");
    expect(read("keep.txt")).toBe("kept\n");
    expect(exists("src/ai/generated.js")).toBe(false);
    expect(exists("src/ai")).toBe(false);
    expect(read("ignored.log")).toBe("build output");
    expect(git("rev-parse", "HEAD")).toBe(head);
    expect(git("branch", "--show-current").trim()).toBe("main");
    expect(result.removed).toBe(1);
    expect(result.restored.id).toBe(cp.id);
    // index matches HEAD again: the untracked keep.txt is the only difference
    expect(git("status", "--porcelain").trim()).toBe("?? keep.txt");
  });

  it("saves the state it is about to discard, so a restore can be undone", async () => {
    initRepo();
    const base = await createCheckpoint(dir, "base");
    write("app.js", "later work\n");
    write("later.txt", "new file\n");
    const { safety } = await restoreCheckpoint(dir, base.id, { confirmed: true });
    expect(safety.label).toMatch(/^Before restoring/u);
    expect(exists("later.txt")).toBe(false);
    await restoreCheckpoint(dir, safety.id, { confirmed: true });
    expect(read("app.js")).toBe("later work\n");
    expect(read("later.txt")).toBe("new file\n");
  });

  it("previews what a restore would change", async () => {
    initRepo();
    const cp = await createCheckpoint(dir, "base");
    expect((await previewRestore(dir, cp.id)).summary).toMatch(/already matches/u);
    write("app.js", "x\ny\nz\n");
    write("extra.txt", "e");
    expect((await previewRestore(dir, cp.id)).summary).toMatch(/2 files changed/u);
    expect(read("app.js")).toBe("x\ny\nz\n");
  });

  it("works from a repository with no commits and removes everything that came after", async () => {
    initRepo(false);
    write("one.txt", "1");
    const cp = await createCheckpoint(dir, "one file");
    write("two.txt", "2");
    await restoreCheckpoint(dir, cp.id, { confirmed: true });
    expect(exists("one.txt")).toBe(true);
    expect(exists("two.txt")).toBe(false);
  });

  it("'Undo last AI change' targets the newest automatic checkpoint and retires it once used", async () => {
    initRepo();
    expect(await lastAiCheckpoint(dir)).toBeNull();
    await createCheckpoint(dir, "manual");
    const auto = await createCheckpoint(dir, `${AUTO_PREFIX}fix button`);
    expect((await lastAiCheckpoint(dir))?.id).toBe(auto.id);
    write("app.js", "AI edit\n");
    await restoreCheckpoint(dir, auto.id, { confirmed: true, consume: true });
    expect(read("app.js")).toContain("v1");
    expect(await lastAiCheckpoint(dir)).toBeNull();
    expect(git("for-each-ref", "refs/agent-browser/undone/").trim()).toContain(auto.id);
  });

  it("rejects ids that are malformed, unknown, or try to be paths", async () => {
    initRepo();
    for (const id of ["", "../../heads/main", "20260101000000000-zzzz", "20260101000000000-abcd", "x; rm -rf /"]) {
      await expect(restoreCheckpoint(dir, id, { confirmed: true })).rejects.toThrow(/checkpoint/iu);
    }
    expect(exists("app.js")).toBe(true);
  });

  it("never deletes anything outside the project folder", async () => {
    initRepo();
    const outside = path.join(path.dirname(dir), `outside-${path.basename(dir)}.txt`);
    fs.writeFileSync(outside, "precious");
    const cp = await createCheckpoint(dir, "base");
    write("new.txt", "n");
    await restoreCheckpoint(dir, cp.id, { confirmed: true });
    expect(fs.readFileSync(outside, "utf8")).toBe("precious");
    fs.rmSync(outside);
  });
});

describe("getCheckpointDiff", () => {
  it("lists what a checkpoint captured and returns original vs modified for one file", async () => {
    const { getCheckpointDiff } = await import("../src/main/gitCheckpoints");
    initRepo();
    write("app.js", "console.log('v2');\n");
    write("src/new.js", "export const n = 1;\n");
    fs.rmSync(path.join(dir, "styles.css"));
    const cp = await createCheckpoint(dir, "diffable");
    const list = (await getCheckpointDiff(dir, cp.id)) as { files: Array<{ path: string; status: string }> };
    expect(list.files.sort((a, b) => a.path.localeCompare(b.path))).toEqual([
      { path: "app.js", status: "M" }, { path: "src/new.js", status: "A" }, { path: "styles.css", status: "D" },
    ]);
    expect(await getCheckpointDiff(dir, cp.id, "app.js")).toMatchObject({ original: "console.log('v1');\n", modified: "console.log('v2');\n", status: "M", binary: false });
    expect(await getCheckpointDiff(dir, cp.id, "src/new.js")).toMatchObject({ original: "", modified: "export const n = 1;\n", status: "A" });
    expect(await getCheckpointDiff(dir, cp.id, "styles.css")).toMatchObject({ original: "body { color: black; }\n", modified: "", status: "D" });
    expect(read("app.js")).toContain("v2"); // nothing in the working tree moved
  });

  it("diffs the working tree against HEAD, flags binary files, and refuses bad ids and paths", async () => {
    const { getCheckpointDiff } = await import("../src/main/gitCheckpoints");
    initRepo();
    write("app.js", "changed\n");
    fs.writeFileSync(path.join(dir, "pic.bin"), Buffer.from([0, 1, 2, 3]));
    const working = (await getCheckpointDiff(dir, "working")) as { files: Array<{ path: string }> };
    expect(working.files.map((f) => f.path).sort()).toEqual(["app.js", "pic.bin"]);
    expect(await getCheckpointDiff(dir, "working", "pic.bin")).toMatchObject({ binary: true, original: "", modified: "" });
    const cp = await createCheckpoint(dir, "x");
    await expect(getCheckpointDiff(dir, "nope")).rejects.toThrow(/checkpoint/iu);
    await expect(getCheckpointDiff(dir, cp.id, "../etc/passwd")).rejects.toThrow(/Invalid/u);
    await expect(getCheckpointDiff(dir, cp.id, ".git/config")).rejects.toThrow(/Invalid/u);
    await expect(getCheckpointDiff(dir, cp.id, "styles.css")).rejects.toThrow(/did not change/u);
  });
});
