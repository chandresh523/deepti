import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { allowedHosts, resolveBridgeConfig, TOKEN_PATH } from "../src/domain/control";

describe("resolveBridgeConfig", () => {
  it("defaults to loopback and the 0600 token file", () => {
    expect(resolveBridgeConfig({})).toEqual({ baseUrl: "http://127.0.0.1:3210", tokenPath: TOKEN_PATH });
    expect(resolveBridgeConfig({ AGENT_BROWSER_URL: " ", AGENT_BROWSER_TOKEN_PATH: "" })).toEqual({ baseUrl: "http://127.0.0.1:3210", tokenPath: TOKEN_PATH });
  });
  it("honours AGENT_BROWSER_URL and normalises it", () => {
    expect(resolveBridgeConfig({ AGENT_BROWSER_URL: "http://172.20.0.1:3210/some/path?x=1" }).baseUrl).toBe("http://172.20.0.1:3210");
    expect(resolveBridgeConfig({ AGENT_BROWSER_URL: "https://host.example" }).baseUrl).toBe("https://host.example");
  });
  it("honours AGENT_BROWSER_TOKEN_PATH, expanding ~", () => {
    expect(resolveBridgeConfig({ AGENT_BROWSER_TOKEN_PATH: "/mnt/c/Users/me/.agent-browser/control-token" }).tokenPath).toBe("/mnt/c/Users/me/.agent-browser/control-token");
    expect(resolveBridgeConfig({ AGENT_BROWSER_TOKEN_PATH: "~/tok" }).tokenPath).toBe(path.join(os.homedir(), "/tok"));
  });
  it.each(["not a url", "ftp://h", "file:///etc/passwd", "http://user:pw@h:3210"])("rejects %s", (url) => {
    expect(() => resolveBridgeConfig({ AGENT_BROWSER_URL: url })).toThrow(/AGENT_BROWSER_URL/u);
  });
});

describe("allowedHosts", () => {
  it("is loopback only by default", () => {
    expect([...allowedHosts({})]).toEqual(["127.0.0.1:3210"]);
  });
  it("adds only well-formed extra hosts", () => {
    const h = allowedHosts({ AGENT_BROWSER_ALLOWED_HOSTS: "172.20.0.1, Host.Docker.Internal:3210 ,bad host,evil/x,,a@b" });
    expect([...h].sort()).toEqual(["127.0.0.1:3210", "172.20.0.1:3210", "host.docker.internal:3210"]);
  });
});
