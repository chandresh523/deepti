import { describe, expect, it } from "vitest";
import { isNewer, newerVersion } from "../src/main/updateCheck";

const reply = (body: unknown, ok = true) => (async () => ({ ok, json: async () => body })) as unknown as typeof fetch;

describe("update check", () => {
  it("compares versions by number, not by text", () => {
    expect(isNewer("v0.10.0", "0.9.9")).toBe(true);
    expect(isNewer("v0.3.1", "0.3.1")).toBe(false);
    expect(isNewer("v0.3.0", "0.3.1")).toBe(false);
    expect(isNewer("latest", "0.3.1")).toBe(false);
  });
  it("names the newer release and stays quiet on any failure", async () => {
    expect(await newerVersion("0.3.1", reply({ tag_name: "v0.4.0" }))).toBe("0.4.0");
    expect(await newerVersion("0.3.1", reply({}, false))).toBeNull();
    expect(await newerVersion("0.3.1", (async () => { throw new Error("offline"); }) as typeof fetch)).toBeNull();
  });
});
