import type { WebContents } from "electron";
import { mkdirSync, writeFileSync } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

const CHAOS_SCRIPT = `
(() => {
  const payloads = [
    "Zalgo: Z̴̦̦a̴̦l̴̦g̴̦o",
    "A".repeat(5000),
    "-999999",
    "0",
    "",
    "<script>alert(1)</script>"
  ];
  const fields = Array.from(document.querySelectorAll(
    "input:not([type='hidden']), textarea, [contenteditable='true']"
  ));
  let errorsTriggered = 0;
  const onError = () => { errorsTriggered++; };
  window.addEventListener("error", onError);
  for (const field of fields) {
    for (const payload of payloads) {
      try {
        if (field.isContentEditable) {
          field.textContent = payload;
        } else if (field instanceof HTMLInputElement &&
            (field.type === "number" || field.type === "range")) {
          field.value = "-999999";
        } else {
          field.value = payload;
        }
        field.dispatchEvent(new Event("input", { bubbles: true }));
        field.dispatchEvent(new Event("change", { bubbles: true }));
      } catch (error) {
        errorsTriggered++;
      }
    }
  }
  return new Promise((resolve) => setTimeout(() => {
    window.removeEventListener("error", onError);
    resolve({ fieldsTested: fields.length, errorsTriggered });
  }, 60));
})()
`;

export async function runChaosFuzz(
  contents: WebContents,
): Promise<{ fieldsTested: number; errorsTriggered: number }> {
  return await contents.executeJavaScript(CHAOS_SCRIPT) as {
    fieldsTested: number;
    errorsTriggered: number;
  };
}

export async function dumpHeapSnapshot(
  contents: WebContents,
  id: string,
): Promise<{ path: string }> {
  const session = contents.debugger;
  await session.sendCommand("HeapProfiler.enable");
  const chunks: string[] = [];
  const listener = (
    _event: Electron.Event,
    method: string,
    params: { chunk?: string },
  ) => {
    if (method === "HeapProfiler.addHeapSnapshotChunk" && params.chunk) {
      chunks.push(params.chunk);
    }
  };
  session.on("message", listener);
  try {
    await session.sendCommand("HeapProfiler.takeHeapSnapshot", {
      reportProgress: false,
    });
  } finally {
    session.off("message", listener);
  }
  const directory = path.join(os.tmpdir(), "agent-browser-heaps");
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const filePath = path.join(directory, `${id}-${Date.now()}.heapsnapshot`);
  writeFileSync(filePath, chunks.join(""), { mode: 0o600 });
  return { path: filePath };
}

export async function setPaintHeatmap(
  contents: WebContents,
  enabled: boolean,
): Promise<void> {
  const session = contents.debugger;
  await session.sendCommand("Overlay.enable");
  await Promise.all([
    session.sendCommand("Overlay.setShowPaintRects", { result: enabled }),
    session.sendCommand("Overlay.setShowFPSCounter", { show: enabled }),
  ]);
}
