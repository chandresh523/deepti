import { describe, expect, it, vi } from "vitest";
import { cpuCapForRate, createPlatformGovernor, hardMemoryCapBytes, WinJobApi } from "../src/main/platformGovernor";

const MB = 1024 * 1024;
function fakeApi(over: Partial<WinJobApi> = {}) {
  const calls: string[] = [];
  const api: WinJobApi = {
    createJob: () => { calls.push("create"); return { job: calls.length }; },
    setMemoryLimit: (_j, b) => { calls.push(`mem:${b}`); return true; },
    setCpuCap: (_j, r) => { calls.push(`cpu:${r}`); return true; },
    assign: (_j, pid) => { calls.push(`assign:${pid}`); return true; },
    close: () => { calls.push("close"); },
    ...over,
  };
  return { api, calls };
}

describe("PlatformGovernor capabilities", () => {
  it.each(["darwin", "linux"] as const)("%s has no OS enforcement and never throws", (platform) => {
    const g = createPlatformGovernor(platform, () => { throw new Error("must not load"); });
    expect(g.capabilities).toMatchObject({ platform, osHardMemoryCap: false, osCpuAffinity: false });
    expect(g.apply(123, { memoryBytes: 512 * MB, cpuRate: 4 })).toMatchObject({ memory: false, cpu: false });
    expect(() => { g.release(123); g.dispose(); }).not.toThrow();
  });

  it("win32 with kernel32 reports OS memory and CPU caps", () => {
    const { api } = fakeApi();
    const g = createPlatformGovernor("win32", () => api, 8);
    expect(g.capabilities).toMatchObject({ platform: "win32", osHardMemoryCap: true, osCpuAffinity: true });
  });

  it.each([["loader returns null", () => null], ["loader throws", () => { throw new Error("no koffi"); }]])(
    "win32 falls back to CDP-only when %s", (_n, load) => {
      const g = createPlatformGovernor("win32", load as () => WinJobApi | null);
      expect(g.capabilities).toMatchObject({ platform: "win32", osHardMemoryCap: false, osCpuAffinity: false });
      expect(g.capabilities.notes[0]).toMatch(/CDP/u);
      expect(g.apply(1, { memoryBytes: 1, cpuRate: 1 })).toMatchObject({ memory: false, cpu: false });
    });
});

describe("Windows job governor", () => {
  it("creates one job per pid, sets memory + cpu, assigns the process once", () => {
    const { api, calls } = fakeApi();
    const g = createPlatformGovernor("win32", () => api, 4);
    const r = g.apply(77, { memoryBytes: 512 * MB, cpuRate: 4 });
    expect(r).toEqual({ memory: true, cpu: true, reason: null });
    expect(calls).toEqual(["create", `mem:${hardMemoryCapBytes(512 * MB)}`, `cpu:${cpuCapForRate(4, 4)}`, "assign:77"]);
    g.apply(77, { memoryBytes: 1024 * MB, cpuRate: 1 }); // update, no second create/assign
    expect(calls.filter((c) => c === "create")).toHaveLength(1);
    expect(calls.filter((c) => c.startsWith("assign"))).toHaveLength(1);
    expect(calls.at(-1)).toBe("cpu:null"); // throttle removed -> cap lifted
  });

  it("closes the job on release and dispose", () => {
    const { api, calls } = fakeApi();
    const g = createPlatformGovernor("win32", () => api);
    g.apply(1, { memoryBytes: MB, cpuRate: 1 });
    g.apply(2, { memoryBytes: MB, cpuRate: 1 });
    g.release(1);
    g.dispose();
    expect(calls.filter((c) => c === "close")).toHaveLength(2);
  });

  it("reports and recovers when Windows refuses the assignment", () => {
    const { api, calls } = fakeApi({ assign: () => false });
    const g = createPlatformGovernor("win32", () => api);
    const r = g.apply(5, { memoryBytes: MB, cpuRate: 1 });
    expect(r).toMatchObject({ memory: false, cpu: false });
    expect(r.reason).toMatch(/CDP limits still apply/u);
    expect(calls).toContain("close");
  });

  it("never throws if the native call does", () => {
    const { api } = fakeApi({ setMemoryLimit: () => { throw new Error("boom"); } });
    const g = createPlatformGovernor("win32", () => api);
    expect(g.apply(9, { memoryBytes: MB, cpuRate: 1 }).reason).toMatch(/boom/u);
  });

  it("surfaces a failed CreateJobObject", () => {
    const g = createPlatformGovernor("win32", () => fakeApi({ createJob: () => null }).api);
    expect(g.apply(3, { memoryBytes: MB, cpuRate: 1 }).reason).toMatch(/CreateJobObject/u);
  });
});

describe("limit math", () => {
  it("cpu cap is 1/rate of one core as 1/100 % of the machine, null when unthrottled", () => {
    expect(cpuCapForRate(1, 8)).toBeNull();
    expect(cpuCapForRate(4, 4)).toBe(625);
    expect(cpuCapForRate(2, 1)).toBe(5000);
    expect(cpuCapForRate(1000, 64)).toBeGreaterThanOrEqual(1);
  });
  it("hard memory cap sits well above the heap budget", () => {
    expect(hardMemoryCapBytes(512 * MB)).toBeGreaterThan(512 * MB * 2);
  });
  it("is quiet on unsupported platform loaders", () => {
    const load = vi.fn(() => null);
    createPlatformGovernor("freebsd" as NodeJS.Platform, load);
    expect(load).not.toHaveBeenCalled();
  });
});
