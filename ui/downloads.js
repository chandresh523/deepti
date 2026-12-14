import { api, el, guarded } from "./state.js";

const btn = document.querySelector("#dl-btn");
const badge = document.querySelector("#dl-badge");
const pop = document.querySelector("#dl-pop");
let rows = [];
let open = false;

const size = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : n >= 1e3 ? `${Math.round(n / 1e3)} KB` : `${n} B`);
const STATE = { completed: "Done", cancelled: "Cancelled", interrupted: "Failed" };

function paintButton() {
  const busy = rows.filter((r) => r.state === "progressing");
  badge.hidden = busy.length === 0;
  badge.textContent = String(busy.length);
  btn.dataset.busy = busy.length ? "true" : "false";
}

function render() {
  paintButton();
  if (!open) return;
  pop.replaceChildren();
  const head = el("div", "shield-head");
  const clear = el("button", "dl-clear", "Clear finished");
  clear.type = "button";
  clear.disabled = !rows.some((r) => r.state !== "progressing");
  clear.addEventListener("click", () => void guarded(() => api.downloadsClear()));
  head.append(el("h3", "", "DOWNLOADS"), clear);
  pop.append(head);
  if (!rows.length) { pop.append(el("p", "dl-empty", "Nothing downloaded yet. Files go to your Downloads folder.")); return; }
  for (const r of rows) {
    const item = el("div", "dl-row");
    item.dataset.state = r.state;
    const pct = r.total > 0 ? Math.min(100, Math.round((r.received / r.total) * 100)) : null;
    const meta = r.state === "progressing"
      ? `${size(r.received)}${r.total > 0 ? ` of ${size(r.total)} · ${pct}%` : ""}`
      : `${STATE[r.state]}${r.state === "completed" ? ` · ${size(r.received)}` : ""}${r.incognito ? " · private" : ""}`;
    const name = el("b", "dl-name", r.name);
    name.title = r.name;
    item.append(name, el("span", "dl-meta", `${meta}${r.host ? ` · ${r.host}` : ""}`));
    if (r.state === "progressing") {
      const bar = el("i", "dl-bar");
      bar.style.setProperty("--p", pct === null ? "35%" : `${pct}%`);
      if (pct === null) bar.dataset.indeterminate = "true";
      item.append(bar);
    }
    const act = el("button", "dl-act", r.state === "progressing" ? "Cancel" : r.state === "completed" ? "Show in Finder" : "");
    act.type = "button";
    if (r.state === "progressing") act.addEventListener("click", () => void guarded(() => api.downloadCancel(r.id)));
    else if (r.state === "completed") act.addEventListener("click", () => void guarded(() => api.downloadReveal(r.id)));
    else act.hidden = true;
    item.append(act);
    pop.append(item);
  }
}

function setOpen(next, keepOverlay = false) {
  open = next;
  pop.hidden = !open;
  btn.setAttribute("aria-expanded", String(open));
  if (open || !keepOverlay) void api.setOverlay(open); // the native page view paints above the DOM, so hide it while this is open
  render();
}

export function initDownloads() {
  btn.addEventListener("click", (e) => { e.stopPropagation(); setOpen(!open); });
  // Clicking Shield while this is open: Shield already took over the overlay, so don't give the page view back.
  document.addEventListener("click", (e) => { if (open && !pop.contains(e.target) && !btn.contains(e.target)) setOpen(false, Boolean(e.target.closest?.("#shield-btn"))); }, true);
  document.addEventListener("keydown", (e) => { if (open && e.key === "Escape") setOpen(false); });
  api.onDownloads((next) => {
    const started = Array.isArray(next) && next.some((r) => r.state === "progressing" && !rows.some((p) => p.id === r.id));
    rows = Array.isArray(next) ? next : [];
    if (started && !open) setOpen(true); // show the person that the click did something
    else render();
  });
  void guarded(async () => { rows = await api.downloads(); render(); });
}
