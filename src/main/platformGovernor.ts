import * as os from "node:os";

const MB = 1024 * 1024;

export interface PlatformCapabilities {
  platform: string;
  /** The OS itself can refuse memory past a hard cap for a tab's renderer (Windows Job Objects). */
  osHardMemoryCap: boolean;
  /** The OS itself can cap a tab's CPU share (Windows Job Object CPU rate control). */
  osCpuAffinity: boolean;
  notes: string[];
}

export interface OsLimits { memoryBytes: number; cpuRate: number }
export interface OsApplyResult { memory: boolean; cpu: boolean; reason: string | null }

/**
 * OS-level enforcement on top of the CDP heap budget and CDP CPU throttle, which run on every OS.
 * Implementations never throw: if the OS refuses, the result says so and CDP keeps enforcing.
 */
export interface PlatformGovernor {
  readonly capabilities: PlatformCapabilities;
  apply(pid: number, limits: OsLimits): OsApplyResult;
  release(pid: number): void;
  dispose(): void;
}

const NOT_ENFORCED: OsApplyResult = { memory: false, cpu: false, reason: null };

/** macOS / Linux: no portable per-process hard cap without root, so CDP enforces alone. */
class CdpOnlyGovernor implements PlatformGovernor {
  readonly capabilities: PlatformCapabilities;
  constructor(platform: string, why: string) {
    this.capabilities = { platform, osHardMemoryCap: false, osCpuAffinity: false, notes: [why] };
  }
  apply(): OsApplyResult { return { ...NOT_ENFORCED, reason: this.capabilities.notes[0] ?? null }; }
  release(): void { /* nothing to undo */ }
  dispose(): void { /* nothing held */ }
}

/** The thin slice of kernel32 the Windows governor needs (injectable so it is testable anywhere). */
export interface WinJobApi {
  createJob(): unknown | null;
  setMemoryLimit(job: unknown, bytes: number): boolean;
  /** `ratePerTenThousand`: share of the whole machine in 1/100 of a percent, or null to remove the cap. */
  setCpuCap(job: unknown, ratePerTenThousand: number | null): boolean;
  assign(job: unknown, pid: number): boolean;
  close(job: unknown): void;
}

/** Generous on purpose: a V8 budget of N bytes legitimately commits well beyond N. It only stops runaways. */
export const hardMemoryCapBytes = (heapBudgetBytes: number): number => heapBudgetBytes * 3 + 512 * MB;

/** CPU throttle N× -> 1/N of one core, expressed as 1/100 % of the whole machine (what Windows wants). */
export function cpuCapForRate(rate: number, cpuCount: number): number | null {
  if (!(rate > 1)) return null;
  return Math.min(10000, Math.max(1, Math.round(10000 / Math.max(1, cpuCount) / rate)));
}

class WindowsJobGovernor implements PlatformGovernor {
  readonly capabilities: PlatformCapabilities = {
    platform: "win32",
    osHardMemoryCap: true,
    osCpuAffinity: true,
    notes: ["Per-tab memory and CPU caps are enforced by Windows Job Objects, in addition to the CDP budget."],
  };
  private jobs = new Map<number, unknown>();

  constructor(private readonly api: WinJobApi, private readonly cpuCount: number = os.cpus().length) {}

  apply(pid: number, limits: OsLimits): OsApplyResult {
    try {
      let job = this.jobs.get(pid);
      const fresh = job === undefined;
      if (fresh) {
        job = this.api.createJob();
        if (!job) return { memory: false, cpu: false, reason: "CreateJobObject failed" };
      }
      const memory = this.api.setMemoryLimit(job, hardMemoryCapBytes(limits.memoryBytes));
      const cpu = this.api.setCpuCap(job, cpuCapForRate(limits.cpuRate, this.cpuCount));
      if (fresh) {
        if (!this.api.assign(job, pid)) {
          this.api.close(job);
          return { memory: false, cpu: false, reason: "Windows refused to attach the tab process to a job (it may already be in a restrictive one); CDP limits still apply" };
        }
        this.jobs.set(pid, job);
      }
      return { memory, cpu, reason: memory && cpu ? null : "Windows accepted only part of the OS limits; CDP limits still apply" };
    } catch (error) {
      return { memory: false, cpu: false, reason: `OS limits failed: ${error instanceof Error ? error.message : String(error)}` };
    }
  }

  release(pid: number): void {
    const job = this.jobs.get(pid);
    if (job === undefined) return;
    this.jobs.delete(pid);
    try { this.api.close(job); } catch { /* handle already gone */ }
  }

  dispose(): void {
    for (const pid of [...this.jobs.keys()]) this.release(pid);
  }
}

/** Loads kernel32 through koffi (an optional dependency). Returns null anywhere it cannot work. */
export function loadWinJobApi(): WinJobApi | null {
  if (process.platform !== "win32") return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const koffi = require("koffi") as typeof import("koffi");
    const k32 = koffi.load("kernel32.dll");
    const BasicLimits = koffi.struct("JOBOBJECT_BASIC_LIMIT_INFORMATION", {
      PerProcessUserTimeLimit: "int64_t", PerJobUserTimeLimit: "int64_t", LimitFlags: "uint32_t",
      MinimumWorkingSetSize: "size_t", MaximumWorkingSetSize: "size_t", ActiveProcessLimit: "uint32_t",
      Affinity: "uintptr_t", PriorityClass: "uint32_t", SchedulingClass: "uint32_t",
    });
    const IoCounters = koffi.struct("IO_COUNTERS", {
      ReadOperationCount: "uint64_t", WriteOperationCount: "uint64_t", OtherOperationCount: "uint64_t",
      ReadTransferCount: "uint64_t", WriteTransferCount: "uint64_t", OtherTransferCount: "uint64_t",
    });
    koffi.struct("JOBOBJECT_EXTENDED_LIMIT_INFORMATION", {
      BasicLimitInformation: BasicLimits, IoInfo: IoCounters,
      ProcessMemoryLimit: "size_t", JobMemoryLimit: "size_t", PeakProcessMemoryUsed: "size_t", PeakJobMemoryUsed: "size_t",
    });
    koffi.struct("JOBOBJECT_CPU_RATE_CONTROL_INFORMATION", { ControlFlags: "uint32_t", CpuRate: "uint32_t" });
    const CreateJobObjectW = k32.func("void * __stdcall CreateJobObjectW(void *attrs, const char16_t *name)");
    const SetInformationJobObject = k32.func("bool __stdcall SetInformationJobObject(void *job, int cls, void *info, uint32_t len)");
    const OpenProcess = k32.func("void * __stdcall OpenProcess(uint32_t access, bool inherit, uint32_t pid)");
    const AssignProcessToJobObject = k32.func("bool __stdcall AssignProcessToJobObject(void *job, void *process)");
    const CloseHandle = k32.func("bool __stdcall CloseHandle(void *handle)");
    const EXTENDED = 9, CPU_RATE = 15;
    const LIMIT_PROCESS_MEMORY = 0x100;
    const CPU_ENABLE = 0x1, CPU_HARD_CAP = 0x4;
    const PROCESS_SET_QUOTA = 0x0100, PROCESS_TERMINATE = 0x0001;
    return {
      createJob: () => CreateJobObjectW(null, null) ?? null,
      setMemoryLimit(job, bytes) {
        const info = {
          BasicLimitInformation: { PerProcessUserTimeLimit: 0, PerJobUserTimeLimit: 0, LimitFlags: LIMIT_PROCESS_MEMORY, MinimumWorkingSetSize: 0, MaximumWorkingSetSize: 0, ActiveProcessLimit: 0, Affinity: 0, PriorityClass: 0, SchedulingClass: 0 },
          IoInfo: { ReadOperationCount: 0, WriteOperationCount: 0, OtherOperationCount: 0, ReadTransferCount: 0, WriteTransferCount: 0, OtherTransferCount: 0 },
          ProcessMemoryLimit: bytes, JobMemoryLimit: 0, PeakProcessMemoryUsed: 0, PeakJobMemoryUsed: 0,
        };
        return SetInformationJobObject(job, EXTENDED, koffi.as(info, "JOBOBJECT_EXTENDED_LIMIT_INFORMATION *"), koffi.sizeof("JOBOBJECT_EXTENDED_LIMIT_INFORMATION")) as boolean;
      },
      setCpuCap(job, rate) {
        const info = rate === null ? { ControlFlags: 0, CpuRate: 0 } : { ControlFlags: CPU_ENABLE | CPU_HARD_CAP, CpuRate: rate };
        return SetInformationJobObject(job, CPU_RATE, koffi.as(info, "JOBOBJECT_CPU_RATE_CONTROL_INFORMATION *"), koffi.sizeof("JOBOBJECT_CPU_RATE_CONTROL_INFORMATION")) as boolean;
      },
      assign(job, pid) {
        const process = OpenProcess(PROCESS_SET_QUOTA | PROCESS_TERMINATE, false, pid);
        if (!process) return false;
        try { return AssignProcessToJobObject(job, process) as boolean; } finally { CloseHandle(process); }
      },
      close: (job) => { CloseHandle(job); },
    };
  } catch {
    return null;
  }
}

/** darwin/linux/other: CDP only. win32: Job Objects when kernel32 can be reached, else CDP only. */
export function createPlatformGovernor(
  platform: NodeJS.Platform = process.platform,
  loadApi: () => WinJobApi | null = loadWinJobApi,
  cpuCount: number = os.cpus().length,
): PlatformGovernor {
  if (platform === "win32") {
    let api: WinJobApi | null = null;
    try { api = loadApi(); } catch { api = null; }
    if (api) return new WindowsJobGovernor(api, cpuCount);
    return new CdpOnlyGovernor("win32", "Windows Job Objects are unavailable (optional dependency koffi did not load); limits are enforced by the CDP heap budget and CPU throttle only.");
  }
  return new CdpOnlyGovernor(platform, `${platform === "darwin" ? "macOS" : platform} has no per-process hard memory or CPU cap without elevated privileges; limits are enforced by the CDP heap budget and CPU throttle.`);
}
