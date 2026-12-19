import { describe, expect, it } from "vitest";
import { mergePath } from "../src/main/shellPath";

describe("mergePath", () => {
  it("adds the shell's folders ahead of the app's bare PATH, ignoring anything the rc files printed", () => {
    expect(mergePath("welcome!\n__DEEPTI_PATH__/usr/local/bin:/usr/bin__DEEPTI_PATH__", "/usr/bin:/bin")).toBe("/usr/local/bin:/usr/bin:/bin");
  });
  it("keeps the current PATH when the shell gave nothing", () => {
    expect(mergePath("", "/usr/bin:/bin")).toBe("/usr/bin:/bin");
  });
});
