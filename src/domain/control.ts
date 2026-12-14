import * as os from "node:os";
import * as path from "node:path";

export const CONTROL_HOST = "127.0.0.1";
/** Test runs set AB_CONTROL_PORT / AB_CONTROL_TOKEN_DIR so they can run beside a real Deepti without touching its port or token. */
const envPort = Number(process.env.AB_CONTROL_PORT);
export const CONTROL_PORT = Number.isInteger(envPort) && envPort >= 1024 && envPort <= 65535 ? envPort : 3210;
export const TOKEN_DIR = process.env.AB_CONTROL_TOKEN_DIR?.startsWith("/") ? process.env.AB_CONTROL_TOKEN_DIR : path.join(os.homedir(), ".agent-browser");
export const TOKEN_PATH = path.join(TOKEN_DIR, "control-token");

export interface BridgeConfig { baseUrl: string; tokenPath: string }

/**
 * Where the MCP bridge finds the browser. Defaults to the loopback control server and the 0600 token file.
 * AGENT_BROWSER_URL / AGENT_BROWSER_TOKEN_PATH let an agent in WSL2 or a container reach the host browser
 * (e.g. http://host.docker.internal:3210 and /mnt/c/Users/<you>/.agent-browser/control-token).
 */
export function resolveBridgeConfig(env: Record<string, string | undefined> = process.env): BridgeConfig {
  const rawUrl = env.AGENT_BROWSER_URL?.trim();
  let baseUrl = `http://${CONTROL_HOST}:${CONTROL_PORT}`;
  if (rawUrl) {
    let parsed: URL;
    try { parsed = new URL(rawUrl); } catch { throw new Error(`AGENT_BROWSER_URL is not a valid URL: ${rawUrl}`); }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") throw new Error("AGENT_BROWSER_URL must be http or https");
    if (parsed.username || parsed.password) throw new Error("AGENT_BROWSER_URL must not contain credentials");
    baseUrl = `${parsed.protocol}//${parsed.host}`;
  }
  const rawPath = env.AGENT_BROWSER_TOKEN_PATH?.trim();
  const tokenPath = rawPath
    ? (rawPath === "~" || rawPath.startsWith("~/") ? path.join(os.homedir(), rawPath.slice(1)) : rawPath)
    : TOKEN_PATH;
  return { baseUrl, tokenPath };
}

/**
 * Host header values the control server accepts. Always the loopback pair; extra entries come only from the
 * browser owner's own AGENT_BROWSER_ALLOWED_HOSTS (e.g. a WSL2 port-proxy address). The socket still binds
 * 127.0.0.1 and every request still needs the bearer token, so this only relaxes DNS-rebinding host matching.
 */
export function allowedHosts(env: Record<string, string | undefined> = process.env): Set<string> {
  const hosts = new Set([`${CONTROL_HOST}:${CONTROL_PORT}`]);
  for (const raw of (env.AGENT_BROWSER_ALLOWED_HOSTS ?? "").split(",")) {
    const h = raw.trim().toLowerCase();
    if (/^[a-z0-9.-]+(?::\d{1,5})?$/u.test(h)) hosts.add(h.includes(":") ? h : `${h}:${CONTROL_PORT}`);
  }
  return hosts;
}
