import { execFile } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

/**
 * Git Time Machine: restore points for a project folder that is a git repository.
 *
 * A checkpoint is a commit object pointed at by refs/agent-browser/checkpoints/<id>. It is built from a
 * throw-away index (git add -A into a temporary GIT_INDEX_FILE), so the real index, the branch, the stash
 * and the history are never touched and untracked (but not ignored) files are captured too. Restoring
 * puts the working tree back to a checkpoint, after first saving the current state as another checkpoint
 * so a restore can itself be undone.
 */

export const CHECKPOINT_REF = "refs/agent-browser/checkpoints/";
export const UNDONE_REF = "refs/agent-browser/undone/";
export const AUTO_PREFIX = "Before AI: ";
const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
const KEEP = 50;
const ID = /^\d{17}-[0-9a-f]{4}$/u;
const IDENTITY = { name: "Checkpoint", email: "checkpoints@agent-browser.local" };

export class GitCheckpointError extends Error {}

export interface Checkpoint {
  id: string;
  label: string;
  /** Epoch milliseconds. */
  createdAt: number;
  commit: string;
  /** What this checkpoint captured on top of the commit it was taken from, e.g. "3 files changed, 12 insertions(+)". */
  summary: string;
  /** Saved automatically just before an AI edit. */
  auto: boolean;
}

export interface GitInfo {
  isRepo: boolean;
  /** Why checkpoints are unavailable here. */
  reason: string | null;
  hasCommits: boolean;
  /** Uncommitted changes (including untracked files) right now. */
  dirty: boolean;
}

// ---- running git -------------------------------------------------------------------------------

interface RunOptions { env?: NodeJS.ProcessEnv; input?: string }

/** Flags that stop a repository's own configuration from running programs while we read or snapshot it. */
const HARDEN = ["-c", "core.fsmonitor=false", "-c", `core.hooksPath=${os.devNull}`, "-c", "core.quotepath=off", "-c", "protocol.ext.allow=never"];

function git(dir: string, args: string[], opts: RunOptions = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile("git", [...HARDEN, ...args], {
      cwd: dir,
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0", GIT_PAGER: "cat", ...opts.env },
      maxBuffer: 64 * 1024 * 1024,
      timeout: 120_000,
      windowsHide: true,
      encoding: "utf8",
    }, (error, stdout, stderr) => {
      if (!error) return resolve(stdout);
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "ENOENT") return reject(new GitCheckpointError("git is not installed (or not on PATH)"));
      reject(new GitCheckpointError(String(stderr || error.message).trim().split("\n").slice(-3).join(" ") || "git failed"));
    });
    if (opts.input !== undefined) child.stdin?.end(opts.input);
  });
}

const trim = (s: string) => s.trim();

/** One operation at a time per folder: two overlapping snapshots or restores would fight over the working tree. */
const locks = new Map<string, Promise<unknown>>();
function exclusive<T>(dir: string, job: () => Promise<T>): Promise<T> {
  const previous = locks.get(dir) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(job);
  locks.set(dir, next);
  void next.finally(() => { if (locks.get(dir) === next) locks.delete(dir); }).catch(() => undefined);
  return next;
}

function realDir(dir: string): string {
  try { return fs.realpathSync(dir); } catch { throw new GitCheckpointError("That folder does not exist"); }
}

// ---- repository state --------------------------------------------------------------------------

export async function gitInfo(dir: string): Promise<GitInfo> {
  const none = (reason: string): GitInfo => ({ isRepo: false, reason, hasCommits: false, dirty: false });
  let root: string;
  try {
    root = trim(await git(dir, ["rev-parse", "--show-toplevel"]));
  } catch (error) {
    return none(error instanceof GitCheckpointError && /not installed/u.test(error.message) ? error.message : "Not a git repository");
  }
  let here: string;
  try { here = realDir(dir); } catch { return none("That folder does not exist"); }
  if (fs.realpathSync(root) !== here) return none("This folder is inside a larger git repository; open the repository's top folder to use checkpoints");
  const hasCommits = await git(dir, ["rev-parse", "--verify", "-q", "HEAD"]).then(() => true, () => false);
  const dirty = (await git(dir, ["status", "--porcelain", "--untracked-files=normal"]).catch(() => "")).trim().length > 0;
  return { isRepo: true, reason: null, hasCommits, dirty };
}

async function requireRepo(dir: string): Promise<{ root: string; head: string | null }> {
  const info = await gitInfo(dir);
  if (!info.isRepo) throw new GitCheckpointError(info.reason ?? "Not a git repository");
  const head = info.hasCommits ? trim(await git(dir, ["rev-parse", "HEAD"])) : null;
  return { root: realDir(dir), head };
}

/** Tree object of the working folder as it is right now (tracked + untracked, ignored files left out), via a temporary index. */
async function snapshotTree(dir: string, head: string | null): Promise<string> {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "ab-index-"));
  const env = { GIT_INDEX_FILE: path.join(scratch, "index") };
  try {
    if (head) await git(dir, ["read-tree", head], { env });
    await git(dir, ["add", "-A", "--", "."], { env });
    return trim(await git(dir, ["write-tree"], { env }));
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

const cleanLabel = (label: string): string =>
  // eslint-disable-next-line no-control-regex
  label.replace(/[\u0000-\u001f\u007f-\u009f]+/gu, " ").replace(/\s+/gu, " ").trim().slice(0, 100) || "Checkpoint";

const newId = (): string => `${new Date().toISOString().replace(/\D/gu, "")}-${crypto.randomBytes(2).toString("hex")}`;

// ---- create / list -----------------------------------------------------------------------------

async function describe(dir: string, ref: string, commit: string, label: string, createdAt: number): Promise<Checkpoint> {
  const parent = await git(dir, ["rev-parse", "--verify", "-q", `${commit}^`]).then(trim, () => EMPTY_TREE);
  const stat = trim(await git(dir, ["diff", "--shortstat", "--no-ext-diff", "--no-textconv", parent, commit]).catch(() => ""));
  return {
    id: ref.slice(CHECKPOINT_REF.length), label, createdAt, commit, summary: stat || "no changes since the last commit",
    auto: label.startsWith(AUTO_PREFIX),
  };
}

async function create(dir: string, label: string): Promise<Checkpoint> {
  const { head } = await requireRepo(dir);
  const tree = await snapshotTree(dir, head);
  const text = cleanLabel(label);
  const env = {
    GIT_AUTHOR_NAME: IDENTITY.name, GIT_AUTHOR_EMAIL: IDENTITY.email,
    GIT_COMMITTER_NAME: IDENTITY.name, GIT_COMMITTER_EMAIL: IDENTITY.email,
  };
  const commit = trim(await git(dir, ["commit-tree", tree, ...(head ? ["-p", head] : []), "-m", text], { env }));
  const id = newId();
  const ref = `${CHECKPOINT_REF}${id}`;
  await git(dir, ["update-ref", ref, commit]);
  await prune(dir);
  return describe(dir, ref, commit, text, Date.now());
}

/** Saves a restore point of the folder as it is now. Never changes the index, branch, stash or history. */
export function createCheckpoint(dir: string, label: string): Promise<Checkpoint> {
  return exclusive(realDir(dir), () => create(dir, label));
}

async function prune(dir: string): Promise<void> {
  const refs = trim(await git(dir, ["for-each-ref", "--sort=-creatordate", "--format=%(refname)", CHECKPOINT_REF])).split("\n").filter(Boolean);
  for (const ref of refs.slice(KEEP)) await git(dir, ["update-ref", "-d", ref]).catch(() => undefined);
}

export async function listCheckpoints(dir: string, limit = 30): Promise<Checkpoint[]> {
  const info = await gitInfo(dir);
  if (!info.isRepo) return [];
  const out = trim(await git(dir, [
    "for-each-ref", "--sort=-creatordate", `--count=${Math.max(1, Math.min(KEEP, limit))}`,
    "--format=%(refname)%09%(objectname)%09%(creatordate:unix)%09%(subject)", CHECKPOINT_REF,
  ]));
  if (!out) return [];
  return Promise.all(out.split("\n").map(async (line) => {
    const [ref = "", commit = "", unix = "0", ...subject] = line.split("\t");
    return describe(dir, ref, commit, subject.join("\t"), Number(unix) * 1000);
  }));
}

async function resolve(dir: string, id: string): Promise<{ ref: string; commit: string }> {
  if (!ID.test(id)) throw new GitCheckpointError("Unknown checkpoint");
  const ref = `${CHECKPOINT_REF}${id}`;
  const commit = await git(dir, ["rev-parse", "--verify", "-q", `${ref}^{commit}`]).then(trim, () => "");
  if (!commit) throw new GitCheckpointError("That checkpoint no longer exists");
  return { ref, commit };
}

/** What restoring a checkpoint would change right now, for the confirmation prompt. */
export async function previewRestore(dir: string, id: string): Promise<{ summary: string }> {
  const { head } = await requireRepo(dir);
  const { commit } = await resolve(dir, id);
  const now = await snapshotTree(dir, head);
  const stat = trim(await git(dir, ["diff", "--shortstat", "--no-ext-diff", "--no-textconv", now, `${commit}^{tree}`]));
  return { summary: stat || "Nothing would change: the folder already matches this checkpoint" };
}

// ---- restore -----------------------------------------------------------------------------------

export interface RestoreOptions {
  /** The person said yes. Without this nothing is touched. */
  confirmed: boolean;
  /** Retire the checkpoint after restoring it (used by "Undo last AI change" so it is not offered twice). */
  consume?: boolean;
}

export interface RestoreResult { restored: Checkpoint; safety: Checkpoint; removed: number }

async function lines(dir: string, args: string[]): Promise<string[]> {
  return (await git(dir, args)).split("\0").filter(Boolean);
}

function removeFile(root: string, rel: string): boolean {
  const target = path.resolve(root, rel);
  if (target === root || !target.startsWith(root + path.sep)) return false;
  try {
    const stat = fs.lstatSync(target);
    if (stat.isDirectory()) return false; // nested repositories are never ours to delete
    fs.rmSync(target, { force: true });
  } catch { return false; }
  // tidy directories the removal emptied
  for (let d = path.dirname(target); d.startsWith(root + path.sep); d = path.dirname(d)) {
    try { fs.rmdirSync(d); } catch { break; }
  }
  return true;
}

async function restore(dir: string, id: string, opts: RestoreOptions): Promise<RestoreResult> {
  if (opts.confirmed !== true) throw new GitCheckpointError("Restoring needs your confirmation");
  const { root, head } = await requireRepo(dir);
  const { ref, commit } = await resolve(dir, id);
  const target = await describe(dir, ref, commit, trim(await git(dir, ["log", "-1", "--format=%s", commit])), Date.now());
  const safety = await create(dir, `Before restoring ${id.slice(0, 8)}`);

  const keep = new Set(await lines(dir, ["ls-tree", "-r", "-z", "--name-only", commit]));
  const current = await lines(dir, ["ls-files", "-z", "--cached", "--others", "--exclude-standard"]);
  let removed = 0;
  for (const file of current) if (!keep.has(file) && removeFile(root, file)) removed += 1;
  if (keep.size > 0) await git(dir, ["restore", `--source=${commit}`, "--worktree", "--", "."]);
  // leave the index matching HEAD so everything that differs shows up as an ordinary change
  if (head) await git(dir, ["reset", "-q"]); else await git(dir, ["read-tree", "--empty"]);

  if (opts.consume) {
    await git(dir, ["update-ref", `${UNDONE_REF}${id}`, commit]);
    await git(dir, ["update-ref", "-d", ref]);
  }
  return { restored: target, safety, removed };
}

/** Puts the working folder back to a checkpoint (after saving the current state as one). Requires `confirmed: true`. */
export function restoreCheckpoint(dir: string, id: string, opts: RestoreOptions): Promise<RestoreResult> {
  return exclusive(realDir(dir), () => restore(dir, id, opts));
}

/** The newest automatic "Before AI" checkpoint, or null. */
export async function lastAiCheckpoint(dir: string): Promise<Checkpoint | null> {
  return (await listCheckpoints(dir, KEEP)).find((c) => c.auto) ?? null;
}

// ---- diffs (Code workspace) -------------------------------------------------------------------------

export interface DiffFile { path: string; status: "A" | "M" | "D" }
export interface FileDiff { path: string; original: string; modified: string; binary: boolean; tooLarge: boolean; status: DiffFile["status"] }
const MAX_DIFF_BYTES = 1024 * 1024;

async function treesFor(dir: string, id: string): Promise<{ original: string; modified: string }> {
  const { head } = await requireRepo(dir);
  if (id === "working") {
    return { original: head ? `${head}^{tree}` : EMPTY_TREE, modified: await snapshotTree(dir, head) };
  }
  const { commit } = await resolve(dir, id);
  const parent = await git(dir, ["rev-parse", "--verify", "-q", `${commit}^`]).then(trim, () => "");
  return { original: parent ? `${parent}^{tree}` : EMPTY_TREE, modified: `${commit}^{tree}` };
}

function cleanGitPath(file: string): string {
  if (file.length === 0 || file.length > 1024 || file.includes("\0") || file.startsWith("/") || file.split("/").some((p) => p === ".." || p === ".git")) {
    throw new GitCheckpointError("Invalid file path");
  }
  return file;
}

async function blob(dir: string, tree: string, file: string): Promise<{ text: string; size: number; binary: boolean } | null> {
  const spec = `${tree}:${file}`;
  const size = await git(dir, ["cat-file", "-s", spec]).then((s) => Number(trim(s)), () => -1);
  if (size < 0) return null;
  if (size > MAX_DIFF_BYTES) return { text: "", size, binary: false };
  const text = await git(dir, ["cat-file", "blob", spec]).catch(() => "");
  return { text, size, binary: text.slice(0, 8000).includes("\0") };
}

/**
 * What a checkpoint changed (id of a checkpoint, or "working" for uncommitted changes against HEAD).
 * Without `filePath`: the list of changed files. With it: that file's original and modified text for Monaco's diff editor.
 */
export async function getCheckpointDiff(dir: string, id: string, filePath?: string): Promise<{ files: DiffFile[] } | FileDiff> {
  const trees = await treesFor(dir, id);
  const names = (await git(dir, ["diff", "--name-status", "-z", "--no-renames", "--no-ext-diff", "--no-textconv", trees.original, trees.modified])).split("\0").filter(Boolean);
  const files: DiffFile[] = [];
  for (let i = 0; i + 1 < names.length; i += 2) {
    const status = names[i]!.charAt(0);
    if (status === "A" || status === "M" || status === "D") files.push({ status, path: names[i + 1]! });
    else if (status === "T") files.push({ status: "M", path: names[i + 1]! });
  }
  if (filePath === undefined) return { files };
  const file = cleanGitPath(filePath);
  const entry = files.find((f) => f.path === file);
  if (!entry) throw new GitCheckpointError("That file did not change in this checkpoint");
  const [before, after] = await Promise.all([blob(dir, trees.original, file), blob(dir, trees.modified, file)]);
  const tooLarge = (before?.size ?? 0) > MAX_DIFF_BYTES || (after?.size ?? 0) > MAX_DIFF_BYTES;
  const binary = Boolean(before?.binary || after?.binary);
  return {
    path: file, status: entry.status, tooLarge, binary,
    original: tooLarge || binary ? "" : before?.text ?? "",
    modified: tooLarge || binary ? "" : after?.text ?? "",
  };
}
