import { active, api, el, guarded, state } from "./state.js";

const btn = document.querySelector("#shield-btn");
const count = document.querySelector("#shield-count");
const pop = document.querySelector("#shield-pop");
let open = false;
let status = null;

const STATE_NOTE = {
  on: "Shield is blocking on this page",
  off: "Shield is off for every site",
  paused: "Shield is paused on this site",
  bypass: "Local pages are not shielded, so dev work stays clean",
};

/** Toolbar button: SHIELD · <blocked on this page>. */
export function paintShield(tab) {
  const s = tab?.shield ?? { total: 0, state: "off" };
  btn.dataset.state = s.state;
  btn.disabled = !tab;
  count.textContent = `SHIELD · ${s.total}`;
  btn.title = `${STATE_NOTE[s.state] ?? "Privacy Shield"}${s.params ? ` · ${s.params} tracking parameter${s.params === 1 ? "" : "s"} stripped` : ""}`;
  if (open) void load();
}

async function load() {
  const tab = active();
  if (!tab) return;
  try { status = await api.shieldStatus(tab.id); } catch { status = null; }
  render();
}

const WHY = { learned: "LEARNED", popup: "POPUP", filter: "LIST" };
const ENGINE = { ready: "LISTS READY", loading: "LOADING LISTS…", offline: "LISTS OFFLINE", off: "CUSTOM RULES ONLY" };

function stat(label, value) {
  const row = el("div", "shield-stat");
  row.append(el("b", "", String(value)), el("span", "", label));
  return row;
}

function toggle(label, hint, pressed, onClick, disabled = false) {
  const b = el("button", "shield-toggle");
  b.type = "button";
  b.setAttribute("aria-pressed", String(pressed));
  b.disabled = disabled;
  b.append(el("span", "shield-toggle-label", label), el("span", "shield-toggle-state", pressed ? "ON" : "OFF"));
  if (hint) b.title = hint;
  b.addEventListener("click", () => void guarded(async () => { status = await onClick(); render(); }));
  return b;
}

function render() {
  pop.replaceChildren();
  const s = status;
  if (!s) { pop.append(el("p", "shield-note", "Shield is unavailable for this tab.")); return; }
  const tab = active();
  const head = el("div", "shield-head");
  head.append(el("h3", "", "PRIVACY SHIELD"), el("span", `shield-engine ${s.engine}`, ENGINE[s.engine] ?? s.engine));
  const big = el("div", "shield-big");
  big.append(el("b", "", String(s.stats.total)), el("span", "", s.bypassed ? "local page: not shielded" : "blocked on this page"));
  const grid = el("div", "shield-grid");
  grid.append(
    stat("filter lists", s.stats.filters), stat("learned trackers", s.stats.learned), stat("popups denied", s.stats.popups),
    stat("tracking params stripped", s.stats.params), stat("3rd-party cookies stripped", s.stats.cookies),
    stat("referrers clamped", s.stats.referrers),
  );
  pop.append(head, big, grid);

  if (s.top.length) {
    const list = el("ul", "shield-top");
    for (const t of s.top) {
      const li = el("li");
      li.append(el("span", "shield-host", t.host), el("span", `shield-why ${t.reason}`, WHY[t.reason] ?? "LIST"), el("span", "shield-n", `×${t.n}`));
      if (t.reason === "learned" && !t.allowed) {
        const allow = el("button", "shield-allow", "allow here");
        allow.type = "button";
        allow.addEventListener("click", () => void guarded(async () => { status = await api.shieldAllow(tab.id, t.host); render(); }));
        li.append(allow);
      }
      list.append(li);
    }
    pop.append(list);
  }

  const toggles = el("div", "shield-toggles");
  const siteLabel = s.site ? `Pause Shield on ${s.site}` : "Pause Shield on this site";
  toggles.append(
    toggle(siteLabel, s.incognito ? "Incognito pauses are forgotten when the last incognito tab closes." : "", s.paused,
      () => api.shieldToggleSite(tab.id), s.bypassed && !s.local),
    toggle("Shield enabled for all sites", "Global switch. Dev servers on localhost are never shielded unless you opt in below.", s.enabled,
      () => api.shieldSetEnabled(tab.id, !s.enabled)),
  );
  if (s.local) {
    toggles.append(toggle("Test Shield on this local site", "Shield skips localhost by default so dev work is never blocked. Turn this on to try blocking locally.", s.localOn,
      () => api.shieldToggleLocal(tab.id)));
  }
  pop.append(toggles);
  const reset = el("button", "shield-reset", `Reset learned (${s.learnedTrackers})`);
  reset.type = "button";
  reset.title = "Forget every tracker Shield has learned and every 'allow here' choice. Filter lists are not affected.";
  reset.disabled = s.learnedTrackers === 0;
  reset.addEventListener("click", () => void guarded(async () => { status = await api.shieldResetLearned(tab.id); render(); }));
  pop.append(reset);
  if (s.incognito) pop.append(el("p", "shield-note", "Incognito: learned trackers are used but nothing new is learned or saved."));
}

function setOpen(next) {
  open = next;
  pop.hidden = !next;
  btn.setAttribute("aria-expanded", String(next));
  void api.setOverlay(next); // native page view paints above the DOM, so hide it while the popover is open
  if (next) { void load(); shown = state.activeId; watch ??= setInterval(() => { if (state.activeId !== shown) { shown = state.activeId; void load(); } }, 400); }
  else { clearInterval(watch); watch = null; }
}
let shown = null; let watch = null;

export function initShield() {
  btn.addEventListener("click", (e) => { e.stopPropagation(); setOpen(!open); });
  document.addEventListener("click", (e) => { if (open && !pop.contains(e.target) && !btn.contains(e.target)) setOpen(false); }, true);
  window.addEventListener("keydown", (e) => { if (open && e.key === "Escape") { setOpen(false); e.preventDefault(); } });
}
