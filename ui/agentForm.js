import { api, el, say } from "./state.js";

function field(label, input, hint) {
  const wrap = el("label", "af-field");
  wrap.append(el("span", "", label), input);
  if (hint) wrap.append(el("small", "", hint));
  return wrap;
}
const text = (name, placeholder, extra = {}) => Object.assign(el("input"), { name, placeholder, autocomplete: "off", spellcheck: false, ...extra });

/** "+ Add Custom Agent / Endpoint": validated in main, stored in ~/.agent-browser/agents.json (0600), names of env vars only. */
export function buildAgentForm(reg, onSaved) {
  const box = el("details", "af");
  box.append(el("summary", "", "+ Add Custom Agent / Endpoint"));
  const kind = el("select");
  kind.append(new Option("Agent (a command to run in the terminal)", "agent"), new Option("Model endpoint (Ollama or OpenAI-compatible)", "endpoint"));
  const id = text("id", "my-agent");
  const name = text("name", "My Agent");
  const command = text("command", "my-cli --flag");
  const baseUrl = text("baseUrl", "http://127.0.0.1:11434");
  const eKind = el("select");
  eKind.append(new Option("Ollama", "ollama"), new Option("OpenAI-compatible", "openai-compatible"));
  const keyEnv = text("keyEnv", "OPENAI_API_KEY");
  const agentRows = [field("Command", command, "Typed into your terminal when you press Launch. Keep keys out of it.")];
  const endpointRows = [field("Base URL", baseUrl), field("Kind", eKind), field("API key variable", keyEnv, "The NAME of an environment variable. The key itself is never stored.")];
  const error = el("p", "af-error");
  error.setAttribute("role", "alert");
  const save = el("button", "solid", "Save");
  save.type = "button";
  const sync = () => {
    for (const r of agentRows) r.hidden = kind.value !== "agent";
    for (const r of endpointRows) r.hidden = kind.value !== "endpoint";
  };
  kind.addEventListener("change", sync);
  save.addEventListener("click", async () => {
    error.textContent = "";
    try {
      const r = await api.saveAgentEntry({
        kind: kind.value, id: id.value, name: name.value,
        command: command.value, baseUrl: baseUrl.value, endpointKind: eKind.value, keyEnv: keyEnv.value,
      });
      if (r.error) throw new Error(r.error);
      say(`Saved ${id.value.trim().toLowerCase()}`);
      document.activeElement?.blur?.(); // the pane skips re-rendering while focus is inside it
      onSaved();
    } catch (e) {
      error.textContent = String(e?.message ?? e).replace(/^Error invoking remote method '[^']+': (?:Error: )?/u, "");
    }
  });
  box.append(field("Type", kind), field("ID", id, "Lowercase letters, digits, dashes"), field("Name", name), ...agentRows, ...endpointRows, error, save);
  sync();

  const custom = [
    ...reg.agents.filter((a) => a.custom).map((a) => ["agent", a.id, `${a.name}: ${a.command}`]),
    ...reg.endpoints.filter((e) => !["ollama", "byok"].includes(e.id)).map((e) => ["endpoint", e.id, `${e.name}: ${e.baseUrl}${e.keyEnv ? ` (key from $${e.keyEnv})` : ""}`]),
  ];
  if (custom.length) {
    const list = el("ul", "af-list");
    for (const [k, entryId, label] of custom) {
      const li = el("li");
      const rm = el("button", "", "Remove");
      rm.type = "button";
      rm.addEventListener("click", async () => { await api.removeAgentEntry(k, entryId); document.activeElement?.blur?.(); onSaved(); });
      li.append(el("span", "", label), rm);
      list.append(li);
    }
    box.append(list);
  }
  return box;
}
