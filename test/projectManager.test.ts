import { EventEmitter } from "node:events";
import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ProjectManager } from "../src/main/projectManager";
import { detectPackageManager, detectRuntime, parseLocalUrl, stripAnsi } from "../src/main/projectRuntime";

let root: string;
const mk = (name = "proj") => { const d = path.join(root, name); fs.mkdirSync(d, { recursive: true }); return fs.realpathSync(d); };
const put = (dir: string, file: string, text = "") => { fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true }); fs.writeFileSync(path.join(dir, file), text); };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (fn: () => boolean, ms = 6000) => { const end = Date.now() + ms; while (!fn()) { if (Date.now() > end) throw new Error("timed out"); await sleep(25); } };
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

beforeEach(() => { root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ab-proj-"))); });
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); });

describe("detectRuntime", () => {
  it("prefers a package.json dev script, then start, and honours the lockfile's package manager", () => {
    const d = mk();
    put(d, "package.json", JSON.stringify({ scripts: { dev: "vite", start: "node ." } }));
    expect(detectRuntime(d)).toMatchObject({ kind: "node", label: "npm run dev", command: "npm", args: ["run", "dev"] });
    put(d, "package.json", JSON.stringify({ scripts: { start: "node ." } }));
    expect(detectRuntime(d)).toMatchObject({ label: "npm start", args: ["start"] });
    put(d, "pnpm-lock.yaml");
    expect(detectRuntime(d)).toMatchObject({ command: "pnpm", label: "pnpm start" });
    fs.rmSync(path.join(d, "pnpm-lock.yaml"));
    put(d, "yarn.lock");
    put(d, "package.json", JSON.stringify({ scripts: { dev: "next dev" } }));
    expect(detectRuntime(d)).toMatchObject({ command: "yarn", args: ["dev"], label: "yarn dev" });
    fs.rmSync(path.join(d, "yarn.lock"));
    put(d, "bun.lockb");
    expect(detectRuntime(d)).toMatchObject({ command: "bun", args: ["run", "dev"] });
    expect(detectPackageManager(d)).toBe("bun");
  });

  it("ignores a package.json with no usable script and one that is not valid JSON", () => {
    const d = mk();
    put(d, "package.json", JSON.stringify({ scripts: { test: "vitest", build: "tsc" } }));
    expect(detectRuntime(d)).toBeNull();
    put(d, "package.json", "{ not json");
    put(d, "index.html", "<h1>hi</h1>");
    expect(detectRuntime(d)?.kind).toBe("static");
    put(d, "package.json", JSON.stringify({ scripts: { dev: 42 } }));
    expect(detectRuntime(d)?.kind).toBe("static");
  });

  it("finds run.sh, Django, Python entry points and a project virtualenv", () => {
    const sh = mk("sh");
    put(sh, "run.sh", "echo hi");
    expect(detectRuntime(sh, "linux")).toMatchObject({ kind: "shell", command: "sh", args: ["run.sh"] });
    expect(detectRuntime(sh, "win32")).toBeNull();

    const dj = mk("dj");
    put(dj, "manage.py"); put(dj, "requirements.txt", "django");
    expect(detectRuntime(dj, "linux")).toMatchObject({ kind: "python", command: "python3", args: ["manage.py", "runserver"] });

    const py = mk("py");
    put(py, "pyproject.toml", "[project]"); put(py, "main.py", "print(1)");
    expect(detectRuntime(py, "linux")).toMatchObject({ kind: "python", label: "python main.py" });
    put(py, ".venv/bin/python");
    expect(detectRuntime(py, "linux")?.command).toBe(path.join(py, ".venv", "bin", "python"));
    expect(detectRuntime(py, "win32")?.command).toBe("python");

    const bare = mk("bare");
    put(bare, "requirements.txt", "flask");
    expect(detectRuntime(bare, "linux")).toBeNull();
  });

  it("falls back to a static site, run via the built-in server, and reports nothing for empty folders", () => {
    const d = mk("site");
    put(d, "index.html", "<h1>x</h1>");
    const plan = detectRuntime(d, "linux", "/path/to/electron");
    expect(plan).toMatchObject({ kind: "static", command: "/path/to/electron", env: { ELECTRON_RUN_AS_NODE: "1" } });
    expect(plan?.args[0]).toBe("-e");
    expect(plan?.args[2]).toBe(d);
    expect(detectRuntime(mk("empty"))).toBeNull();
  });
});

describe("parseLocalUrl", () => {
  it.each([
    ["  ➜  Local:   http://localhost:5173/", "http://localhost:5173/"],
    ["- Local:        http://localhost:3000", "http://localhost:3000/"],
    [" * Running on http://127.0.0.1:5000", "http://127.0.0.1:5000/"],
    ["Starting development server at http://127.0.0.1:8000/", "http://127.0.0.1:8000/"],
    ["Serving HTTP on 0.0.0.0 port 8000 (http://0.0.0.0:8000/) ...", "http://localhost:8000/"],
    ["Server ready at https://localhost:8443/graphql", "https://localhost:8443/"],
    ["listening on http://[::1]:4000", "http://localhost:4000/"],
    ["Server listening on port 3001", "http://localhost:3001/"],
    ["App running on port: 8080", "http://localhost:8080/"],
    ["Listening on :9090", "http://localhost:9090/"],
    ["\u001b[32m➜\u001b[39m  \u001b[1mLocal\u001b[22m:   \u001b[36mhttp://localhost:\u001b[1m4321\u001b[22m/\u001b[39m", "http://localhost:4321/"],
  ])("%j", (line, expected) => { expect(parseLocalUrl(line)).toBe(expected); });

  it("ignores addresses that are not this machine, invalid ports and chatter", () => {
    expect(parseLocalUrl("Network: http://192.168.1.20:5173/")).toBeNull();
    expect(parseLocalUrl("see https://example.com:8080/docs")).toBeNull();
    expect(parseLocalUrl("http://localhost:99999/")).toBeNull();
    expect(parseLocalUrl("listening on port 0")).toBeNull();
    expect(parseLocalUrl("compiled successfully in 2s")).toBeNull();
    expect(parseLocalUrl("")).toBeNull();
  });

  it("picks the local address when a network address is printed first", () => {
    expect(parseLocalUrl("Network: http://192.168.1.20:5173/\nLocal: http://localhost:5173/")).toBe("http://localhost:5173/");
  });

  it("stripAnsi removes colour and cursor sequences", () => {
    expect(stripAnsi("\u001b[1m\u001b[31mred\u001b[0m\u001b[2K ok")).toBe("red ok");
  });
});

describe("recent projects", () => {
  it("remembers folders newest first, once each, capped at 12, in a private file", () => {
    const file = path.join(root, "state", "projects.json");
    const pm = new ProjectManager({ file });
    const dirs = Array.from({ length: 14 }, (_, i) => mk(`p${i}`));
    for (const d of dirs) pm.open(d);
    pm.open(dirs[5]!);
    const recent = pm.recent().map((r) => r.path);
    expect(recent).toHaveLength(12);
    expect(recent[0]).toBe(dirs[5]);
    expect(new Set(recent).size).toBe(12);
    if (process.platform !== "win32") expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    expect(new ProjectManager({ file }).recent().map((r) => r.path)).toEqual(recent);
  });

  it("drops folders that no longer exist, survives a corrupt file, and only trusts remembered folders", () => {
    const file = path.join(root, "projects.json");
    const gone = mk("gone"); const kept = mk("kept");
    const pm = new ProjectManager({ file });
    pm.open(gone); pm.open(kept);
    fs.rmSync(gone, { recursive: true });
    expect(pm.recent().map((r) => r.path)).toEqual([kept]);
    expect(pm.isKnown(kept)).toBe(true);
    expect(pm.isKnown(os.homedir())).toBe(false);
    expect(pm.isKnown("relative/path")).toBe(false);
    expect(pm.isKnown(42)).toBe(false);
    fs.writeFileSync(file, '{"recent":[{"path":"relative","openedAt":1},{"path":5},{"path":"/tmp","openedAt":"x"}]}');
    expect(new ProjectManager({ file }).recent()).toEqual([]);
    fs.writeFileSync(file, "garbage");
    expect(new ProjectManager({ file }).recent()).toEqual([]);
  });

  it("open() rejects things that are not folders", () => {
    const pm = new ProjectManager({ file: path.join(root, "p.json") });
    const f = path.join(root, "file.txt"); fs.writeFileSync(f, "x");
    expect(() => pm.open(f)).toThrow(/not a folder/u);
    expect(() => pm.open(path.join(root, "nope"))).toThrow(/does not exist/u);
    expect(() => pm.open("rel")).toThrow(/Pick a folder/u);
  });
});

describe.runIf(process.platform !== "win32")("running a dev server", () => {
  it("starts it, reads its address from the output, and stops the whole process tree", async () => {
    const d = mk("shell");
    put(d, "run.sh", 'echo "Local: http://localhost:4321/"\nsleep 300 &\necho $! > child.pid\nwait\n');
    const pm = new ProjectManager({ file: path.join(root, "p.json") });
    pm.open(d);
    const logs: string[] = [];
    pm.on("log", (e: { line: string }) => logs.push(e.line));
    const states: boolean[] = [];
    pm.on("state", (s: { running: boolean }) => states.push(s.running));
    expect(pm.start(d).running).toBe(true);
    await until(() => pm.state(d).url !== null && fs.existsSync(path.join(d, "child.pid")));
    expect(pm.state(d).url).toBe("http://localhost:4321/");
    expect(pm.info(d)).toMatchObject({ running: true, url: "http://localhost:4321/", runtime: { kind: "shell", label: "sh run.sh" } });
    expect(logs).toContain("Local: http://localhost:4321/");
    expect(() => pm.start(d)).toThrow(/already running/u);
    const shellPid = pm.state(d).pid!;
    const sleeperPid = Number(fs.readFileSync(path.join(d, "child.pid"), "utf8"));
    expect(alive(shellPid) && alive(sleeperPid)).toBe(true);
    await pm.stop(d);
    await until(() => !alive(sleeperPid) && !alive(shellPid));
    expect(pm.state(d).running).toBe(false);
    expect(states).toContain(false);
    expect(pm.logs(d).join("\n")).toContain("Local: http://localhost:4321/");
  });

  it("reports a server that exits on its own, with the exit code", async () => {
    const d = mk("crash");
    put(d, "run.sh", 'echo "booting"\necho "bad config" >&2\nexit 3\n');
    const pm = new ProjectManager({ file: path.join(root, "p.json") });
    pm.open(d);
    pm.start(d);
    await until(() => !pm.state(d).running);
    expect(pm.state(d)).toMatchObject({ running: false, exitCode: 3, note: "Exited with code 3" });
    expect(pm.logs(d).join("\n")).toMatch(/booting[\s\S]*bad config/u);
  });

  it("refuses folders that were never opened as projects, and folders it cannot run", () => {
    const pm = new ProjectManager({ file: path.join(root, "p.json") });
    const d = mk("a");
    expect(() => pm.start(d)).toThrow(/Open the folder as a project first/u);
    pm.open(d);
    expect(() => pm.start(d)).toThrow(/Could not tell how to run/u);
  });

  it("serves a static site on loopback only, and will not serve files outside the folder", async () => {
    const d = mk("site");
    put(d, "index.html", "<h1>Hello Studio</h1>");
    put(d, "app.css", "body{color:red}");
    fs.writeFileSync(path.join(root, "secret.txt"), "top secret");
    fs.symlinkSync(path.join(root, "secret.txt"), path.join(d, "link.txt"));
    const pm = new ProjectManager({ file: path.join(root, "p.json") });
    pm.open(d);
    pm.start(d);
    await until(() => pm.state(d).url !== null);
    const base = new URL(pm.state(d).url!);
    expect(base.hostname).toBe("127.0.0.1");
    const get = (p: string) => new Promise<{ status: number; body: string; type: string }>((resolve, reject) => {
      http.get({ host: "127.0.0.1", port: Number(base.port), path: p }, (res) => {
        let body = ""; res.setEncoding("utf8"); res.on("data", (c) => { body += c; });
        res.on("end", () => resolve({ status: res.statusCode ?? 0, body, type: String(res.headers["content-type"]) }));
      }).on("error", reject);
    });
    const home = await get("/");
    expect(home).toMatchObject({ status: 200, body: "<h1>Hello Studio</h1>" });
    expect(home.type).toMatch(/text\/html/u);
    expect((await get("/app.css")).type).toMatch(/text\/css/u);
    expect((await get("/missing")).status).toBe(404);
    // the URL parser folds %2e%2e into the folder itself (404); a smuggled slash reaches the guard (403); a symlink out is refused (403)
    const dotted = await get("/%2e%2e/secret.txt");
    expect([403, 404]).toContain(dotted.status);
    expect(dotted.body).not.toContain("top secret");
    expect((await get("/..%2fsecret.txt")).status).toBe(403);
    expect((await get("/%2e%2e%2f%2e%2e%2fsecret.txt")).status).toBe(403);
    const linked = await get("/link.txt");
    expect(linked.status).toBe(403);
    expect(linked.body).not.toContain("top secret");
    expect((await get("/a%00b")).status).toBe(400);
    await pm.stop(d);
    await until(() => !pm.state(d).running);
  });

  it("stops a static server in well under a second, even with a keep-alive connection open", async () => {
    const d = mk("fast");
    put(d, "index.html", "<h1>x</h1>");
    const pm = new ProjectManager({ file: path.join(root, "p.json") });
    pm.open(d);
    pm.start(d);
    await until(() => pm.state(d).url !== null);
    const port = Number(new URL(pm.state(d).url!).port);
    const agent = new http.Agent({ keepAlive: true });
    await new Promise<void>((resolve, reject) => http.get({ host: "127.0.0.1", port, path: "/", agent }, (res) => { res.resume(); res.on("end", resolve); }).on("error", reject));
    const started = Date.now();
    await pm.stop(d);
    const took = Date.now() - started;
    agent.destroy();
    expect(pm.state(d).running).toBe(false);
    expect(took).toBeLessThan(1500);
  });

  it("dispose() takes every running server down", async () => {
    const d = mk("dispose");
    put(d, "run.sh", "echo up\nsleep 300\n");
    const pm = new ProjectManager({ file: path.join(root, "p.json") });
    pm.open(d);
    pm.start(d);
    await until(() => pm.logs(d).includes("up"));
    const pid = pm.state(d).pid!;
    pm.dispose();
    await until(() => !alive(pid));
  });

  it("reports a spawn failure as a stopped project with the reason", async () => {
    const d = mk("fake");
    put(d, "run.sh", "x");
    const fake = new EventEmitter() as EventEmitter & { stdout: null; stderr: null; pid?: number };
    fake.stdout = null; fake.stderr = null;
    const pm = new ProjectManager({ file: path.join(root, "p.json"), spawnImpl: () => fake as never });
    pm.open(d);
    pm.start(d);
    fake.emit("error", new Error("spawn sh ENOENT"));
    expect(pm.state(d)).toMatchObject({ running: false, note: "Could not start: spawn sh ENOENT" });
    expect(pm.logs(d).join("\n")).toContain("could not start");
  });
});
