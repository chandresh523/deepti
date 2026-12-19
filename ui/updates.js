import { api } from "./state.js";

const button = document.querySelector("#st-update");
async function look() {
  const version = await api.updateCheck().catch(() => null);
  button.hidden = !version;
  if (version) button.textContent = `↑ ${version} IS OUT · WHAT’S NEW`;
}
button.addEventListener("click", () => void api.updateOpen());
void look();
setInterval(() => void look(), 6 * 60 * 60 * 1000);
