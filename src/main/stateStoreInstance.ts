import { safeStorage } from "electron";
import { StateStore, type Cipher } from "./browserState";

/** OS keychain encryption for browser-state snapshots (they hold live session cookies). */
export const keychain: Cipher = {
  available: () => { try { return safeStorage.isEncryptionAvailable(); } catch { return false; } },
  encrypt: (plain) => safeStorage.encryptString(plain),
  decrypt: (data) => safeStorage.decryptString(data),
};

let instance: StateStore | null = null;
/** One store for checkpoints and flow steps, so a flow's rewind points and the Time Machine share a folder. */
export const stateStore = (): StateStore => (instance ??= new StateStore(undefined, keychain));

/** Where a project-less flow's states are filed. */
export const NO_PROJECT = "~no-project~";
