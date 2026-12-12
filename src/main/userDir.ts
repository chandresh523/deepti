import * as os from "node:os";
import * as path from "node:path";

/**
 * Private per-user folder for the files added after the control token (leaderboard, licence).
 * AGENT_BROWSER_HOME lets tests and e2e runs use a throwaway folder. The control token and agents.json
 * deliberately stay at ~/.agent-browser (that location is part of the MCP contract).
 */
export const userDir = (env: Record<string, string | undefined> = process.env): string =>
  env.AGENT_BROWSER_HOME?.trim() || path.join(os.homedir(), ".agent-browser");
