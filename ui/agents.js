import { api } from "./state.js";

const KEY = "ab-last-agent";
let cache = null;

/** Registry (built-ins + ~/.agent-browser/agents.json), MCP setup lines, endpoint metadata. */
export async function loadAgents() {
  cache = await api.agentsList();
  return cache;
}
export const cached = () => cache;

export function lastAgentId(agents) {
  const saved = localStorage.getItem(KEY);
  return agents.some((a) => a.id === saved) ? saved : agents[0]?.id;
}
export const rememberAgent = (id) => localStorage.setItem(KEY, id);

/** Fills a <select> with the registry, defaulting to the last-used agent. */
export function fillAgentSelect(select, agents) {
  select.replaceChildren(...agents.map((a) => {
    const o = document.createElement("option");
    o.value = a.id;
    o.textContent = a.custom ? `${a.name} (custom)` : a.name;
    return o;
  }));
  select.value = lastAgentId(agents);
  select.onchange = () => rememberAgent(select.value);
}
