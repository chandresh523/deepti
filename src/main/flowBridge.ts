import type { WebContents } from "electron";
import type { ApplyResult } from "./browserState";

/** Lets the control server reach flow features (which need the open project) without importing the IPC layer. Set by flowIpc.ts. */
export const flowBridge: {
  rewind?(contents: WebContents, flow: string, step: string): Promise<ApplyResult>;
} = {};
