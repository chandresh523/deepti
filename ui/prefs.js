import { api } from "./state.js";

/** Applies the appearance, editor and terminal preferences everywhere. Settings page and boot both call this. */
const root = document.documentElement;
export const prefs = { settings: null, info: null };
const listeners = new Set();
export const onPrefs = (fn) => { listeners.add(fn); if (prefs.settings) fn(prefs.settings); return () => listeners.delete(fn); };

const lin = (c) => { const v = c / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
export const luminance = (hex) => { const n = parseInt(hex.slice(1), 16); return 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255); };
export const contrast = (a, b) => { const x = luminance(a), y = luminance(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
export const textOn = (hex) => (luminance(hex) > 0.179 ? "#000000" : "#ffffff");
export const ACCENTS = [["Red", "#d7261e"], ["Orange", "#d9570b"], ["Green", "#1f8a4c"], ["Teal", "#0e8a8a"], ["Blue", "#2563eb"], ["Violet", "#7c3aed"], ["Pink", "#d6246e"]];

export function accentFor(s) {
  const a = s.appearance.accent;
  if (a === "theme") return null;
  if (a === "system") return prefs.info?.systemAccent ?? null;
  return a;
}

function apply() {
  const s = prefs.settings;
  if (!s) return;
  const c = accentFor(s);
  if (c) { root.style.setProperty("--red", c); root.style.setProperty("--on-red", textOn(c)); root.dataset.accent = "custom"; }
  else { root.style.removeProperty("--red"); root.style.removeProperty("--on-red"); delete root.dataset.accent; }
  root.dataset.reduceMotion = s.appearance.reduceMotion ? "on" : "off";
  root.style.setProperty("--frost", String(s.appearance.glassFrost / 100));
  root.dataset.frosted = s.appearance.frostedWindow ? "on" : "off";
  window.AbPrefs = { ...(window.AbPrefs ?? {}), glassFrost: s.appearance.glassFrost, sounds: !!s.appearance.sounds, settings: s };
  for (const fn of listeners) fn(s);
  window.dispatchEvent(new CustomEvent("ab-prefs", { detail: s }));
}

export async function initPrefs() {
  try { prefs.info = await api.settingsInfo(); } catch { prefs.info = null; }
  try { prefs.settings = await api.settings(); } catch { return; }
  apply();
  api.onSettings((next) => { prefs.settings = next; apply(); });
  api.onSystemAccent?.((hex) => { if (prefs.info) prefs.info.systemAccent = hex; apply(); });
}

export const patch = (change) => api.settingsPatch(change);
