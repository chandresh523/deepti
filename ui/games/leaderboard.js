// Human vs. AI Agent leaderboard drawer. All text goes in via textContent (handles come from other players).

const GAME_NAMES = { "kage-slash": "KAGE SLASH", "gantry-drop": "GANTRY DROP", "dada-rush": "DADA RUSH",
  "thermal-drift": "THERMAL / DRIFT", "beam-sweep": "BEAM / SWEEP", "coastline-run": "COASTLINE / RUN", "section-cut": "SECTION / CUT", "facet-crack": "FACET / CRACK",
  "moire-flip": "MOIRÉ / FLIP", "redline-snap": "REDLINE / SNAP", "ascii-surge": "ASCII / SURGE", "rotor-torque": "ROTOR / TORQUE" };
const fmt = (ms) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}`;

function node(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

export function createLeaderboard({ root, api, gameId, getMode }) {
  let mode = "human";
  let id = gameId();
  root.replaceChildren();
  root.classList.add("lb");
  const head = node("header");
  const title = node("b", "", "RANKINGS");
  const board = node("span", "lb-board", "");
  const close = node("button", "lb-x", "×");
  close.setAttribute("aria-label", "Close rankings");
  head.append(title, board, close);
  const tabs = node("div", "lb-tabs");
  const tabHuman = node("button", "", "HUMAN");
  const tabAgent = node("button", "", "AI AGENT");
  tabs.append(tabHuman, tabAgent);
  const game = node("p", "lb-game");
  const list = node("ol", "lb-list");
  const me = node("form", "lb-me");
  const handle = node("input");
  handle.maxLength = 16; handle.placeholder = "your handle"; handle.autocomplete = "off"; handle.setAttribute("aria-label", "Your leaderboard handle");
  const save = node("button", "", "SET");
  save.type = "submit";
  me.append(handle, save);
  const foot = node("p", "lb-foot", "Boards are separate: AI agent runs never displace humans. Scores are checked, not guaranteed.");
  root.append(head, tabs, game, list, me, foot);

  async function refresh() {
    id = gameId();
    game.textContent = GAME_NAMES[id] ?? id;
    tabHuman.setAttribute("aria-pressed", String(mode === "human"));
    tabAgent.setAttribute("aria-pressed", String(mode === "agent"));
    list.replaceChildren(node("li", "lb-empty", "loading…"));
    if (!api) { list.replaceChildren(node("li", "lb-empty", "Open in the browser app to see rankings.")); return; }
    try {
      const r = await api.top(id, mode);
      board.textContent = r.board === "worldwide" ? "WORLDWIDE" : "LOCAL";
      list.replaceChildren(...(r.entries.length ? r.entries.map((e) => {
        const li = node("li");
        li.append(node("span", "r", String(e.rank)), node("span", "h", e.handle), node("span", "o", e.os), node("span", "s", String(e.score)), node("span", "t", fmt(e.durationMs)));
        return li;
      }) : [node("li", "lb-empty", "No runs yet. Be first.")]));
    } catch (e) {
      list.replaceChildren(node("li", "lb-empty", "Rankings unavailable."));
    }
  }

  tabHuman.addEventListener("click", () => { mode = "human"; void refresh(); });
  tabAgent.addEventListener("click", () => { mode = "agent"; void refresh(); });
  me.addEventListener("submit", async (e) => { e.preventDefault(); if (api && handle.value.trim()) handle.value = await api.setHandle(handle.value); });

  return {
    el: root,
    async open() {
      mode = getMode();
      root.hidden = false;
      if (api) { try { handle.value = (await api.info()).handle; } catch { /* ignore */ } }
      await refresh();
      tabHuman.focus();
    },
    close() { root.hidden = true; },
    onClose(fn) { close.addEventListener("click", fn); },
    get isOpen() { return !root.hidden; },
    refresh,
  };
}
