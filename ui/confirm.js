import { api } from "./state.js";

const dialog = document.querySelector("#confirm-dialog");
const tag = document.querySelector("#confirm-tag");
const title = document.querySelector("#confirm-title");
const body = document.querySelector("#confirm-body");
const ok = document.querySelector("#confirm-ok");
const cancel = document.querySelector("#confirm-cancel");

/**
 * Asks the person before something that rewrites their files. Resolves true only for the explicit confirm button;
 * Esc, Cancel and clicking away all mean no. The native page view is folded away while the dialog is open.
 */
export async function confirmDialog({ tag: tagText = "CONFIRM", title: heading, body: text, confirm = "Confirm", cancel: cancelText = "Cancel" }) {
  if (dialog.open) return false;
  tag.textContent = tagText;
  title.textContent = heading;
  body.textContent = text;
  ok.textContent = confirm;
  cancel.textContent = cancelText;
  dialog.returnValue = "";
  await api.setOverlay(true);
  return new Promise((resolve) => {
    dialog.addEventListener("close", async () => {
      await api.setOverlay(false);
      resolve(dialog.returnValue === "ok");
    }, { once: true });
    dialog.showModal();
    cancel.focus(); // the safe choice is the default
  });
}
