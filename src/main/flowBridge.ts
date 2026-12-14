import type { WebContents } from "electron";
import type { ApplyResult } from "./browserState";
import type { BackgroundVerifier } from "./backgroundVerifier";
import type { ProjectFiles } from "./projectFiles";
import type { TabManager } from "./tabManager";
import type { ReproBundle } from "../domain/reproBundle";

/** Lets the control server reach flow features (which need the open project) without importing the IPC layer. Set by flowIpc.ts. */
export const flowBridge: {
  rewind?(contents: WebContents, flow: string, step: string): Promise<ApplyResult>;
  verifier?: BackgroundVerifier;
  files?(): ProjectFiles | null;
  memory?(): Promise<{ markdown: string; file: string | null }>;
  exportRepro?(tabs: TabManager, tabId: string, opts: { title?: string; flow?: string; fixture?: string }): Promise<{ file: string; command: string; bundle: ReproBundle }>;
} = {};
