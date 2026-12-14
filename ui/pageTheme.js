import { api, say } from "./state.js";

const button = document.querySelector("#theme-toggle");
const KEY = "ab-page-skin"; // v2: the skin is opt-in; the old "ab-page-theme" key (default on) is ignored
let on = localStorage.getItem(KEY) === "on";

function paint() {
  button.setAttribute("aria-pressed", String(on));
}

export async function togglePageTheme() {
  on = await api.setPageTheme(!on);
  localStorage.setItem(KEY, on ? "on" : "off");
  paint();
  say(on ? "Page theme on — sites wear the current theme" : "Page theme off — pages show original colours");
}

export function initPageTheme() {
  paint();
  void api.setPageTheme(on);
  button.addEventListener("click", () => void togglePageTheme());
}
