import { api, el, guarded } from "./state.js";

/** Subsequence score: higher is better, -1 means no match. Rewards basename hits, word starts and short paths. */
export function fuzzyScore(query, path) {
  const q = query.toLowerCase();
  const p = path.toLowerCase();
  if (!q) return 0;
  const base = p.slice(p.lastIndexOf("/") + 1);
  if (base.startsWith(q)) return 1000 - path.length;
  if (base.includes(q)) return 800 - path.length;
  let at = 0;
  let score = 0;
  let last = -2;
  for (const ch of q) {
    const i = p.indexOf(ch, at);
    if (i < 0) return -1;
    score += i === last + 1 ? 6 : 1;
    if (i === 0 || "/-_.".includes(p[i - 1])) score += 4;
    last = i;
    at = i + 1;
  }
  return score - path.length * 0.05;
}

export function rankFiles(query, files, limit = 40) {
  return files.map((f) => [f, fuzzyScore(query, f)]).filter(([, s]) => s >= 0).sort((a, b) => b[1] - a[1]).slice(0, limit).map(([f]) => f);
}

/** ⌘P overlay. `getFiles` returns the current project file list; `open` opens one. */
export function createQuickOpen(host, getFiles, open) {
  const box = el("div", "ed-qo");
  box.hidden = true;
  const input = el("input", "ed-qo-input");
  input.type = "text"; input.placeholder = "Go to file…"; input.setAttribute("aria-label", "Quick open file");
  const list = el("ul", "ed-qo-list");
  list.setAttribute("role", "listbox");
  box.append(input, list);
  host.append(box);
  let items = [];
  let sel = 0;
  const paint = () => {
    list.replaceChildren();
    items.forEach((f, i) => {
      const li = el("li", i === sel ? "on" : "");
      li.setAttribute("role", "option");
      const slash = f.lastIndexOf("/");
      li.append(el("b", "", f.slice(slash + 1)), el("span", "", slash > 0 ? f.slice(0, slash) : ""));
      li.addEventListener("mousedown", (e) => { e.preventDefault(); choose(i); });
      list.append(li);
    });
    list.querySelector(".on")?.scrollIntoView({ block: "nearest" });
  };
  const close = () => { box.hidden = true; };
  const choose = (i) => { const f = items[i]; close(); if (f) open(f); };
  const refresh = () => { items = rankFiles(input.value.trim(), getFiles()); sel = 0; paint(); };
  input.addEventListener("input", refresh);
  input.addEventListener("blur", close);
  input.addEventListener("keydown", (e) => {
    if (e.key === "Escape") close();
    else if (e.key === "ArrowDown") sel = Math.min(items.length - 1, sel + 1);
    else if (e.key === "ArrowUp") sel = Math.max(0, sel - 1);
    else if (e.key === "Enter") return choose(sel);
    else return;
    e.preventDefault();
    paint();
  });
  return { show() { box.hidden = false; input.value = ""; refresh(); input.focus(); } };
}

/** Repo-wide search panel. Results are grouped by file; clicking one opens it at the line. */
export function createSearch(open) {
  const root = el("div", "ed-search");
  const form = el("form", "ed-search-form");
  const input = el("input", "ed-input");
  input.type = "search"; input.placeholder = "Search in project"; input.maxLength = 300; input.setAttribute("aria-label", "Search in project");
  const caseBox = el("label", "ed-case");
  const check = el("input"); check.type = "checkbox";
  caseBox.append(check, el("span", "", "Aa"));
  caseBox.title = "Match case";
  form.append(input, caseBox);
  const status = el("p", "ed-fine", "Type, then press Enter.");
  const results = el("div", "ed-results");
  root.append(form, status, results);
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const q = input.value;
    if (!q) return;
    status.textContent = "Searching…";
    void guarded(async () => {
      const r = await api.editorSearch(q, check.checked);
      results.replaceChildren();
      const byFile = new Map();
      for (const h of r.hits) { if (!byFile.has(h.path)) byFile.set(h.path, []); byFile.get(h.path).push(h); }
      for (const [file, hits] of byFile) {
        const group = el("div", "ed-group");
        group.append(el("div", "ed-group-name", `${file}  ${hits.length}`));
        for (const h of hits) {
          const row = el("button", "ed-hit");
          row.type = "button";
          row.append(el("i", "", String(h.line)), el("span", "", h.text));
          row.addEventListener("click", () => open(h.path, h.line, h.column));
          group.append(row);
        }
        results.append(group);
      }
      status.textContent = r.hits.length ? `${r.hits.length}${r.truncated ? "+" : ""} matches in ${byFile.size} file${byFile.size === 1 ? "" : "s"}` : "No matches.";
    }).then((out) => { if (out === undefined && status.textContent === "Searching…") status.textContent = "Search failed."; });
  });
  return { root, focus: () => { input.focus(); input.select(); } };
}
