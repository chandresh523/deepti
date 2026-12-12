import { api, say } from "./state.js";

const button = document.querySelector("#theme-toggle");
const KEY = "ab-page-theme";
let on = localStorage.getItem(KEY) !== "off";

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
