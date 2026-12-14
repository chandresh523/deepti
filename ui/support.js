import { api, say } from "./state.js";

const $ = (s) => document.querySelector(s);
const dialog = $("#support-dialog");
const badge = $("#st-badge");
let status = { unlocked: false, premiumThemes: [], donateUrl: null, holder: null, kind: null, error: null };
const listeners = new Set();

export const isUnlocked = () => status.unlocked;
export const isPremium = (id) => status.premiumThemes.includes(id);
export const onLicense = (fn) => { listeners.add(fn); fn(status); };

function apply(next) {
  status = next;
  badge.hidden = !status.unlocked;
  badge.textContent = status.kind === "beta" ? "β BETA" : status.kind === "dev" ? "★ SUPPORTER (DEV)" : "★ SUPPORTER";
  paint();
  for (const fn of listeners) fn(status);
}

function paint() {
  $("#support-state").textContent = status.unlocked
    ? status.kind === "beta" ? "This is the beta: every theme is open, no key needed." : `Unlocked${status.holder ? ` for ${status.holder}` : ""}. Thank you for your support.`
    : "Not unlocked. A licence key unlocks supporter themes on this machine.";
  $("#support-donate").disabled = !status.donateUrl;
  $("#support-donate-note").textContent = status.donateUrl ? new URL(status.donateUrl).hostname : "Donate link not configured yet";
  $("#support-clear").hidden = !status.unlocked || status.kind === "beta";
  $("#support-activate").textContent = status.unlocked ? "Replace key" : "Unlock";
}

export async function openSupport() {
  $("#support-error").textContent = "";
  $("#support-key").value = "";
  paint();
  await api.setOverlay(true); // native page view paints above the DOM
  dialog.showModal();
  $("#support-key").focus();
}

dialog.addEventListener("close", () => void api.setOverlay(false));
$("#support-donate").addEventListener("click", async () => {
  try { await api.openDonate(); } catch (e) { $("#support-error").textContent = String(e?.message ?? e).replace(/^Error invoking remote method '[^']+': (?:Error: )?/u, ""); }
});
$("#support-activate").addEventListener("click", async () => {
  $("#support-error").textContent = "";
  try {
    const r = await api.activateLicense($("#support-key").value);
    if (r.error) throw new Error(r.error);
    apply(r);
    $("#support-key").value = "";
    say("Theme pack unlocked. Thank you!");
  } catch (e) {
    $("#support-error").textContent = String(e?.message ?? e).replace(/^Error invoking remote method '[^']+': (?:Error: )?/u, "");
  }
});
$("#support-clear").addEventListener("click", async () => { apply(await api.clearLicense()); say("Licence removed"); });
$("#support-key").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); $("#support-activate").click(); } });
window.addEventListener("ab:open-support", () => void openSupport());

api.licenseStatus().then(apply).catch(() => apply(status));
