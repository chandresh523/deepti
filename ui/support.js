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
    : "";
  $("#support-state").hidden = !status.unlocked;
}

export async function openSupport() {
  $("#support-error").textContent = "";
  paint();
  await api.setOverlay(true); // native page view paints above the DOM
  dialog.showModal();
  $("#support-donate").focus();
}

dialog.addEventListener("close", () => void api.setOverlay(false));
// click on the backdrop (outside the form) closes it; Escape is native to <dialog>
dialog.addEventListener("click", (e) => { if (e.target === dialog) dialog.close(); });
const UPI_ID = "chandreshbisht523@okicici";
const copyBtn = $("#upi-copy");
if (matchMedia("(pointer: coarse)").matches) $("#upi-app").hidden = false;
copyBtn.addEventListener("click", async () => {
  try { await navigator.clipboard.writeText(UPI_ID); } catch {
    const t = document.createElement("textarea"); t.value = UPI_ID; document.body.append(t); t.select(); try { document.execCommand("copy"); } catch {} t.remove();
  }
  copyBtn.textContent = "Copied";
  setTimeout(() => { copyBtn.textContent = "Copy UPI ID"; }, 1600);
});
// Sponsors opens in a tab here: the dialog closes first, or the new page would sit behind it.
$("#support-donate").addEventListener("click", async () => {
  dialog.close();
  try { await api.openSupportLink(); } catch (e) { say(String(e?.message ?? e)); }
});
$("#rail-support").addEventListener("click", () => window.dispatchEvent(new CustomEvent("ab:open-support")));
window.addEventListener("ab:open-support", () => void openSupport());

api.licenseStatus().then(apply).catch(() => apply(status));
